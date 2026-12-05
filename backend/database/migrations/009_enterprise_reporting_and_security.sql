-- 009_enterprise_reporting_and_security.sql
-- Populates enterprise REPORTING and SECURITY schemas with tables, views, materialized views,
-- functions, procedures, triggers, RBAC matrix, column-level privileges, and live Row-Level Security.

-- =========================================================================
-- PART A: REPORTING SCHEMA (TABLES, CONSOLIDATED VIEWS, MATVIEW, PROCEDURE)
-- =========================================================================

-- 1. Daily Campus KPI Snapshots (Idempotent UPSERT historical ledger)
CREATE TABLE IF NOT EXISTS reporting.daily_campus_kpi_snapshots (
    snapshot_id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    snapshot_date             DATE NOT NULL DEFAULT CURRENT_DATE,
    campus_id                 UUID NOT NULL REFERENCES labtrack_schema."Campuses"("Id") ON DELETE RESTRICT,
    active_users              INTEGER NOT NULL DEFAULT 0 CHECK (active_users >= 0),
    active_laboratories       INTEGER NOT NULL DEFAULT 0 CHECK (active_laboratories >= 0),
    total_workstations        INTEGER NOT NULL DEFAULT 0 CHECK (total_workstations >= 0),
    available_workstations    INTEGER NOT NULL DEFAULT 0 CHECK (available_workstations >= 0),
    maintenance_workstations  INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_workstations >= 0),
    active_sessions           INTEGER NOT NULL DEFAULT 0 CHECK (active_sessions >= 0),
    open_problem_reports      INTEGER NOT NULL DEFAULT 0 CHECK (open_problem_reports >= 0),
    critical_reports          INTEGER NOT NULL DEFAULT 0 CHECK (critical_reports >= 0),
    fleet_health_pct          NUMERIC(5,2) NOT NULL DEFAULT 100.00 CHECK (fleet_health_pct >= 0 AND fleet_health_pct <= 100),
    occupancy_rate_pct        NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (occupancy_rate_pct >= 0 AND occupancy_rate_pct <= 100),
    captured_by               TEXT NOT NULL DEFAULT current_user,
    captured_at_utc           TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (snapshot_date, campus_id)
);

