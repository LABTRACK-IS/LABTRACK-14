-- 002_enterprise_functions.sql
-- Advanced PL/pgSQL & SQL Functions powering real-time dashboards, validation & queue workers

-- Helper: Trusted session actor context resolver
CREATE OR REPLACE FUNCTION security.fn_current_actor()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
    SELECT COALESCE(
        NULLIF(current_setting('app.actor', true), ''),
        NULLIF(current_setting('app.user_id', true), ''),
        current_user
    );
$$;

-- Function 1: 100% REAL Live Command Telemetry (Replaces fake Math.random() in Admin & Instructor Overviews)
CREATE OR REPLACE FUNCTION labtrack_schema.fn_get_live_command_telemetry()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_total_ws          BIGINT;
    v_available_ws      BIGINT;
    v_inuse_ws          BIGINT;
    v_maint_ws          BIGINT;
    v_offline_ws        BIGINT;
    v_active_sessions   BIGINT;
    v_open_reports      BIGINT;
    v_critical_reports  BIGINT;
    v_pending_res       BIGINT;
    v_active_labs       BIGINT;
    v_active_users      BIGINT;
    v_audit_24h         BIGINT;
    v_pending_outbox    BIGINT;
    v_db_connections    BIGINT;
    v_occupancy_pct     NUMERIC(5,2);
    v_health_pct        NUMERIC(5,2);
BEGIN
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE LOWER(COALESCE("Status", 'available')) IN ('available', 'online', 'ready', 'operational')),
        COUNT(*) FILTER (WHERE LOWER(COALESCE("Status", '')) IN ('inuse', 'in_use', 'occupied', 'active')),
        COUNT(*) FILTER (WHERE LOWER(COALESCE("Status", '')) IN ('maintenance', 'under_maintenance', 'repair')),
        COUNT(*) FILTER (WHERE LOWER(COALESCE("Status", '')) IN ('offline', 'faulty', 'down'))
    INTO v_total_ws, v_available_ws, v_inuse_ws, v_maint_ws, v_offline_ws
    FROM labtrack_schema."Workstation"
    WHERE "IsDeleted" = FALSE;

    SELECT COUNT(*) INTO v_active_sessions
    FROM labtrack_schema."PcUsageLogs"
    WHERE "IsDeleted" = FALSE AND "SessionEndUtc" IS NULL;

    SELECT
        COUNT(*) FILTER (WHERE LOWER(COALESCE("Status", 'open')) NOT IN ('resolved', 'closed', 'completed')),
        COUNT(*) FILTER (WHERE LOWER(COALESCE("Status", 'open')) NOT IN ('resolved', 'closed', 'completed')
                           AND LOWER(COALESCE("Priority", '')) IN ('critical', 'high'))
    INTO v_open_reports, v_critical_reports
    FROM labtrack_schema."ProblemReports"
    WHERE "IsDeleted" = FALSE;

    SELECT COUNT(*) INTO v_pending_res
    FROM labtrack_schema."Reservations"
    WHERE "IsDeleted" = FALSE AND LOWER(COALESCE("Status", '')) IN ('pending', 'requested');

    SELECT COUNT(*) INTO v_active_labs
    FROM labtrack_schema."Laboratories"
    WHERE "IsDeleted" = FALSE AND "IsActive" = TRUE;

    SELECT COUNT(*) INTO v_active_users
    FROM labtrack_schema."Users"
    WHERE "IsDeleted" = FALSE AND "IsActive" = TRUE;

    SELECT COUNT(*) INTO v_audit_24h
    FROM audit.row_changes
    WHERE changed_at >= clock_timestamp() - INTERVAL '24 hours';

    SELECT COUNT(*) INTO v_pending_outbox
    FROM audit.outbox_events
    WHERE status = 'PENDING';

    SELECT COUNT(*) INTO v_db_connections
    FROM pg_stat_activity
    WHERE datname = current_database();

    v_occupancy_pct := CASE
        WHEN v_total_ws = 0 THEN 0
        ELSE ROUND((GREATEST(v_inuse_ws, v_active_sessions)::NUMERIC / v_total_ws::NUMERIC) * 100, 2)
    END;

    v_health_pct := CASE
        WHEN v_total_ws = 0 THEN 100
        ELSE ROUND(((v_total_ws - v_maint_ws - v_offline_ws)::NUMERIC / v_total_ws::NUMERIC) * 100, 2)
    END;

    RETURN jsonb_build_object(
        'capturedAtUtc',      clock_timestamp(),
        'totalWorkstations',  v_total_ws,
        'availableWorkstations', v_available_ws,
        'inUseWorkstations',  v_inuse_ws,
        'maintenanceWorkstations', v_maint_ws,
        'offlineWorkstations', v_offline_ws,
        'activeSessions',     v_active_sessions,
        'occupancyRatePct',   LEAST(v_occupancy_pct, 100),
        'fleetHealthPct',     GREATEST(v_health_pct, 0),
        'openProblemReports', v_open_reports,
        'criticalReports',    v_critical_reports,
        'pendingReservations', v_pending_res,
        'activeLaboratories', v_active_labs,
        'activeUsers',        v_active_users,
        'auditEvents24h',     v_audit_24h,
        'pendingOutboxEvents', v_pending_outbox,
        'dbActiveConnections', v_db_connections
    );
