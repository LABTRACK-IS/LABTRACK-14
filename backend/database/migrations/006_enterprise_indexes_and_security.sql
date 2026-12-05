-- 006_enterprise_indexes_and_security.sql
-- Partial Indexes (Soft-Delete Optimized), Expression Indexes, GIN JSONB Indexes, Roles & RLS Policy

-- 1. Partial Indexes (Active Non-Deleted Queries -> Massive Read Speedup)
CREATE INDEX IF NOT EXISTS idx_users_active_email_lower
    ON labtrack_schema."Users" (LOWER("Email"))
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_users_active_role
    ON labtrack_schema."Users" ("Role", "IsActive")
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_workstation_active_lab_status
    ON labtrack_schema."Workstation" ("LaboratoryId", "Status")
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_pcusagelogs_open_sessions
    ON labtrack_schema."PcUsageLogs" ("WorkstationId", "SessionStartUtc" DESC)
    WHERE "IsDeleted" = FALSE AND "SessionEndUtc" IS NULL;

CREATE INDEX IF NOT EXISTS idx_problemreports_open_priority
    ON labtrack_schema."ProblemReports" ("Status", "Priority", "ReportedAtUtc" DESC)
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_reservations_active_window
    ON labtrack_schema."Reservations" ("LaboratoryId", "StartTimeUtc", "EndTimeUtc")
    WHERE "IsDeleted" = FALSE;

CREATE INDEX IF NOT EXISTS idx_notifications_unread_user
    ON labtrack_schema."Notifications" ("UserId", "CreatedAtUtc" DESC)
    WHERE "IsDeleted" = FALSE AND "IsRead" = FALSE;

-- 2. GIN Indexes for JSONB Universal Audit & Outbox Engines
CREATE INDEX IF NOT EXISTS idx_audit_row_changes_table_time
    ON audit.row_changes (schema_name, table_name, changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_row_changes_record_gin
    ON audit.row_changes USING GIN (record_id);

CREATE INDEX IF NOT EXISTS idx_audit_row_changes_diff_gin
    ON audit.row_changes USING GIN (changed_fields);

CREATE INDEX IF NOT EXISTS idx_outbox_pending_poll
    ON audit.outbox_events (next_attempt_at, event_id)
    WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_outbox_payload_gin
    ON audit.outbox_events USING GIN (payload);

-- 3. Least-Privilege Non-Login Reporting Role & Row-Level Security Demonstration Policy
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'labtrack_reporting_reader') THEN
        CREATE ROLE labtrack_reporting_reader NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'labtrack_student_scoped') THEN
        CREATE ROLE labtrack_student_scoped NOLOGIN;
    END IF;
END
$$;

GRANT USAGE ON SCHEMA reporting, audit, security, labtrack_schema TO labtrack_reporting_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA reporting TO labtrack_reporting_reader;
GRANT EXECUTE ON FUNCTION labtrack_schema.fn_get_live_command_telemetry() TO labtrack_reporting_reader;
GRANT EXECUTE ON FUNCTION labtrack_schema.fn_get_laboratory_occupancy_ranking() TO labtrack_reporting_reader;
GRANT EXECUTE ON FUNCTION labtrack_schema.fn_get_workstation_health_matrix(UUID) TO labtrack_reporting_reader;

-- Row-Level Security on Partitioned Activity Stream (Students only see their own actor events; admins/owners unaffected)
GRANT USAGE ON SCHEMA audit, security TO labtrack_student_scoped;
GRANT SELECT ON audit.lab_activity_stream TO labtrack_student_scoped;

ALTER TABLE audit.lab_activity_stream ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pol_activity_student_self ON audit.lab_activity_stream;
CREATE POLICY pol_activity_student_self
    ON audit.lab_activity_stream
    FOR SELECT
    TO labtrack_student_scoped
    USING (actor = security.fn_current_actor());

DROP POLICY IF EXISTS pol_activity_reporting_all ON audit.lab_activity_stream;
CREATE POLICY pol_activity_reporting_all
    ON audit.lab_activity_stream
    FOR SELECT
    TO labtrack_reporting_reader
    USING (TRUE);