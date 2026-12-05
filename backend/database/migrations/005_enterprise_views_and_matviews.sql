-- 005_enterprise_views_and_matviews.sql
-- Enterprise Reporting Views & Materialized View with CONCURRENTLY refresh support

-- View 1: Live Campus Overview Snapshot
CREATE OR REPLACE VIEW reporting.vw_live_campus_overview AS
SELECT
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = FALSE AND "IsActive" = TRUE) AS active_users,
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = FALSE AND UPPER("Role") IN ('ADMIN', 'ADMIN_TECHNICIAN', 'ADMINISTRATOR')) AS admin_count,
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = FALSE AND UPPER("Role") = 'INSTRUCTOR') AS instructor_count,
    (SELECT COUNT(*) FROM labtrack_schema."Users" WHERE "IsDeleted" = FALSE AND UPPER("Role") = 'STUDENT') AS student_count,
    (SELECT COUNT(*) FROM labtrack_schema."Laboratories" WHERE "IsDeleted" = FALSE AND "IsActive" = TRUE) AS active_labs,
    (SELECT COUNT(*) FROM labtrack_schema."Workstation" WHERE "IsDeleted" = FALSE) AS total_workstations,
    (SELECT COUNT(*) FROM labtrack_schema."Workstation" WHERE "IsDeleted" = FALSE AND LOWER(COALESCE("Status", 'available')) IN ('available', 'online', 'operational')) AS available_workstations,
    (SELECT COUNT(*) FROM labtrack_schema."Workstation" WHERE "IsDeleted" = FALSE AND LOWER(COALESCE("Status", '')) IN ('maintenance', 'under_maintenance', 'repair')) AS maintenance_workstations,
    (SELECT COUNT(*) FROM labtrack_schema."PcUsageLogs" WHERE "IsDeleted" = FALSE AND "SessionEndUtc" IS NULL) AS active_sessions,
    (SELECT COUNT(*) FROM labtrack_schema."ProblemReports" WHERE "IsDeleted" = FALSE AND LOWER(COALESCE("Status", 'open')) NOT IN ('resolved', 'closed', 'completed')) AS open_problem_reports,
    (SELECT COUNT(*) FROM labtrack_schema."Reservations" WHERE "IsDeleted" = FALSE AND LOWER(COALESCE("Status", '')) IN ('pending', 'requested')) AS pending_reservations,
    (SELECT COUNT(*) FROM audit.row_changes WHERE changed_at >= clock_timestamp() - INTERVAL '24 hours') AS audit_changes_24h,
    clock_timestamp() AS snapshot_utc;

-- View 2: Live Workstation Topology (joins Labs, Workstations, latest session, open reports)
CREATE OR REPLACE VIEW reporting.vw_workstation_live_topology AS
SELECT * FROM labtrack_schema.fn_get_workstation_health_matrix(NULL);

-- View 3: Safe Active Users Directory (Never exposes PasswordHash or Pin)
CREATE OR REPLACE VIEW reporting.vw_active_users_directory AS
SELECT
    u."Id" AS user_id,
    u."FirstName" AS first_name,
    u."LastName" AS last_name,
    TRIM(COALESCE(u."FirstName", '') || ' ' || COALESCE(u."LastName", '')) AS full_name,
    u."Email" AS email,
    u."Role" AS role,
    u."Department" AS department,
    u."IsActive" AS is_active,
    u."LastLoginUtc" AS last_login_utc,
    u."CreatedAtUtc" AS created_at_utc,
    COALESCE(s.session_count, 0) AS total_sessions,
    s.last_session_utc
FROM labtrack_schema."Users" u
LEFT JOIN LATERAL (
    SELECT COUNT(*) AS session_count, MAX(p."SessionStartUtc") AS last_session_utc
    FROM labtrack_schema."PcUsageLogs" p
    WHERE p."UserId" = u."Id" AND p."IsDeleted" = FALSE
) s ON TRUE
WHERE u."IsDeleted" = FALSE;

-- View 4: Maintenance & Issue Desk Pipeline
CREATE OR REPLACE VIEW reporting.vw_maintenance_and_issues_pipeline AS
SELECT
    'ProblemReport'::TEXT AS item_type,
    pr."Id" AS item_id,
    pr."Title"::TEXT AS title,
    COALESCE(pr."Priority", 'Medium')::TEXT AS priority,
    COALESCE(pr."Status", 'Open')::TEXT AS status,
    l."Name"::TEXT AS laboratory_name,
    w."Code"::TEXT AS workstation_code,
    pr."ReportedAtUtc" AS event_utc
FROM labtrack_schema."ProblemReports" pr
LEFT JOIN labtrack_schema."Laboratories" l ON l."Id" = pr."LaboratoryId"
LEFT JOIN labtrack_schema."Workstation" w ON w."Id" = pr."WorkstationId"
WHERE pr."IsDeleted" = FALSE