END;
$$;

-- Function 2: Laboratory Occupancy & Utilization Ranking (CTE + Window Functions)
CREATE OR REPLACE FUNCTION labtrack_schema.fn_get_laboratory_occupancy_ranking()
RETURNS TABLE (
    laboratory_id       UUID,
    laboratory_name     TEXT,
    building            TEXT,
    room_number         TEXT,
    capacity            INTEGER,
    total_workstations  BIGINT,
    active_sessions     BIGINT,
    open_issues         BIGINT,
    utilization_pct     NUMERIC(5,2),
    utilization_rank    BIGINT
)
LANGUAGE SQL
STABLE
AS $$
    WITH lab_ws AS (
        SELECT
            w."LaboratoryId" AS lab_id,
            COUNT(*) AS ws_count
        FROM labtrack_schema."Workstation" w
        WHERE w."IsDeleted" = FALSE
        GROUP BY w."LaboratoryId"
    ),
    lab_sessions AS (
        SELECT
            w."LaboratoryId" AS lab_id,
            COUNT(p."Id") AS active_cnt
        FROM labtrack_schema."PcUsageLogs" p
        JOIN labtrack_schema."Workstation" w ON w."Id" = p."WorkstationId"
        WHERE p."IsDeleted" = FALSE
          AND p."SessionEndUtc" IS NULL
          AND w."IsDeleted" = FALSE
        GROUP BY w."LaboratoryId"
    ),
    lab_issues AS (
        SELECT
            pr."LaboratoryId" AS lab_id,
            COUNT(*) AS issue_cnt
        FROM labtrack_schema."ProblemReports" pr
        WHERE pr."IsDeleted" = FALSE
          AND LOWER(COALESCE(pr."Status", 'open')) NOT IN ('resolved', 'closed', 'completed')
        GROUP BY pr."LaboratoryId"
    ),
    scored AS (
        SELECT
            l."Id" AS laboratory_id,
            l."Name"::TEXT AS laboratory_name,
            COALESCE(l."Building", '')::TEXT AS building,
            COALESCE(l."RoomNumber", '')::TEXT AS room_number,
            l."Capacity" AS capacity,
            COALESCE(lw.ws_count, 0) AS total_workstations,
            COALESCE(ls.active_cnt, 0) AS active_sessions,
            COALESCE(li.issue_cnt, 0) AS open_issues,
            CASE
                WHEN COALESCE(lw.ws_count, 0) = 0 THEN 0::NUMERIC(5,2)
                ELSE ROUND((COALESCE(ls.active_cnt, 0)::NUMERIC / lw.ws_count::NUMERIC) * 100, 2)
            END AS utilization_pct
        FROM labtrack_schema."Laboratories" l
        LEFT JOIN lab_ws lw ON lw.lab_id = l."Id"
        LEFT JOIN lab_sessions ls ON ls.lab_id = l."Id"
        LEFT JOIN lab_issues li ON li.lab_id = l."Id"
        WHERE l."IsDeleted" = FALSE
    )
    SELECT
        s.laboratory_id,
        s.laboratory_name,
        s.building,
        s.room_number,
        s.capacity,
        s.total_workstations,
        s.active_sessions,
        s.open_issues,
        s.utilization_pct,
        DENSE_RANK() OVER (ORDER BY s.utilization_pct DESC, s.total_workstations DESC, s.laboratory_name ASC) AS utilization_rank
    FROM scored s
    ORDER BY utilization_rank, s.laboratory_name;