-- 2. Official Generated Reports Ledger (Tracks Admin/Instructor report exports)
CREATE TABLE IF NOT EXISTS reporting.generated_reports_ledger (
    report_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    report_code          VARCHAR(40) NOT NULL UNIQUE,
    report_type          TEXT NOT NULL CHECK (report_type IN (
                             'CAMPUS_KPI', 'LAB_UTILIZATION', 'WORKSTATION_HEALTH',
                             'MAINTENANCE_COST', 'AUDIT_TRAIL', 'SECURITY_POSTURE'
                         )),
    laboratory_id        UUID REFERENCES labtrack_schema."Laboratories"("Id") ON DELETE SET NULL,
    generated_by_user_id UUID REFERENCES labtrack_schema."Users"("Id") ON DELETE SET NULL,
    parameters_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
    row_count            INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
    status               TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED')),
    generated_at_utc     TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_kpi_snapshots_date_desc
    ON reporting.daily_campus_kpi_snapshots (snapshot_date DESC, campus_id);

CREATE INDEX IF NOT EXISTS idx_generated_reports_params_gin
    ON reporting.generated_reports_ledger USING GIN (parameters_json);

-- 3. Consolidate unused legacy labtrack_schema.View_* into clean reporting.* views
CREATE OR REPLACE VIEW reporting.vw_asset_inventory_details AS
SELECT
    a."Id"            AS asset_id,
    a."AssetTag"      AS asset_tag,
    a."Name"          AS asset_name,
    a."Category"      AS category,
    a."SerialNumber"  AS serial_number,
    a."Status"        AS status,
    l."Id"            AS laboratory_id,
    l."Name"          AS laboratory_name,
    l."Building"      AS building,
    l."RoomNumber"    AS room_number,
    c."Name"          AS campus_name,
    a."CreatedAtUtc"  AS created_at_utc
FROM labtrack_schema."Assets" a
LEFT JOIN labtrack_schema."Laboratories" l ON l."Id" = a."LaboratoryId" AND l."IsDeleted" = FALSE
LEFT JOIN labtrack_schema."Campuses" c     ON c."Id" = l."CampusId"     AND c."IsDeleted" = FALSE
WHERE a."IsDeleted" = FALSE;

CREATE OR REPLACE VIEW reporting.vw_financial_expense_summary AS
SELECT
    COALESCE(l."Name", 'Campus-Wide')::TEXT AS laboratory_name,
    COUNT(fe."Id")                          AS expense_count,
    COALESCE(SUM(fe."Amount"), 0)::NUMERIC(14,2) AS total_expenses,
    MIN(fe."ExpenseDateUtc")                AS earliest_expense_utc,
    MAX(fe."ExpenseDateUtc")                AS latest_expense_utc
FROM labtrack_schema."FinancialExpenses" fe
LEFT JOIN labtrack_schema."Laboratories" l ON l."Id" = fe."LaboratoryId" AND l."IsDeleted" = FALSE
WHERE fe."IsDeleted" = FALSE
GROUP BY COALESCE(l."Name", 'Campus-Wide');

CREATE OR REPLACE VIEW reporting.vw_database_health_contract AS
SELECT
    n.nspname                                AS schema_name,
    c.relname                                AS table_name,
    COALESCE(s.n_live_tup, 0)                AS live_tuples,
    COALESCE(s.n_dead_tup, 0)                AS dead_tuples,
    COALESCE(s.seq_scan, 0)                  AS seq_scans,
    COALESCE(s.idx_scan, 0)                  AS idx_scans,
    pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relkind = 'r'
  AND n.nspname IN ('labtrack_schema', 'ai', 'audit', 'reporting', 'security')
ORDER BY n.nspname, c.relname;

-- Drop 5 verified unused legacy views from labtrack_schema (0 C#/Python code refs)
DROP VIEW IF EXISTS labtrack_schema."View_AssetDetails";
DROP VIEW IF EXISTS labtrack_schema."View_DashboardStats";
DROP VIEW IF EXISTS labtrack_schema."View_DatabaseContract";
DROP VIEW IF EXISTS labtrack_schema."View_FinancialSummary";
DROP VIEW IF EXISTS labtrack_schema."View_LaboratorySummary";

-- 4. Second Materialized View: Daily Lab Usage Trends (CONCURRENTLY refreshable)
CREATE MATERIALIZED VIEW IF NOT EXISTS reporting.mv_daily_usage_trends AS
SELECT
    DATE(p."SessionStartUtc" AT TIME ZONE 'UTC') AS usage_date,
    w."LaboratoryId"                             AS laboratory_id,
    COALESCE(l."Name", 'Unassigned')::TEXT       AS laboratory_name,
    COUNT(p."Id")                                AS session_count,
    COUNT(DISTINCT p."UserId")                   AS unique_users,
    ROUND(COALESCE(SUM(p."DurationMinutes"), 0)::NUMERIC, 2) AS total_minutes,
    clock_timestamp()                            AS refreshed_at_utc
FROM labtrack_schema."PcUsageLogs" p
JOIN labtrack_schema."Workstation" w ON w."Id" = p."WorkstationId"
LEFT JOIN labtrack_schema."Laboratories" l ON l."Id" = w."LaboratoryId"
WHERE p."IsDeleted" = FALSE
GROUP BY DATE(p."SessionStartUtc" AT TIME ZONE 'UTC'), w."LaboratoryId", COALESCE(l."Name", 'Unassigned');

CREATE UNIQUE INDEX IF NOT EXISTS ux_mv_daily_usage_trends
    ON reporting.mv_daily_usage_trends (usage_date, laboratory_id);

-- Update refresh helper to refresh BOTH materialized views CONCURRENTLY
CREATE OR REPLACE FUNCTION reporting.fn_refresh_analytics_matviews()
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY reporting.mv_lab_utilization_analytics;
    REFRESH MATERIALIZED VIEW CONCURRENTLY reporting.mv_daily_usage_trends;
    RETURN clock_timestamp();
END;
$$;

-- 5. Stored Procedure: Capture Daily Campus KPI Snapshot (Idempotent UPSERT)
CREATE OR REPLACE PROCEDURE reporting.sp_capture_daily_campus_snapshot(
    IN p_actor TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_campus RECORD;
    v_telem  JSONB;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);
    v_telem := labtrack_schema.fn_get_live_command_telemetry();

    FOR v_campus IN
        SELECT "Id" FROM labtrack_schema."Campuses" WHERE "IsDeleted" = FALSE AND "IsActive" = TRUE
    LOOP
        INSERT INTO reporting.daily_campus_kpi_snapshots (
            snapshot_date, campus_id, active_users, active_laboratories,
            total_workstations, available_workstations, maintenance_workstations,
            active_sessions, open_problem_reports, critical_reports,
            fleet_health_pct, occupancy_rate_pct, captured_by, captured_at_utc
        ) VALUES (
            CURRENT_DATE,
            v_campus."Id",
            COALESCE((v_telem ->> 'activeUsers')::INTEGER, 0),
            COALESCE((v_telem ->> 'activeLaboratories')::INTEGER, 0),
            COALESCE((v_telem ->> 'totalWorkstations')::INTEGER, 0),
            COALESCE((v_telem ->> 'availableWorkstations')::INTEGER, 0),
            COALESCE((v_telem ->> 'maintenanceWorkstations')::INTEGER, 0),
            COALESCE((v_telem ->> 'activeSessions')::INTEGER, 0),
            COALESCE((v_telem ->> 'openProblemReports')::INTEGER, 0),
            COALESCE((v_telem ->> 'criticalReports')::INTEGER, 0),
            COALESCE((v_telem ->> 'fleetHealthPct')::NUMERIC(5,2), 100.00),
            COALESCE((v_telem ->> 'occupancyRatePct')::NUMERIC(5,2), 0.00),
            COALESCE(NULLIF(p_actor, ''), current_user),
            clock_timestamp()
        )
        ON CONFLICT (snapshot_date, campus_id) DO UPDATE SET
            active_users             = EXCLUDED.active_users,
            active_laboratories      = EXCLUDED.active_laboratories,
            total_workstations       = EXCLUDED.total_workstations,
            available_workstations   = EXCLUDED.available_workstations,
            maintenance_workstations = EXCLUDED.maintenance_workstations,
            active_sessions          = EXCLUDED.active_sessions,
            open_problem_reports     = EXCLUDED.open_problem_reports,
            critical_reports         = EXCLUDED.critical_reports,
            fleet_health_pct         = EXCLUDED.fleet_health_pct,
            occupancy_rate_pct       = EXCLUDED.occupancy_rate_pct,
            captured_by              = EXCLUDED.captured_by,
            captured_at_utc          = clock_timestamp();
    END LOOP;
END;
$$;

-- =========================================================================
-- PART B: SECURITY SCHEMA (RBAC MATRIX, ACCESS EVENTS, VIEWS, PROCS, RLS)
-- =========================================================================

-- 1. Trusted Session Context Resolvers
CREATE OR REPLACE FUNCTION security.fn_current_user_id()
RETURNS UUID
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_raw TEXT;
BEGIN
    v_raw := NULLIF(TRIM(current_setting('app.user_id', true)), '');
    IF v_raw IS NULL THEN RETURN NULL; END IF;
    RETURN v_raw::UUID;
EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION security.fn_current_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
    SELECT UPPER(COALESCE(NULLIF(TRIM(current_setting('app.role', true)), ''), current_user));
$$;

-- 2. Formal RBAC Permission Matrix Table
CREATE TABLE IF NOT EXISTS security.role_permissions (
    permission_id   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    role_name       VARCHAR(40) NOT NULL CHECK (role_name IN (
                        'ADMIN', 'ADMIN_TECHNICIAN', 'ADMINISTRATOR', 'TECHNICIAN', 'INSTRUCTOR', 'STUDENT'
                    )),
    module_name     VARCHAR(60) NOT NULL,
    can_read        BOOLEAN NOT NULL DEFAULT FALSE,
    can_create      BOOLEAN NOT NULL DEFAULT FALSE,
    can_update      BOOLEAN NOT NULL DEFAULT FALSE,
    can_soft_delete BOOLEAN NOT NULL DEFAULT FALSE,
    can_restore     BOOLEAN NOT NULL DEFAULT FALSE,
    can_view_audit  BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at_utc  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (role_name, module_name)
);

-- Seed Accurate LabTrack Role Permissions (Idempotent UPSERT)
INSERT INTO security.role_permissions (
    role_name, module_name, can_read, can_create, can_update, can_soft_delete, can_restore, can_view_audit
) VALUES
    -- ADMIN & ADMIN_TECHNICIAN (Full Enterprise Control)
    ('ADMIN',            'users',           TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN',            'laboratories',    TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN',            'workstations',    TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN',            'reservations',    TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN',            'problem_reports', TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN',            'maintenance',     TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN',            'audit_logs',      TRUE, FALSE, FALSE, FALSE, FALSE, TRUE),
    ('ADMIN_TECHNICIAN', 'users',           TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN_TECHNICIAN', 'laboratories',    TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN_TECHNICIAN', 'workstations',    TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN_TECHNICIAN', 'reservations',    TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN_TECHNICIAN', 'problem_reports', TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN_TECHNICIAN', 'maintenance',     TRUE, TRUE,  TRUE,  TRUE,  TRUE,  TRUE),
    ('ADMIN_TECHNICIAN', 'audit_logs',      TRUE, FALSE, FALSE, FALSE, FALSE, TRUE),
    -- INSTRUCTOR (Lab Sessions, Reservations, Reports & Student Monitoring)
    ('INSTRUCTOR',       'users',           TRUE, FALSE, FALSE, FALSE, FALSE, FALSE),
    ('INSTRUCTOR',       'laboratories',    TRUE, FALSE, FALSE, FALSE, FALSE, FALSE),
    ('INSTRUCTOR',       'workstations',    TRUE, TRUE,  TRUE,  TRUE,  FALSE, FALSE),
    ('INSTRUCTOR',       'reservations',    TRUE, TRUE,  TRUE,  TRUE,  FALSE, FALSE),
    ('INSTRUCTOR',       'problem_reports', TRUE, TRUE,  TRUE,  TRUE,  FALSE, FALSE),
    ('INSTRUCTOR',       'maintenance',     TRUE, FALSE, FALSE, FALSE, FALSE, FALSE),
    ('INSTRUCTOR',       'audit_logs',      FALSE,FALSE, FALSE, FALSE, FALSE, FALSE),
    -- STUDENT (Self-Scoped Sessions, QR Check-In, Problem Reporting & Own Notifications)
    ('STUDENT',          'users',           FALSE,FALSE, FALSE, FALSE, FALSE, FALSE),
    ('STUDENT',          'laboratories',    TRUE, FALSE, FALSE, FALSE, FALSE, FALSE),
    ('STUDENT',          'workstations',    TRUE, FALSE, FALSE, FALSE, FALSE, FALSE),
    ('STUDENT',          'reservations',    TRUE, TRUE,  FALSE, FALSE, FALSE, FALSE),
    ('STUDENT',          'problem_reports', TRUE, TRUE,  FALSE, FALSE, FALSE, FALSE),
    ('STUDENT',          'maintenance',     FALSE,FALSE, FALSE, FALSE, FALSE, FALSE),
    ('STUDENT',          'audit_logs',      FALSE,FALSE, FALSE, FALSE, FALSE, FALSE)
ON CONFLICT (role_name, module_name) DO UPDATE SET
    can_read        = EXCLUDED.can_read,
    can_create      = EXCLUDED.can_create,
    can_update      = EXCLUDED.can_update,
    can_soft_delete = EXCLUDED.can_soft_delete,
    can_restore     = EXCLUDED.can_restore,
    can_view_audit  = EXCLUDED.can_view_audit,
    updated_at_utc  = clock_timestamp();

-- 3. Security Access & Lifecycle Events Ledger (Linked via FK to Users)
CREATE TABLE IF NOT EXISTS security.access_events (
    event_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id         UUID REFERENCES labtrack_schema."Users"("Id") ON DELETE SET NULL,
    actor_email     TEXT NOT NULL DEFAULT current_user,
    event_type      TEXT NOT NULL CHECK (event_type IN (
                        'LOGIN_SUCCESS', 'LOGIN_FAILED', 'ROLE_CHANGED',
                        'USER_ACTIVATED', 'USER_DEACTIVATED', 'USER_SOFT_DELETED',
                        'USER_RESTORED', 'SESSION_REVOKED', 'PERMISSION_DENIED',
                        'SECURITY_BASELINE_VERIFIED'
                    )),
    severity        TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARN', 'CRITICAL')),
    ip_address      TEXT,
    details         JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_security_access_events_user_time
    ON security.access_events (user_id, occurred_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_security_access_events_details_gin
    ON security.access_events USING GIN (details);

-- 4. RBAC Permission Evaluator Function
CREATE OR REPLACE FUNCTION security.fn_check_permission(
    p_role   TEXT,
    p_module TEXT,
    p_action TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_allowed BOOLEAN := FALSE;
BEGIN
    SELECT CASE LOWER(TRIM(p_action))
        WHEN 'read'        THEN rp.can_read
        WHEN 'create'      THEN rp.can_create
        WHEN 'update'      THEN rp.can_update
        WHEN 'soft_delete' THEN rp.can_soft_delete
        WHEN 'delete'      THEN rp.can_soft_delete
        WHEN 'restore'     THEN rp.can_restore
        WHEN 'audit'       THEN rp.can_view_audit
        ELSE FALSE
    END
    INTO v_allowed
    FROM security.role_permissions rp
    WHERE rp.role_name = UPPER(TRIM(p_role))
      AND LOWER(rp.module_name) = LOWER(TRIM(p_module));

    RETURN COALESCE(v_allowed, FALSE);
END;
$$;

-- 5. Controlled SECURITY DEFINER Logging Procedure (safe search_path)
CREATE OR REPLACE PROCEDURE security.sp_log_security_event(
    IN p_user_id     UUID,
    IN p_actor_email TEXT,
    IN p_event_type  TEXT,
    IN p_severity    TEXT DEFAULT 'INFO',
    IN p_ip_address  TEXT DEFAULT NULL,
    IN p_details     JSONB DEFAULT '{}'::jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, security, labtrack_schema
AS $$
BEGIN
    INSERT INTO security.access_events (user_id, actor_email, event_type, severity, ip_address, details)
    VALUES (
        p_user_id,
        COALESCE(NULLIF(p_actor_email, ''), security.fn_current_actor()),
        UPPER(TRIM(p_event_type)),
        UPPER(TRIM(COALESCE(p_severity, 'INFO'))),
        p_ip_address,
        COALESCE(p_details, '{}'::jsonb)
    );
END;
$$;

-- 6. Atomic Emergency Session Revocation Procedure (Row Locking + Audit + Outbox)
CREATE OR REPLACE PROCEDURE security.sp_revoke_user_sessions(
    IN p_user_id UUID,
    IN p_actor   TEXT DEFAULT 'system',
    IN p_reason  TEXT DEFAULT 'Administrative session revocation'
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, security, audit, labtrack_schema
AS $$
DECLARE
    v_email TEXT;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    SELECT "Email" INTO v_email
    FROM labtrack_schema."Users"
    WHERE "Id" = p_user_id AND "IsDeleted" = FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active user % not found for session revocation.', p_user_id
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE labtrack_schema."AuthSessions" SET "RevokedAtUtc" = clock_timestamp() WHERE "UserId" = p_user_id AND "RevokedAtUtc" IS NULL AND "IsDeleted" = FALSE;

    UPDATE labtrack_schema."PcUsageLogs"
    SET "SessionEndUtc" = clock_timestamp(),
        "Status"        = 'Revoked'
    WHERE "UserId" = p_user_id AND "SessionEndUtc" IS NULL AND "IsDeleted" = FALSE;

    INSERT INTO security.access_events (user_id, actor_email, event_type, severity, details)
    VALUES (
        p_user_id,
        COALESCE(NULLIF(p_actor, ''), current_user),
        'SESSION_REVOKED',
        'WARN',
        jsonb_build_object('targetEmail', v_email, 'reason', p_reason)
    );

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'USER_SESSIONS_REVOKED',
        'User',
        p_user_id::TEXT,
        jsonb_build_object('userId', p_user_id, 'email', v_email, 'reason', p_reason)
    );
END;
$$;

-- 7. Automatic Security Lifecycle Trigger on Users (Logs Role/Status/Soft-Delete Events)
CREATE OR REPLACE FUNCTION security.fn_log_user_security_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, security, labtrack_schema
AS $$
DECLARE
    v_actor TEXT := security.fn_current_actor();
BEGIN
    IF OLD."Role" IS DISTINCT FROM NEW."Role" THEN
        INSERT INTO security.access_events (user_id, actor_email, event_type, severity, details)
        VALUES (NEW."Id", v_actor, 'ROLE_CHANGED', 'CRITICAL',
                jsonb_build_object('email', NEW."Email", 'oldRole', OLD."Role", 'newRole', NEW."Role"));
    END IF;

    IF OLD."IsDeleted" = FALSE AND NEW."IsDeleted" = TRUE THEN
        INSERT INTO security.access_events (user_id, actor_email, event_type, severity, details)
        VALUES (NEW."Id", v_actor, 'USER_SOFT_DELETED', 'WARN',
                jsonb_build_object('email', NEW."Email", 'role', NEW."Role"));
    ELSIF OLD."IsDeleted" = TRUE AND NEW."IsDeleted" = FALSE THEN
        INSERT INTO security.access_events (user_id, actor_email, event_type, severity, details)
        VALUES (NEW."Id", v_actor, 'USER_RESTORED', 'INFO',
                jsonb_build_object('email', NEW."Email", 'role', NEW."Role"));
    ELSIF OLD."IsActive" IS DISTINCT FROM NEW."IsActive" THEN
        INSERT INTO security.access_events (user_id, actor_email, event_type, severity, details)
        VALUES (NEW."Id", v_actor,
                CASE WHEN NEW."IsActive" THEN 'USER_ACTIVATED' ELSE 'USER_DEACTIVATED' END,
                CASE WHEN NEW."IsActive" THEN 'INFO' ELSE 'WARN' END,
                jsonb_build_object('email', NEW."Email"));
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_security_user_lifecycle ON labtrack_schema."Users";
CREATE TRIGGER trg_security_user_lifecycle
    AFTER UPDATE OF "Role", "IsActive", "IsDeleted" ON labtrack_schema."Users"
    FOR EACH ROW
    WHEN (
        OLD."Role" IS DISTINCT FROM NEW."Role"
        OR OLD."IsActive" IS DISTINCT FROM NEW."IsActive"
        OR OLD."IsDeleted" IS DISTINCT FROM NEW."IsDeleted"
    )
    EXECUTE FUNCTION security.fn_log_user_security_lifecycle();

-- 8. Security Views (Never expose PasswordHash, Pin, or RefreshToken)
CREATE OR REPLACE VIEW security.vw_rbac_permission_matrix AS
SELECT role_name, module_name, can_read, can_create, can_update, can_soft_delete, can_restore, can_view_audit, updated_at_utc
FROM security.role_permissions
ORDER BY role_name, module_name;

CREATE OR REPLACE VIEW security.vw_active_auth_sessions AS
SELECT
    a."Id"       AS session_id,
    a."UserId"   AS user_id,
    u."Email"    AS email,
    u."Role"     AS role,
    a."IpAddress"     AS ip_address,
    a."CreatedAtUtc" AS created_at_utc,
    a."ExpiresAtUtc" AS expires_at_utc
FROM labtrack_schema."AuthSessions" a
JOIN labtrack_schema."Users" u ON u."Id" = a."UserId" AND u."IsDeleted" = FALSE
WHERE a."IsDeleted" = FALSE AND a."RevokedAtUtc" IS NULL AND (a."ExpiresAtUtc" IS NULL OR a."ExpiresAtUtc" > clock_timestamp());

CREATE OR REPLACE VIEW security.vw_rls_governance_catalog AS
SELECT
    schemaname AS schema_name,
    tablename  AS table_name,
    policyname AS policy_name,
    roles      AS target_roles,
    cmd        AS command_scope,
    qual       AS predicate_using
FROM pg_policies
WHERE schemaname IN ('labtrack_schema', 'audit', 'security', 'reporting', 'ai')
ORDER BY schemaname, tablename, policyname;

CREATE OR REPLACE VIEW security.vw_security_posture_summary AS
SELECT
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = FALSE AND "IsActive" = TRUE) AS active_accounts,
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = FALSE AND "IsActive" = FALSE) AS suspended_accounts,
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = TRUE) AS soft_deleted_accounts,
    (SELECT COUNT(*) FROM security.vw_active_auth_sessions) AS active_auth_sessions,
    (SELECT COUNT(*) FROM security.role_permissions) AS rbac_rules_configured,
    (SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE c.relrowsecurity = TRUE AND n.nspname IN ('labtrack_schema','audit','security')) AS rls_protected_tables,
    (SELECT COUNT(*) FROM security.vw_rls_governance_catalog) AS active_rls_policies,
    (SELECT COUNT(*) FROM security.access_events WHERE occurred_at_utc >= clock_timestamp() - INTERVAL '24 hours') AS security_events_24h,
    clock_timestamp() AS evaluated_at_utc;

-- =========================================================================
-- PART C: LEAST-PRIVILEGE ROLES, COLUMN-LEVEL PRIVILEGES & CORE TABLE RLS
-- =========================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'labtrack_instructor_scoped') THEN
        CREATE ROLE labtrack_instructor_scoped NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'labtrack_security_auditor') THEN
        CREATE ROLE labtrack_security_auditor NOLOGIN;
    END IF;
END
$$;

-- Schema USAGE grants
GRANT USAGE ON SCHEMA reporting, security, audit, labtrack_schema TO labtrack_reporting_reader, labtrack_security_auditor;
GRANT USAGE ON SCHEMA labtrack_schema, security, audit, reporting TO labtrack_instructor_scoped, labtrack_student_scoped;

-- Reporting & Auditor read-only grants
GRANT SELECT ON ALL TABLES IN SCHEMA reporting TO labtrack_reporting_reader, labtrack_security_auditor;
GRANT SELECT ON security.vw_rbac_permission_matrix, security.vw_active_auth_sessions,
                security.vw_rls_governance_catalog, security.vw_security_posture_summary,
                security.access_events TO labtrack_security_auditor;

-- Column-Level Security on Users: Students & Instructors NEVER get SELECT on PasswordHash or Pin!
REVOKE ALL ON labtrack_schema."Users" FROM labtrack_student_scoped, labtrack_instructor_scoped, labtrack_reporting_reader;
GRANT SELECT ("Id", "FirstName", "LastName", "Email", "Role", "Department", "IsActive", "CampusId", "IsDeleted")
    ON labtrack_schema."Users" TO labtrack_student_scoped, labtrack_instructor_scoped;

GRANT SELECT ON labtrack_schema."Notifications", labtrack_schema."ProblemReports", labtrack_schema."PcUsageLogs"
    TO labtrack_student_scoped, labtrack_instructor_scoped;

GRANT EXECUTE ON FUNCTION
    security.fn_current_actor(),
    security.fn_current_user_id(),
    security.fn_current_role(),
    security.fn_check_permission(TEXT, TEXT, TEXT)
    TO labtrack_student_scoped, labtrack_instructor_scoped, labtrack_reporting_reader, labtrack_security_auditor;

-- Enable Row-Level Security on Core User-Scoped Tables (Table owner postgres/C# runtime unaffected)
ALTER TABLE labtrack_schema."Users"          ENABLE ROW LEVEL SECURITY;
ALTER TABLE labtrack_schema."Notifications"  ENABLE ROW LEVEL SECURITY;
ALTER TABLE labtrack_schema."ProblemReports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE labtrack_schema."PcUsageLogs"    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_users_student_self ON labtrack_schema."Users";
CREATE POLICY pol_users_student_self ON labtrack_schema."Users"
    FOR SELECT TO labtrack_student_scoped
    USING ("Id" = security.fn_current_user_id() AND "IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_users_instructor_directory ON labtrack_schema."Users";
CREATE POLICY pol_users_instructor_directory ON labtrack_schema."Users"
    FOR SELECT TO labtrack_instructor_scoped
    USING ("IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_notifications_student_self ON labtrack_schema."Notifications";
CREATE POLICY pol_notifications_student_self ON labtrack_schema."Notifications"
    FOR SELECT TO labtrack_student_scoped
    USING ("UserId" = security.fn_current_user_id() AND "IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_notifications_instructor_self ON labtrack_schema."Notifications";
CREATE POLICY pol_notifications_instructor_self ON labtrack_schema."Notifications"
    FOR SELECT TO labtrack_instructor_scoped
    USING ("UserId" = security.fn_current_user_id() AND "IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_problemreports_student_self ON labtrack_schema."ProblemReports";
CREATE POLICY pol_problemreports_student_self ON labtrack_schema."ProblemReports"
    FOR SELECT TO labtrack_student_scoped
    USING ("ReportedByUserId" = security.fn_current_user_id() AND "IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_problemreports_instructor_all ON labtrack_schema."ProblemReports";
CREATE POLICY pol_problemreports_instructor_all ON labtrack_schema."ProblemReports"
    FOR SELECT TO labtrack_instructor_scoped
    USING ("IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_pcusagelogs_student_self ON labtrack_schema."PcUsageLogs";
CREATE POLICY pol_pcusagelogs_student_self ON labtrack_schema."PcUsageLogs"
    FOR SELECT TO labtrack_student_scoped
    USING ("UserId" = security.fn_current_user_id() AND "IsDeleted" = FALSE);

DROP POLICY IF EXISTS pol_pcusagelogs_instructor_all ON labtrack_schema."PcUsageLogs";
CREATE POLICY pol_pcusagelogs_instructor_all ON labtrack_schema."PcUsageLogs"
    FOR SELECT TO labtrack_instructor_scoped
    USING ("IsDeleted" = FALSE);
