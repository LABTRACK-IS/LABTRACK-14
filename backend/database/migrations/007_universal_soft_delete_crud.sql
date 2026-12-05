-- 007_universal_soft_delete_crud.sql
-- Universal Soft-Delete CRUD Procedures, Remaining Audit Triggers & Recycle Bin View

-- 1. Attach Universal JSONB Audit Trigger to all remaining core CRUD tables
DROP TRIGGER IF EXISTS trg_audit_notifications ON labtrack_schema."Notifications";
CREATE TRIGGER trg_audit_notifications
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Notifications"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_pc_usage_logs ON labtrack_schema."PcUsageLogs";
CREATE TRIGGER trg_audit_pc_usage_logs
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."PcUsageLogs"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_maintenance_records ON labtrack_schema."MaintenanceRecords";
CREATE TRIGGER trg_audit_maintenance_records
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."MaintenanceRecords"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_qr_codes ON labtrack_schema."QrCodes";
CREATE TRIGGER trg_audit_qr_codes
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."QrCodes"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_network_devices ON labtrack_schema."NetworkDevices";
CREATE TRIGGER trg_audit_network_devices
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."NetworkDevices"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_replacement_requests ON labtrack_schema."ReplacementRequests";
CREATE TRIGGER trg_audit_replacement_requests
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."ReplacementRequests"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_financial_records ON labtrack_schema."FinancialRecords";
CREATE TRIGGER trg_audit_financial_records
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."FinancialRecords"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

-- 2. Allowlisted Universal Soft-Delete Stored Procedure (Safe format('%I') + FOR UPDATE)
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

    -- Strict allowlist prevents any unsafe identifier injection
    v_table := CASE LOWER(TRIM(p_table_name))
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
        WHEN 'financialrecords'     THEN 'FinancialRecords'
        WHEN 'aichatsessions'       THEN 'AiChatSessions'
        ELSE NULL
    END;

    IF v_table IS NULL THEN
        RAISE EXCEPTION 'Table % is not allowlisted for universal soft delete.', p_table_name
            USING ERRCODE = '22023';
    END IF;

    -- Delegate Users & Laboratories to their specialized atomic workflows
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

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'labtrack_schema' AND table_name = v_table AND column_name = 'IsActive'
    ) INTO v_has_is_active;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'labtrack_schema' AND table_name = v_table AND column_name = 'LastModifiedAtUtc'
    ) INTO v_has_last_mod;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'labtrack_schema' AND table_name = v_table AND column_name = 'UpdatedAtUtc'
    ) INTO v_has_upd_at;

    IF v_has_is_active THEN
        v_set_clause := v_set_clause || ', "IsActive" = FALSE';
    END IF;
    IF v_has_last_mod THEN
        v_set_clause := v_set_clause || ', "LastModifiedAtUtc" = clock_timestamp()';
    END IF;
    IF v_has_upd_at THEN
        v_set_clause := v_set_clause || ', "UpdatedAtUtc" = clock_timestamp()';
    END IF;

    EXECUTE format(
        'UPDATE labtrack_schema.%I SET %s WHERE "Id" = $1',
        v_table, v_set_clause
    ) USING p_record_id;

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'RECORD_SOFT_DELETED',
        v_table,
        p_record_id::TEXT,
        jsonb_build_object('table', v_table, 'recordId', p_record_id, 'actor', COALESCE(NULLIF(p_actor, ''), current_user))
    );
END;
$$;