$$;

-- Function 3: Workstation Live Health Matrix (LATERAL Joins + Deterministic Health Score)
CREATE OR REPLACE FUNCTION labtrack_schema.fn_get_workstation_health_matrix(
    p_laboratory_id UUID DEFAULT NULL
)
RETURNS TABLE (
    workstation_id      UUID,
    workstation_code    TEXT,
    workstation_name    TEXT,
    laboratory_id       UUID,
    laboratory_name     TEXT,
    status              TEXT,
    active_user_email   TEXT,
    last_session_start  TIMESTAMPTZ,
    open_report_count   BIGINT,
    latest_issue_title  TEXT,
    health_score        INTEGER
)
LANGUAGE SQL
STABLE
AS $$
    SELECT
        w."Id" AS workstation_id,
        COALESCE(w."Code", '')::TEXT AS workstation_code,
        COALESCE(w."Name", '')::TEXT AS workstation_name,
        w."LaboratoryId" AS laboratory_id,
        COALESCE(l."Name", 'Unassigned')::TEXT AS laboratory_name,
        COALESCE(w."Status", 'Available')::TEXT AS status,
        latest_sess.user_email::TEXT AS active_user_email,
        latest_sess.session_start AS last_session_start,
        COALESCE(issue_agg.open_cnt, 0) AS open_report_count,
        issue_agg.latest_title::TEXT AS latest_issue_title,
        GREATEST(
            0,
            LEAST(
                100,
                100
                - (CASE WHEN LOWER(COALESCE(w."Status", '')) IN ('offline', 'faulty', 'down') THEN 55
                        WHEN LOWER(COALESCE(w."Status", '')) IN ('maintenance', 'under_maintenance', 'repair') THEN 35
                        ELSE 0 END)
                - (LEAST(COALESCE(issue_agg.open_cnt, 0), 4)::INTEGER * 12)
            )
        ) AS health_score
    FROM labtrack_schema."Workstation" w
    LEFT JOIN labtrack_schema."Laboratories" l
        ON l."Id" = w."LaboratoryId" AND l."IsDeleted" = FALSE
    LEFT JOIN LATERAL (
        SELECT
            u."Email" AS user_email,
            p."SessionStartUtc" AS session_start
        FROM labtrack_schema."PcUsageLogs" p
        LEFT JOIN labtrack_schema."Users" u ON u."Id" = p."UserId"
        WHERE p."WorkstationId" = w."Id"
          AND p."IsDeleted" = FALSE
        ORDER BY p."SessionStartUtc" DESC
        LIMIT 1
    ) latest_sess ON TRUE
    LEFT JOIN LATERAL (
        SELECT
            COUNT(*) AS open_cnt,
            (ARRAY_AGG(pr."Title" ORDER BY pr."ReportedAtUtc" DESC))[1] AS latest_title
        FROM labtrack_schema."ProblemReports" pr
        WHERE pr."WorkstationId" = w."Id"
          AND pr."IsDeleted" = FALSE
          AND LOWER(COALESCE(pr."Status", 'open')) NOT IN ('resolved', 'closed', 'completed')
    ) issue_agg ON TRUE
    WHERE w."IsDeleted" = FALSE
      AND (p_laboratory_id IS NULL OR w."LaboratoryId" = p_laboratory_id)
    ORDER BY l."Name", w."Code";
$$;