UNION ALL

SELECT
    'RepairTicket'::TEXT,
    rt."Id",
    rt."Title"::TEXT,
    COALESCE(rt."Priority", 'Medium')::TEXT,
    COALESCE(rt."Status", 'Open')::TEXT,
    l."Name"::TEXT,
    a."AssetTag"::TEXT,
    rt."ReportedAtUtc"
FROM labtrack_schema."RepairTickets" rt
LEFT JOIN labtrack_schema."Assets" a ON a."Id" = rt."AssetId"
LEFT JOIN labtrack_schema."Laboratories" l ON l."Id" = a."LaboratoryId"
WHERE rt."IsDeleted" = FALSE;

-- View 5: Universal Audit Feed (Real JSONB Row-Changes + Legacy Application AuditLogs)
CREATE OR REPLACE VIEW reporting.vw_universal_audit_feed AS
SELECT
    'DB_TRIGGER'::TEXT AS source,
    rc.audit_id::TEXT AS audit_ref,
    rc.operation AS action,
    rc.table_name AS entity_name,
    COALESCE(rc.record_id ->> 'Id', '') AS entity_id,
    rc.changed_by AS actor,
    rc.changed_fields AS details_json,
    rc.changed_at AS event_utc
FROM audit.row_changes rc

UNION ALL

SELECT
    'APP_LOG'::TEXT,
    al."Id"::TEXT,
    al."Action"::TEXT,
    al."EntityName"::TEXT,
    COALESCE(al."EntityId", '')::TEXT,
    COALESCE(al."UserName", 'system')::TEXT,
    jsonb_build_object('old', al."OldValues", 'new', al."NewValues"),
    al."TimestampUtc"
FROM labtrack_schema."AuditLogs" al
WHERE al."IsDeleted" = FALSE;

-- View 6: Transactional Outbox Health Monitor
CREATE OR REPLACE VIEW reporting.vw_outbox_queue_health AS
SELECT
    status,
    COUNT(*) AS event_count,
    MIN(created_at) AS oldest_event_utc,
    MAX(created_at) AS newest_event_utc,
    COALESCE(AVG(attempts), 0)::NUMERIC(6,2) AS avg_attempts
FROM audit.outbox_events
GROUP BY status;

-- Materialized View: Precomputed Lab Utilization & Health Analytics
CREATE MATERIALIZED VIEW IF NOT EXISTS reporting.mv_lab_utilization_analytics AS
SELECT
    l."Id" AS laboratory_id,
    l."Name"::TEXT AS laboratory_name,
    COALESCE(l."Building", '')::TEXT AS building,
    COALESCE(l."RoomNumber", '')::TEXT AS room_number,
    l."Capacity" AS capacity,
    COUNT(DISTINCT w."Id") FILTER (WHERE w."IsDeleted" = FALSE) AS workstation_count,
    COUNT(DISTINCT p."Id") FILTER (WHERE p."IsDeleted" = FALSE) AS historical_sessions,
    ROUND(COALESCE(SUM(p."DurationMinutes") FILTER (WHERE p."IsDeleted" = FALSE), 0)::NUMERIC, 2) AS total_usage_minutes,
    COUNT(DISTINCT pr."Id") FILTER (WHERE pr."IsDeleted" = FALSE) AS total_problem_reports,
    COUNT(DISTINCT pr."Id") FILTER (
        WHERE pr."IsDeleted" = FALSE
          AND LOWER(COALESCE(pr."Status", 'open')) NOT IN ('resolved', 'closed', 'completed')
    ) AS open_problem_reports,
    clock_timestamp() AS refreshed_at_utc
FROM labtrack_schema."Laboratories" l
LEFT JOIN labtrack_schema."Workstation" w ON w."LaboratoryId" = l."Id"
LEFT JOIN labtrack_schema."PcUsageLogs" p ON p."WorkstationId" = w."Id"
LEFT JOIN labtrack_schema."ProblemReports" pr ON pr."LaboratoryId" = l."Id"
WHERE l."IsDeleted" = FALSE
GROUP BY l."Id", l."Name", l."Building", l."RoomNumber", l."Capacity";

CREATE UNIQUE INDEX IF NOT EXISTS ux_mv_lab_utilization_lab_id
    ON reporting.mv_lab_utilization_analytics (laboratory_id);

-- Refresh helper (supports CONCURRENTLY refresh with zero read blocking)
CREATE OR REPLACE FUNCTION reporting.fn_refresh_analytics_matviews()
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY reporting.mv_lab_utilization_analytics;
    RETURN clock_timestamp();
END;
$$;