-- 3. Allowlisted Soft-Delete Restore Stored Procedure (Enterprise Recovery)
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_restore_soft_deleted_record(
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
    v_set_clause    TEXT := '"IsDeleted" = FALSE, "DeletedAt" = NULL';
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    v_table := CASE LOWER(TRIM(p_table_name))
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
        WHEN 'financialrecords'     THEN 'FinancialRecords'
        WHEN 'aichatsessions'       THEN 'AiChatSessions'
        ELSE NULL
    END;

    IF v_table IS NULL THEN
        RAISE EXCEPTION 'Table % is not allowlisted for restore.', p_table_name
            USING ERRCODE = '22023';
    END IF;

    EXECUTE format(
        'SELECT "Id" FROM labtrack_schema.%I WHERE "Id" = $1 AND "IsDeleted" = TRUE FOR UPDATE',
        v_table
    ) INTO v_locked_id USING p_record_id;

    IF v_locked_id IS NULL THEN
        RAISE EXCEPTION 'Soft-deleted record % in % not found.', p_record_id, v_table
            USING ERRCODE = 'P0002';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'labtrack_schema' AND table_name = v_table AND column_name = 'IsActive'
    ) INTO v_has_is_active;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'labtrack_schema' AND table_name = v_table AND column_name = 'LastModifiedAtUtc'
    ) INTO v_has_last_mod;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'labtrack_schema' AND table_name = v_table AND column_name = 'UpdatedAtUtc'
    ) INTO v_has_upd_at;

    IF v_has_is_active THEN
        v_set_clause := v_set_clause || ', "IsActive" = TRUE';
    END IF;
    IF v_has_last_mod THEN
        v_set_clause := v_set_clause || ', "LastModifiedAtUtc" = clock_timestamp()';
    END IF;
    IF v_has_upd_at THEN
        v_set_clause := v_set_clause || ', "UpdatedAtUtc" = clock_timestamp()';
    END IF;

    EXECUTE format(
        'UPDATE labtrack_schema.%I SET %s WHERE "Id" = $1',
        v_table, v_set_clause
    ) USING p_record_id;

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'RECORD_RESTORED',
        v_table,
        p_record_id::TEXT,
        jsonb_build_object('table', v_table, 'recordId', p_record_id, 'actor', COALESCE(NULLIF(p_actor, ''), current_user))
    );
END;
$$;

-- 4. Unified Soft-Deleted Recycle Bin Reporting View (Audit Proof for Defense & Admin Restore)
CREATE OR REPLACE VIEW reporting.vw_soft_deleted_records AS
SELECT 'Users'::TEXT AS entity_table, "Id" AS record_id,
       TRIM(COALESCE("FirstName",'') || ' ' || COALESCE("LastName",'')) || ' (' || COALESCE("Email",'') || ')' AS label,
       "DeletedAt" AS deleted_at_utc
FROM labtrack_schema."Users" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'Laboratories', "Id", COALESCE("Name",'Laboratory'), "DeletedAt"
FROM labtrack_schema."Laboratories" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'Workstation', "Id", COALESCE("Code",'') || ' - ' || COALESCE("Name",''), "DeletedAt"
FROM labtrack_schema."Workstation" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'Assets', "Id", COALESCE("AssetTag",'') || ' - ' || COALESCE("Name",''), "DeletedAt"
FROM labtrack_schema."Assets" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'Reservations', "Id", COALESCE("Title", COALESCE("Purpose",'Reservation')), "DeletedAt"
FROM labtrack_schema."Reservations" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'ProblemReports', "Id", COALESCE("Title",'Problem Report'), "DeletedAt"
FROM labtrack_schema."ProblemReports" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'RepairTickets', "Id", COALESCE("Title",'Repair Ticket'), "DeletedAt"
FROM labtrack_schema."RepairTickets" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'MaintenanceRecords', "Id", COALESCE("Title", COALESCE("MaintenanceType",'Maintenance')), "DeletedAt"
FROM labtrack_schema."MaintenanceRecords" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'Notifications', "Id", COALESCE("Title",'Notification'), "DeletedAt"
FROM labtrack_schema."Notifications" WHERE "IsDeleted" = TRUE
UNION ALL
SELECT 'QrCodes', "Id", COALESCE("CodeValue",'QR Code'), "DeletedAt"
FROM labtrack_schema."QrCodes" WHERE "IsDeleted" = TRUE;