-- Function 4: Reservation Slot Availability & Conflict Checker
CREATE OR REPLACE FUNCTION labtrack_schema.fn_check_reservation_availability(
    p_laboratory_id  UUID,
    p_workstation_id UUID,
    p_start_utc      TIMESTAMPTZ,
    p_end_utc        TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
    SELECT (p_end_utc > p_start_utc) AND NOT EXISTS (
        SELECT 1
        FROM labtrack_schema."Reservations" r
        WHERE r."IsDeleted" = FALSE
          AND r."LaboratoryId" = p_laboratory_id
          AND (p_workstation_id IS NULL OR r."WorkstationId" IS NULL OR r."WorkstationId" = p_workstation_id)
          AND LOWER(COALESCE(r."Status", '')) NOT IN ('cancelled', 'rejected', 'completed')
          AND r."StartTimeUtc" < p_end_utc
          AND r."EndTimeUtc" > p_start_utc
    );
$$;

-- Function 5: User Activity & Lab Usage Summary
CREATE OR REPLACE FUNCTION labtrack_schema.fn_get_user_activity_summary(
    p_user_id UUID DEFAULT NULL
)
RETURNS TABLE (
    user_id            UUID,
    full_name          TEXT,
    email              TEXT,
    role               TEXT,
    is_active          BOOLEAN,
    total_sessions     BIGINT,
    total_minutes      NUMERIC(12,2),
    reports_submitted  BIGINT,
    reservations_count BIGINT
)
LANGUAGE SQL
STABLE
AS $$
    SELECT
        u."Id" AS user_id,
        TRIM(COALESCE(u."FirstName", '') || ' ' || COALESCE(u."LastName", '')) AS full_name,
        u."Email"::TEXT AS email,
        u."Role"::TEXT AS role,
        u."IsActive" AS is_active,
        COALESCE(sess.cnt, 0) AS total_sessions,
        ROUND(COALESCE(sess.mins, 0)::NUMERIC, 2) AS total_minutes,
        COALESCE(rep.cnt, 0) AS reports_submitted,
        COALESCE(res.cnt, 0) AS reservations_count
    FROM labtrack_schema."Users" u
    LEFT JOIN LATERAL (
        SELECT COUNT(*) AS cnt, COALESCE(SUM(p."DurationMinutes"), 0) AS mins
        FROM labtrack_schema."PcUsageLogs" p
        WHERE p."UserId" = u."Id" AND p."IsDeleted" = FALSE
    ) sess ON TRUE
    LEFT JOIN LATERAL (
        SELECT COUNT(*) AS cnt
        FROM labtrack_schema."ProblemReports" pr
        WHERE pr."ReportedByUserId" = u."Id" AND pr."IsDeleted" = FALSE
    ) rep ON TRUE
    LEFT JOIN LATERAL (
        SELECT COUNT(*) AS cnt
        FROM labtrack_schema."Reservations" r
        WHERE r."UserId" = u."Id" AND r."IsDeleted" = FALSE
    ) res ON TRUE
    WHERE u."IsDeleted" = FALSE
      AND (p_user_id IS NULL OR u."Id" = p_user_id)
    ORDER BY total_sessions DESC, full_name ASC;
$$;

-- Function 6: Financial & Maintenance Cost Rollup (Strict NUMERIC precision)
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
        'FinancialRecords'::TEXT,
        COUNT(*),
        COALESCE(SUM(COALESCE("Amount", 0)), 0)::NUMERIC(14,2),
        COALESCE(AVG(COALESCE("Amount", 0)), 0)::NUMERIC(14,2)
    FROM labtrack_schema."FinancialRecords"
    WHERE "IsDeleted" = FALSE
      AND (p_from_utc IS NULL OR "RecordedAtUtc" >= p_from_utc)
      AND (p_to_utc   IS NULL OR "RecordedAtUtc" <= p_to_utc);
$$;

-- Function 7: Transactional Outbox Worker Claim (FOR UPDATE SKIP LOCKED)
CREATE OR REPLACE FUNCTION audit.fn_claim_outbox_events(
    p_batch_size INTEGER DEFAULT 20
)
RETURNS SETOF audit.outbox_events
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    WITH picked AS (
        SELECT o.event_id
        FROM audit.outbox_events o
        WHERE o.status = 'PENDING'
          AND o.next_attempt_at <= clock_timestamp()
        ORDER BY o.event_id
        FOR UPDATE SKIP LOCKED
        LIMIT GREATEST(1, LEAST(p_batch_size, 100))
    )
    UPDATE audit.outbox_events o
    SET status   = 'PROCESSING',
        attempts = o.attempts + 1
    FROM picked p
    WHERE o.event_id = p.event_id
    RETURNING o.*;
END;
$$;