-- 008_enterprise_erd_normalization.sql
-- Organizes schemas (adds ai schema), removes dead duplicate tables, connects ALL broken FKs,
-- enforces enterprise CHECK/UNIQUE constraints, and guarantees ZERO floating tables in labtrack_schema.

-- =========================================================================
-- A. DEDICATED AI MICROSERVICE SCHEMA (Move Python snake_case tables cleanly)
-- =========================================================================
CREATE SCHEMA IF NOT EXISTS ai;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'labtrack_schema' AND tablename = 'ai_chat_sessions') THEN
        ALTER TABLE labtrack_schema.ai_chat_sessions SET SCHEMA ai;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'labtrack_schema' AND tablename = 'ai_vector_memory') THEN
        ALTER TABLE labtrack_schema.ai_vector_memory SET SCHEMA ai;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'labtrack_schema' AND tablename = 'telemetry_logs') THEN
        ALTER TABLE labtrack_schema.telemetry_logs SET SCHEMA ai;
    END IF;
END
$$;

-- =========================================================================
-- B. REPOINT ANALYTICS/SOFT-DELETE TO ACTIVE FinancialExpenses & DROP DEAD DUPLICATES
-- =========================================================================
CREATE OR REPLACE FUNCTION labtrack_schema.fn_get_maintenance_cost_analytics(
    p_from_utc TIMESTAMPTZ DEFAULT NULL,
    p_to_utc   TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (
    source_stream   TEXT,
    record_count    BIGINT,
    total_cost      NUMERIC(14,2),
    avg_cost        NUMERIC(14,2)
)
LANGUAGE SQL
STABLE
AS $$
    SELECT
        'RepairTickets'::TEXT AS source_stream,
        COUNT(*) AS record_count,
        COALESCE(SUM(COALESCE("Cost", 0)), 0)::NUMERIC(14,2) AS total_cost,
        COALESCE(AVG(COALESCE("Cost", 0)), 0)::NUMERIC(14,2) AS avg_cost
    FROM labtrack_schema."RepairTickets"
    WHERE "IsDeleted" = FALSE
      AND (p_from_utc IS NULL OR "ReportedAtUtc" >= p_from_utc)
      AND (p_to_utc   IS NULL OR "ReportedAtUtc" <= p_to_utc)

    UNION ALL

    SELECT
        'MaintenanceRecords'::TEXT,
        COUNT(*),
        COALESCE(SUM(COALESCE("Cost", 0)), 0)::NUMERIC(14,2),
        COALESCE(AVG(COALESCE("Cost", 0)), 0)::NUMERIC(14,2)
    FROM labtrack_schema."MaintenanceRecords"
    WHERE "IsDeleted" = FALSE
      AND (p_from_utc IS NULL OR "PerformedAtUtc" >= p_from_utc)
      AND (p_to_utc   IS NULL OR "PerformedAtUtc" <= p_to_utc)

    UNION ALL

    SELECT
        'FinancialExpenses'::TEXT,
        COUNT(*),
        COALESCE(SUM(COALESCE("Amount", 0)), 0)::NUMERIC(14,2),
        COALESCE(AVG(COALESCE("Amount", 0)), 0)::NUMERIC(14,2)
    FROM labtrack_schema."FinancialExpenses"
    WHERE "IsDeleted" = FALSE
      AND (p_from_utc IS NULL OR "ExpenseDateUtc" >= p_from_utc)
      AND (p_to_utc   IS NULL OR "ExpenseDateUtc" <= p_to_utc);
$$;

-- Drop 3 verified dead duplicate tables (0 rows, 0 C# refs, 0 Python refs, 0 view deps)
DROP TABLE IF EXISTS labtrack_schema."ComponentReplacements";
DROP TABLE IF EXISTS labtrack_schema."FinancialRecords";
DROP TABLE IF EXISTS labtrack_schema."PcTelemetryEvents";

-- Attach universal JSONB audit trigger to active FinancialExpenses table
DROP TRIGGER IF EXISTS trg_audit_financial_expenses ON labtrack_schema."FinancialExpenses";
CREATE TRIGGER trg_audit_financial_expenses
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."FinancialExpenses"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

-- =========================================================================
-- C. NORMALIZED CAMPUSES PARENT TABLE (Fixes Users.CampusId & Top Hierarchy)
-- =========================================================================
CREATE TABLE IF NOT EXISTS labtrack_schema."Campuses" (
    "Id"                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "Code"              VARCHAR(32) NOT NULL UNIQUE,
    "Name"              VARCHAR(150) NOT NULL,
    "Address"           TEXT,
    "IsActive"          BOOLEAN NOT NULL DEFAULT TRUE,
    "CreatedAtUtc"      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    "LastModifiedAtUtc" TIMESTAMPTZ,
    "IsDeleted"         BOOLEAN NOT NULL DEFAULT FALSE,
    "DeletedAt"         TIMESTAMPTZ
);

-- Seed JRMSU Dapitan Main Campus using existing CampusId referenced by live Users rows
INSERT INTO labtrack_schema."Campuses" ("Id", "Code", "Name", "Address", "IsActive", "IsDeleted")
VALUES (
    '5fe6f1de-27c2-4def-a1b7-e11f6001de4c'::UUID,
    'JRMSU-DAPITAN',
    'JRMSU Dapitan Main Campus',
    'Gov. Guading Adaza St., Sta. Cruz, Dapitan City, Zamboanga del Norte',
    TRUE,
    FALSE
)
ON CONFLICT ("Id") DO NOTHING;

-- Ensure any other non-null CampusId on Users also has a parent row
INSERT INTO labtrack_schema."Campuses" ("Id", "Code", "Name", "IsActive", "IsDeleted")
SELECT DISTINCT u."CampusId", 'CAMPUS-' || LEFT(u."CampusId"::TEXT, 8), 'JRMSU Campus', TRUE, FALSE
FROM labtrack_schema."Users" u
WHERE u."CampusId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM labtrack_schema."Campuses" c WHERE c."Id" = u."CampusId")
ON CONFLICT DO NOTHING;

-- Attach universal audit trigger to Campuses
DROP TRIGGER IF EXISTS trg_audit_campuses ON labtrack_schema."Campuses";
CREATE TRIGGER trg_audit_campuses
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Campuses"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

-- Link Laboratories -> Campuses (nullable for 100% EF Core compatibility, populated with default campus)
ALTER TABLE labtrack_schema."Laboratories"
    ADD COLUMN IF NOT EXISTS "CampusId" UUID DEFAULT '5fe6f1de-27c2-4def-a1b7-e11f6001de4c'::UUID;

UPDATE labtrack_schema."Laboratories"
SET "CampusId" = '5fe6f1de-27c2-4def-a1b7-e11f6001de4c'::UUID
WHERE "CampusId" IS NULL;

-- =========================================================================
-- D. LINK QrCodes & Idempotency TABLES (Zero Floating Tables in labtrack_schema)
-- =========================================================================
ALTER TABLE labtrack_schema."QrCodes"
    ADD COLUMN IF NOT EXISTS "WorkstationId" UUID,
    ADD COLUMN IF NOT EXISTS "LaboratoryId"  UUID;

-- Backfill QrCodes typed FKs from existing polymorphic EntityId
UPDATE labtrack_schema."QrCodes" q
SET "WorkstationId" = q."EntityId"
WHERE UPPER(COALESCE(q."EntityType", '')) = 'WORKSTATION'
  AND q."WorkstationId" IS NULL
  AND EXISTS (SELECT 1 FROM labtrack_schema."Workstation" w WHERE w."Id" = q."EntityId");

UPDATE labtrack_schema."QrCodes" q
SET "LaboratoryId" = q."EntityId"
WHERE UPPER(COALESCE(q."EntityType", '')) IN ('LABORATORY', 'LAB')
  AND q."LaboratoryId" IS NULL
  AND EXISTS (SELECT 1 FROM labtrack_schema."Laboratories" l WHERE l."Id" = q."EntityId");

-- Trigger to keep QrCodes typed FKs automatically synced with EntityId on every write
CREATE OR REPLACE FUNCTION labtrack_schema.fn_sync_qr_typed_fk()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF UPPER(COALESCE(NEW."EntityType", '')) = 'WORKSTATION'
       AND EXISTS (SELECT 1 FROM labtrack_schema."Workstation" w WHERE w."Id" = NEW."EntityId") THEN
        NEW."WorkstationId" := NEW."EntityId";
    ELSIF UPPER(COALESCE(NEW."EntityType", '')) IN ('LABORATORY', 'LAB')
       AND EXISTS (SELECT 1 FROM labtrack_schema."Laboratories" l WHERE l."Id" = NEW."EntityId") THEN
        NEW."LaboratoryId" := NEW."EntityId";
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_qr_typed_fk ON labtrack_schema."QrCodes";
CREATE TRIGGER trg_sync_qr_typed_fk
    BEFORE INSERT OR UPDATE ON labtrack_schema."QrCodes"
    FOR EACH ROW EXECUTE FUNCTION labtrack_schema.fn_sync_qr_typed_fk();

-- Optional actor UserId on Idempotency tables (connects them formally to Users in ERD)
ALTER TABLE labtrack_schema."IdempotencyKey"
    ADD COLUMN IF NOT EXISTS "UserId" UUID;

ALTER TABLE labtrack_schema."IdempotencyRecords"
    ADD COLUMN IF NOT EXISTS "UserId" UUID;

-- =========================================================================
-- E. ADD ALL MISSING FORMAL FOREIGN KEY CONSTRAINTS (ZERO BROKEN ERD LINKS)
-- =========================================================================
DO $$
DECLARE
    v_fk RECORD;
BEGIN
    FOR v_fk IN
        SELECT * FROM (VALUES
            ('Users',                 'fk_users_campus',                     'CampusId',              'Campuses',       'Id', 'SET NULL'),
            ('Laboratories',          'fk_laboratories_campus',              'CampusId',              'Campuses',       'Id', 'SET NULL'),
            ('QrCodes',               'fk_qrcodes_workstation',              'WorkstationId',         'Workstation',    'Id', 'SET NULL'),
            ('QrCodes',               'fk_qrcodes_laboratory',               'LaboratoryId',          'Laboratories',   'Id', 'SET NULL'),
            ('AiChatMessages',        'fk_aichatmessages_session',           'SessionId',             'AiChatSessions', 'Id', 'CASCADE'),
            ('ChainOfCustodyEvents',  'fk_chainofcustody_received_by',       'ReceivedByUserId',      'Users',          'Id', 'RESTRICT'),
            ('DamageAttributions',    'fk_damageattr_asset',                 'AssetId',               'Assets',         'Id', 'RESTRICT'),
            ('DamageAttributions',    'fk_damageattr_reported_by',           'ReportedByUserId',      'Users',          'Id', 'RESTRICT'),
            ('DamageAttributions',    'fk_damageattr_responsible_user',      'ResponsibleUserId',     'Users',          'Id', 'SET NULL'),
            ('MaintenanceSchedules',  'fk_maintsched_user',                  'UserId',                'Users',          'Id', 'SET NULL'),
            ('ProblemReports',        'fk_problemreports_user',              'UserId',                'Users',          'Id', 'SET NULL'),
            ('ReplacementRecords',    'fk_replrec_laboratory',               'LaboratoryId',          'Laboratories',   'Id', 'RESTRICT'),
            ('ReplacementRecords',    'fk_replrec_original_asset',           'OriginalAssetId',       'Assets',         'Id', 'SET NULL'),
            ('ReplacementRecords',    'fk_replrec_replacement_asset',        'ReplacementAssetId',    'Assets',         'Id', 'SET NULL'),
            ('ReplacementRecords',    'fk_replrec_requested_by',             'RequestedByUserId',     'Users',          'Id', 'RESTRICT'),
            ('ReplacementRecords',    'fk_replrec_reviewed_by',              'ReviewedByUserId',      'Users',          'Id', 'SET NULL'),
            ('ReplacementRecords',    'fk_replrec_workstation',              'WorkstationId',         'Workstation',    'Id', 'SET NULL'),
            ('WorkstationSessions',   'fk_wssessions_user',                  'UserId',                'Users',          'Id', 'RESTRICT'),
            ('WorkstationSessions',   'fk_wssessions_workstation',           'WorkstationId',         'Workstation',    'Id', 'RESTRICT'),
            ('IdempotencyKey',        'fk_idempotencykey_user',              'UserId',                'Users',          'Id', 'SET NULL'),
            ('IdempotencyRecords',    'fk_idempotencyrecords_user',          'UserId',                'Users',          'Id', 'SET NULL')
        ) AS t(src_tbl, fk_name, src_col, dst_tbl, dst_col, on_del)
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_constraint con
            JOIN pg_class c ON c.oid = con.conrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'labtrack_schema' AND c.relname = v_fk.src_tbl AND con.conname = v_fk.fk_name
        ) THEN
            EXECUTE format(
                'ALTER TABLE labtrack_schema.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES labtrack_schema.%I (%I) ON DELETE %s;',
                v_fk.src_tbl, v_fk.fk_name, v_fk.src_col, v_fk.dst_tbl, v_fk.dst_col, v_fk.on_del
            );
        END IF;
    END LOOP;
END
$$;

-- =========================================================================
-- F. ENTERPRISE CHECK & PARTIAL UNIQUE DATA-INTEGRITY CONSTRAINTS
-- =========================================================================
UPDATE labtrack_schema."Laboratories" SET "Capacity" = 30 WHERE "Capacity" IS NULL OR "Capacity" <= 0;
UPDATE labtrack_schema."PcUsageLogs"  SET "DurationMinutes" = 0 WHERE "DurationMinutes" < 0;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_role_valid') THEN
        ALTER TABLE labtrack_schema."Users"
            ADD CONSTRAINT chk_users_role_valid
            CHECK (UPPER(TRIM("Role")) IN ('ADMIN', 'ADMIN_TECHNICIAN', 'ADMINISTRATOR', 'TECHNICIAN', 'INSTRUCTOR', 'STUDENT', 'STAFF'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_laboratories_capacity_positive') THEN
        ALTER TABLE labtrack_schema."Laboratories"
            ADD CONSTRAINT chk_laboratories_capacity_positive
            CHECK ("Capacity" > 0);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_workstation_status_valid') THEN
        ALTER TABLE labtrack_schema."Workstation"
            ADD CONSTRAINT chk_workstation_status_valid
            CHECK (LOWER(REPLACE(TRIM(COALESCE("Status", 'Available')), ' ', '_')) IN (
                'available', 'in_use', 'inuse', 'occupied', 'active', 'online', 'operational', 'ready',
                'maintenance', 'under_maintenance', 'repair', 'offline', 'faulty', 'down', 'out_of_order'
            ));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_reservations_time_window') THEN
        ALTER TABLE labtrack_schema."Reservations"
            ADD CONSTRAINT chk_reservations_time_window
            CHECK ("EndTimeUtc" > "StartTimeUtc");
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pcusagelogs_duration_nonneg') THEN
        ALTER TABLE labtrack_schema."PcUsageLogs"
            ADD CONSTRAINT chk_pcusagelogs_duration_nonneg
            CHECK ("DurationMinutes" >= 0 AND ("SessionEndUtc" IS NULL OR "SessionEndUtc" >= "SessionStartUtc"));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_repairtickets_cost_nonneg') THEN
        ALTER TABLE labtrack_schema."RepairTickets"
            ADD CONSTRAINT chk_repairtickets_cost_nonneg
            CHECK ("Cost" IS NULL OR "Cost" >= 0);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_maintenancerecords_cost_nonneg') THEN
        ALTER TABLE labtrack_schema."MaintenanceRecords"
            ADD CONSTRAINT chk_maintenancerecords_cost_nonneg
            CHECK ("Cost" IS NULL OR "Cost" >= 0);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_replacementrecords_qty_cost') THEN
        ALTER TABLE labtrack_schema."ReplacementRecords"
            ADD CONSTRAINT chk_replacementrecords_qty_cost
            CHECK ("Quantity" > 0 AND ("EstimatedCost" IS NULL OR "EstimatedCost" >= 0) AND ("ApprovedCost" IS NULL OR "ApprovedCost" >= 0));
    END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_workstation_active_code
    ON labtrack_schema."Workstation" (UPPER("Code"))
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_users_campus_active
    ON labtrack_schema."Users" ("CampusId")
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_labs_campus_active
    ON labtrack_schema."Laboratories" ("CampusId")
    WHERE "IsDeleted" = FALSE;

-- Refresh universal soft-delete allowlist to reference FinancialExpenses & Campuses instead of dropped FinancialRecords
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_soft_delete_record(
    IN p_table_name TEXT,
    IN p_record_id  UUID,
    IN p_actor      TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_table         TEXT;
    v_has_is_active BOOLEAN;
    v_has_last_mod  BOOLEAN;
    v_has_upd_at    BOOLEAN;
    v_locked_id     UUID;
    v_set_clause    TEXT := '"IsDeleted" = TRUE, "DeletedAt" = clock_timestamp()';
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    v_table := CASE LOWER(TRIM(p_table_name))
        WHEN 'campuses'             THEN 'Campuses'
        WHEN 'users'                THEN 'Users'
        WHEN 'laboratories'         THEN 'Laboratories'
        WHEN 'workstation'          THEN 'Workstation'
        WHEN 'workstations'         THEN 'Workstation'
        WHEN 'assets'               THEN 'Assets'
        WHEN 'reservations'         THEN 'Reservations'
        WHEN 'problemreports'       THEN 'ProblemReports'
        WHEN 'repairtickets'        THEN 'RepairTickets'
        WHEN 'maintenanceschedules' THEN 'MaintenanceSchedules'
        WHEN 'maintenancerecords'   THEN 'MaintenanceRecords'
        WHEN 'notifications'        THEN 'Notifications'
        WHEN 'qrcodes'              THEN 'QrCodes'
        WHEN 'pcusagelogs'          THEN 'PcUsageLogs'
        WHEN 'networkdevices'       THEN 'NetworkDevices'
        WHEN 'replacementrequests'  THEN 'ReplacementRequests'
        WHEN 'replacementrecords'   THEN 'ReplacementRecords'
        WHEN 'financialexpenses'    THEN 'FinancialExpenses'
        WHEN 'aichatsessions'       THEN 'AiChatSessions'
        ELSE NULL
    END;

    IF v_table IS NULL THEN
        RAISE EXCEPTION 'Table % is not allowlisted for universal soft delete.', p_table_name
            USING ERRCODE = '22023';
    END IF;

    IF v_table = 'Users' THEN
        CALL labtrack_schema.sp_soft_delete_user(p_record_id, p_actor, 'Soft deleted via universal CRUD');
        RETURN;
    ELSIF v_table = 'Laboratories' THEN
        CALL labtrack_schema.sp_soft_delete_laboratory(p_record_id, p_actor);
        RETURN;
    END IF;

    EXECUTE format(
        'SELECT "Id" FROM labtrack_schema.%I WHERE "Id" = $1 AND COALESCE("IsDeleted", FALSE) = FALSE FOR UPDATE',
        v_table
    ) INTO v_locked_id USING p_record_id;

    IF v_locked_id IS NULL THEN
        RAISE EXCEPTION 'Active record % in % not found or already soft-deleted.', p_record_id, v_table
            USING ERRCODE = 'P0002';
    END IF;

    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='labtrack_schema' AND table_name=v_table AND column_name='IsActive') INTO v_has_is_active;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='labtrack_schema' AND table_name=v_table AND column_name='LastModifiedAtUtc') INTO v_has_last_mod;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='labtrack_schema' AND table_name=v_table AND column_name='UpdatedAtUtc') INTO v_has_upd_at;

    IF v_has_is_active THEN v_set_clause := v_set_clause || ', "IsActive" = FALSE'; END IF;
    IF v_has_last_mod  THEN v_set_clause := v_set_clause || ', "LastModifiedAtUtc" = clock_timestamp()'; END IF;
    IF v_has_upd_at    THEN v_set_clause := v_set_clause || ', "UpdatedAtUtc" = clock_timestamp()'; END IF;

    EXECUTE format('UPDATE labtrack_schema.%I SET %s WHERE "Id" = $1', v_table, v_set_clause) USING p_record_id;

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES ('RECORD_SOFT_DELETED', v_table, p_record_id::TEXT,
            jsonb_build_object('table', v_table, 'recordId', p_record_id, 'actor', COALESCE(NULLIF(p_actor, ''), current_user)));
END;
$$;