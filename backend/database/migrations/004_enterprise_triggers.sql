-- 004_enterprise_triggers.sql
-- Universal JSONB Audit Engine (with PasswordHash/Pin Redaction), Immutable Guard & Transition-Table Bulk Audit

-- 1. Universal Reusable JSONB Audit Trigger Function (SECURITY DEFINER + safe search_path)
CREATE OR REPLACE FUNCTION audit.fn_capture_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, audit, security, labtrack_schema
AS $$
DECLARE
    v_old       JSONB;
    v_new       JSONB;
    v_diff      JSONB;
    v_record_id JSONB;
    v_op        TEXT;
    v_actor     TEXT;
BEGIN
    v_actor := security.fn_current_actor();

    IF TG_OP = 'INSERT' THEN
        -- Enterprise PII/Secret Redaction: never store PasswordHash or Pin in audit JSONB
        v_new := to_jsonb(NEW) - 'PasswordHash' - 'Pin';
        v_record_id := jsonb_build_object('Id', COALESCE(v_new -> 'Id', v_new -> 'id'));
        v_op := 'INSERT';
        v_diff := v_new;

    ELSIF TG_OP = 'UPDATE' THEN
        v_old := to_jsonb(OLD) - 'PasswordHash' - 'Pin';
        v_new := to_jsonb(NEW) - 'PasswordHash' - 'Pin';

        -- Skip noise if no meaningful field changed
        IF v_old IS NOT DISTINCT FROM v_new THEN
            RETURN NULL;
        END IF;

        v_record_id := jsonb_build_object('Id', COALESCE(v_new -> 'Id', v_new -> 'id'));

        -- Automatically detect SOFT_DELETE transitions
        IF COALESCE((v_old ->> 'IsDeleted')::BOOLEAN, FALSE) = FALSE
           AND COALESCE((v_new ->> 'IsDeleted')::BOOLEAN, FALSE) = TRUE THEN
            v_op := 'SOFT_DELETE';
        ELSE
            v_op := 'UPDATE';
        END IF;

        SELECT COALESCE(
            jsonb_object_agg(
                n.key,
                jsonb_build_object('old', v_old -> n.key, 'new', n.value)
            ),
            '{}'::jsonb
        )
        INTO v_diff
        FROM jsonb_each(v_new) n
        WHERE (v_old -> n.key) IS DISTINCT FROM n.value;

    ELSIF TG_OP = 'DELETE' THEN
        v_old := to_jsonb(OLD) - 'PasswordHash' - 'Pin';
        v_record_id := jsonb_build_object('Id', COALESCE(v_old -> 'Id', v_old -> 'id'));
        v_op := 'DELETE';
        v_diff := NULL;
    END IF;

    INSERT INTO audit.row_changes (
        schema_name, table_name, operation, record_id, old_data, new_data, changed_fields, changed_by
    ) VALUES (
        TG_TABLE_SCHEMA, TG_TABLE_NAME, v_op, v_record_id, v_old, v_new, v_diff, v_actor
    );

    RETURN NULL;
END;
$$;

-- Attach Universal Audit Trigger to 8 Core LabTrack Tables (Idempotent)
DROP TRIGGER IF EXISTS trg_audit_users ON labtrack_schema."Users";
CREATE TRIGGER trg_audit_users
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Users"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_laboratories ON labtrack_schema."Laboratories";
CREATE TRIGGER trg_audit_laboratories
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Laboratories"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_workstation ON labtrack_schema."Workstation";
CREATE TRIGGER trg_audit_workstation
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Workstation"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_reservations ON labtrack_schema."Reservations";
CREATE TRIGGER trg_audit_reservations
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Reservations"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_problem_reports ON labtrack_schema."ProblemReports";
CREATE TRIGGER trg_audit_problem_reports
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."ProblemReports"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_repair_tickets ON labtrack_schema."RepairTickets";
CREATE TRIGGER trg_audit_repair_tickets
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."RepairTickets"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_maintenance_schedules ON labtrack_schema."MaintenanceSchedules";
CREATE TRIGGER trg_audit_maintenance_schedules
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."MaintenanceSchedules"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

DROP TRIGGER IF EXISTS trg_audit_assets ON labtrack_schema."Assets";
CREATE TRIGGER trg_audit_assets
    AFTER INSERT OR UPDATE OR DELETE ON labtrack_schema."Assets"
    FOR EACH ROW EXECUTE FUNCTION audit.fn_capture_row_change();

-- 2. Immutable Audit Protection Trigger (Prevents tampering/erasing of audit.row_changes)
CREATE OR REPLACE FUNCTION audit.fn_prevent_audit_tampering()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Audit trail table audit.row_changes is immutable; % operations are forbidden.', TG_OP
        USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_row_changes ON audit.row_changes;
CREATE TRIGGER trg_immutable_row_changes
    BEFORE UPDATE OR DELETE ON audit.row_changes
    FOR EACH ROW EXECUTE FUNCTION audit.fn_prevent_audit_tampering();

-- 3. Statement-Level Transition Table Trigger (Bulk Workstation Status Tracking into Partitioned Stream)
CREATE OR REPLACE FUNCTION audit.fn_log_bulk_workstation_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, audit, security, labtrack_schema
AS $$
BEGIN
    INSERT INTO audit.lab_activity_stream (event_type, entity_type, entity_id, actor, payload)
    SELECT
        'WORKSTATION_STATUS_TRANSITION',
        'Workstation',
        n."Id"::TEXT,
        security.fn_current_actor(),
        jsonb_build_object(
            'code', n."Code",
            'name', n."Name",
            'oldStatus', o."Status",
            'newStatus', n."Status"
        )
    FROM old_rows o
    JOIN new_rows n ON n."Id" = o."Id"
    WHERE o."Status" IS DISTINCT FROM n."Status";

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_bulk_workstation_status_stream ON labtrack_schema."Workstation";
CREATE TRIGGER trg_bulk_workstation_status_stream
    AFTER UPDATE ON labtrack_schema."Workstation"
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT
    EXECUTE FUNCTION audit.fn_log_bulk_workstation_status();

-- 4. Conditional Auto-Sync Trigger: Critical Problem Report -> Workstation Maintenance Status
CREATE OR REPLACE FUNCTION labtrack_schema.fn_sync_workstation_on_critical_report()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."WorkstationId" IS NOT NULL
       AND LOWER(COALESCE(NEW."Priority", '')) IN ('critical', 'high')
       AND LOWER(COALESCE(NEW."Status", 'open')) NOT IN ('resolved', 'closed', 'completed') THEN
        UPDATE labtrack_schema."Workstation"
        SET "Status"       = 'Maintenance',
            "UpdatedAtUtc" = clock_timestamp()
        WHERE "Id" = NEW."WorkstationId"
          AND "IsDeleted" = FALSE
          AND LOWER(COALESCE("Status", '')) <> 'maintenance';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_workstation_on_critical_report ON labtrack_schema."ProblemReports";
CREATE TRIGGER trg_sync_workstation_on_critical_report
    AFTER INSERT ON labtrack_schema."ProblemReports"
    FOR EACH ROW
    WHEN (NEW."WorkstationId" IS NOT NULL)
    EXECUTE FUNCTION labtrack_schema.fn_sync_workstation_on_critical_report();