-- 003_enterprise_procedures.sql
-- Multi-Step Atomic Stored Procedures with SELECT FOR UPDATE, ERRCODE validation & Outbox events

-- Procedure 1: Atomic Soft-Delete User (Locks user, terminates active sessions, enqueues outbox)
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_soft_delete_user(
    IN p_user_id UUID,
    IN p_actor   TEXT DEFAULT 'system',
    IN p_reason  TEXT DEFAULT 'Soft deleted via LabTrack Admin'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_email      TEXT;
    v_role       TEXT;
    v_closed_cnt INTEGER := 0;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    SELECT "Email", "Role"
    INTO v_email, v_role
    FROM labtrack_schema."Users"
    WHERE "Id" = p_user_id AND "IsDeleted" = FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active user % does not exist or is already deleted.', p_user_id
            USING ERRCODE = 'P0002';
    END IF;

    -- Close any open PC usage logs for this user and release workstations
    WITH closed_logs AS (
        UPDATE labtrack_schema."PcUsageLogs"
        SET "SessionEndUtc"   = clock_timestamp(),
            "DurationMinutes" = EXTRACT(EPOCH FROM (clock_timestamp() - "SessionStartUtc")) / 60.0,
            "Status"          = 'Terminated'
        WHERE "UserId" = p_user_id
          AND "IsDeleted" = FALSE
          AND "SessionEndUtc" IS NULL
        RETURNING "WorkstationId"
    )
    UPDATE labtrack_schema."Workstation" w
    SET "Status"       = 'Available',
        "UpdatedAtUtc" = clock_timestamp()
    FROM closed_logs cl
    WHERE w."Id" = cl."WorkstationId" AND w."IsDeleted" = FALSE;

    GET DIAGNOSTICS v_closed_cnt = ROW_COUNT;

    -- Soft delete user record
    UPDATE labtrack_schema."Users"
    SET "IsDeleted"         = TRUE,
        "IsActive"          = FALSE,
        "DeletedAt"         = clock_timestamp(),
        "LastModifiedAtUtc" = clock_timestamp(),
        "LastModifiedBy"    = COALESCE(NULLIF(p_actor, ''), current_user)
    WHERE "Id" = p_user_id;

    -- Record Transactional Outbox event inside same transaction
    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'USER_SOFT_DELETED',
        'User',
        p_user_id::TEXT,
        jsonb_build_object(
            'userId', p_user_id,
            'email', v_email,
            'role', v_role,
            'reason', p_reason,
            'releasedWorkstations', v_closed_cnt,
            'actor', COALESCE(NULLIF(p_actor, ''), current_user)
        )
    );
END;
$$;

-- Procedure 2: Atomic Soft-Delete Laboratory (Prevents deleting lab with active live sessions)
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_soft_delete_laboratory(
    IN p_laboratory_id UUID,
    IN p_actor         TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_lab_name       TEXT;
    v_active_sess    BIGINT;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    SELECT "Name"
    INTO v_lab_name
    FROM labtrack_schema."Laboratories"
    WHERE "Id" = p_laboratory_id AND "IsDeleted" = FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active laboratory % not found.', p_laboratory_id
            USING ERRCODE = 'P0002';
    END IF;

    SELECT COUNT(*) INTO v_active_sess
    FROM labtrack_schema."PcUsageLogs" p
    JOIN labtrack_schema."Workstation" w ON w."Id" = p."WorkstationId"
    WHERE w."LaboratoryId" = p_laboratory_id
      AND w."IsDeleted" = FALSE
      AND p."IsDeleted" = FALSE
      AND p."SessionEndUtc" IS NULL;

    IF v_active_sess > 0 THEN
        RAISE EXCEPTION 'Cannot soft-delete laboratory % while % active student session(s) are running.', v_lab_name, v_active_sess
            USING ERRCODE = 'P0001';
    END IF;

    UPDATE labtrack_schema."Laboratories"
    SET "IsDeleted"         = TRUE,
        "IsActive"          = FALSE,
        "DeletedAt"         = clock_timestamp(),
        "LastModifiedAtUtc" = clock_timestamp(),
        "LastModifiedBy"    = COALESCE(NULLIF(p_actor, ''), current_user)
    WHERE "Id" = p_laboratory_id;

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'LABORATORY_SOFT_DELETED',
        'Laboratory',
        p_laboratory_id::TEXT,
        jsonb_build_object('laboratoryId', p_laboratory_id, 'name', v_lab_name, 'actor', p_actor)
    );
END;
$$;

-- Procedure 3: Atomic Workstation Session Check-In (Row Locking + Duplicate Guard + Partitioned Stream)
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_start_workstation_session(
    IN  p_workstation_id UUID,
    IN  p_user_id        UUID,
    IN    p_actor          TEXT,
    INOUT p_session_id     UUID DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_ws_status TEXT;
    v_ws_code   TEXT;
    v_user_ok   BOOLEAN;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    SELECT "Status", "Code"
    INTO v_ws_status, v_ws_code
    FROM labtrack_schema."Workstation"
    WHERE "Id" = p_workstation_id AND "IsDeleted" = FALSE AND "IsActive" = TRUE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Workstation % is unavailable or deleted.', p_workstation_id
            USING ERRCODE = 'P0002';
    END IF;

    IF LOWER(COALESCE(v_ws_status, '')) IN ('maintenance', 'under_maintenance', 'offline', 'faulty') THEN
        RAISE EXCEPTION 'Workstation % is currently % and cannot accept check-in.', v_ws_code, v_ws_status
            USING ERRCODE = 'P0001';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM labtrack_schema."Users"
        WHERE "Id" = p_user_id AND "IsDeleted" = FALSE AND "IsActive" = TRUE
    ) INTO v_user_ok;

    IF NOT v_user_ok THEN
        RAISE EXCEPTION 'User % is inactive or deleted.', p_user_id
            USING ERRCODE = 'P0002';
    END IF;

    -- Prevent duplicate concurrent session on same workstation
    IF EXISTS (
        SELECT 1 FROM labtrack_schema."PcUsageLogs"
        WHERE "WorkstationId" = p_workstation_id
          AND "IsDeleted" = FALSE
          AND "SessionEndUtc" IS NULL
    ) THEN
        RAISE EXCEPTION 'Workstation % already has an active session.', v_ws_code
            USING ERRCODE = '23505';
    END IF;

    p_session_id := gen_random_uuid();

    INSERT INTO labtrack_schema."PcUsageLogs" (
        "Id", "WorkstationId", "UserId", "SessionStartUtc", "DurationMinutes", "Status", "IsDeleted"
    ) VALUES (
        p_session_id, p_workstation_id, p_user_id, clock_timestamp(), 0, 'Active', FALSE
    );

    UPDATE labtrack_schema."Workstation"
    SET "Status"        = 'InUse',
        "LastSeenAtUtc" = clock_timestamp(),
        "UpdatedAtUtc"  = clock_timestamp()
    WHERE "Id" = p_workstation_id;

    INSERT INTO audit.lab_activity_stream (event_type, entity_type, entity_id, actor, payload)
    VALUES (
        'WORKSTATION_SESSION_STARTED',
        'PcUsageLog',
        p_session_id::TEXT,
        COALESCE(NULLIF(p_actor, ''), current_user),
        jsonb_build_object('workstationId', p_workstation_id, 'workstationCode', v_ws_code, 'userId', p_user_id)
    );

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'SESSION_STARTED',
        'PcUsageLog',
        p_session_id::TEXT,
        jsonb_build_object('sessionId', p_session_id, 'workstationId', p_workstation_id, 'userId', p_user_id)
    );
END;
$$;

-- Procedure 4: Atomic End Workstation Session (Exact duration + Workstation release)
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_end_workstation_session(
    IN p_session_id UUID,
    IN p_actor      TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_ws_id    UUID;
    v_start    TIMESTAMPTZ;
    v_duration DOUBLE PRECISION;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    SELECT "WorkstationId", "SessionStartUtc"
    INTO v_ws_id, v_start
    FROM labtrack_schema."PcUsageLogs"
    WHERE "Id" = p_session_id AND "IsDeleted" = FALSE AND "SessionEndUtc" IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Active session % does not exist or is already ended.', p_session_id
            USING ERRCODE = 'P0002';
    END IF;

    v_duration := GREATEST(0, EXTRACT(EPOCH FROM (clock_timestamp() - v_start)) / 60.0);

    UPDATE labtrack_schema."PcUsageLogs"
    SET "SessionEndUtc"   = clock_timestamp(),
        "DurationMinutes" = v_duration,
        "Status"          = 'Completed'
    WHERE "Id" = p_session_id;

    UPDATE labtrack_schema."Workstation"
    SET "Status"        = 'Available',
        "LastSeenAtUtc" = clock_timestamp(),
        "UpdatedAtUtc"  = clock_timestamp()
    WHERE "Id" = v_ws_id AND "IsDeleted" = FALSE;

    INSERT INTO audit.lab_activity_stream (event_type, entity_type, entity_id, actor, payload)
    VALUES (
        'WORKSTATION_SESSION_ENDED',
        'PcUsageLog',
        p_session_id::TEXT,
        COALESCE(NULLIF(p_actor, ''), current_user),
        jsonb_build_object('workstationId', v_ws_id, 'durationMinutes', ROUND(v_duration::NUMERIC, 2))
    );
END;
$$;

-- Procedure 5: Controlled Reservation Approval / Rejection / Cancellation
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_update_reservation_status(
    IN p_reservation_id UUID,
    IN p_new_status     TEXT,
    IN p_reason         TEXT DEFAULT NULL,
    IN p_actor          TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_old_status TEXT;
    v_user_id    UUID;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    IF p_new_status NOT IN ('Pending', 'Approved', 'Rejected', 'Cancelled', 'Completed') THEN
        RAISE EXCEPTION 'Invalid reservation status: %', p_new_status
            USING ERRCODE = '22023';
    END IF;

    SELECT "Status", "UserId"
    INTO v_old_status, v_user_id
    FROM labtrack_schema."Reservations"
    WHERE "Id" = p_reservation_id AND "IsDeleted" = FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Reservation % not found.', p_reservation_id
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE labtrack_schema."Reservations"
    SET "Status"             = p_new_status,
        "CancellationReason" = COALESCE(p_reason, "CancellationReason"),
        "LastModifiedAtUtc"  = clock_timestamp(),
        "LastModifiedBy"     = COALESCE(NULLIF(p_actor, ''), current_user)
    WHERE "Id" = p_reservation_id;

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'RESERVATION_STATUS_CHANGED',
        'Reservation',
        p_reservation_id::TEXT,
        jsonb_build_object(
            'reservationId', p_reservation_id,
            'userId', v_user_id,
            'oldStatus', v_old_status,
            'newStatus', p_new_status,
            'reason', p_reason
        )
    );
END;
$$;

-- Procedure 6: Atomic Problem Report Resolution + Workstation Recovery
CREATE OR REPLACE PROCEDURE labtrack_schema.sp_resolve_problem_report_atomic(
    IN p_report_id        UUID,
    IN p_resolution_notes TEXT,
    IN p_actor            TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_ws_id       UUID;
    v_other_open  BIGINT;
BEGIN
    PERFORM set_config('app.actor', COALESCE(NULLIF(p_actor, ''), current_user), true);

    SELECT "WorkstationId"
    INTO v_ws_id
    FROM labtrack_schema."ProblemReports"
    WHERE "Id" = p_report_id AND "IsDeleted" = FALSE
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Problem report % not found.', p_report_id
            USING ERRCODE = 'P0002';
    END IF;

    UPDATE labtrack_schema."ProblemReports"
    SET "Status"            = 'Resolved',
        "ResolvedAtUtc"     = clock_timestamp(),
        "ResolutionNotes"   = COALESCE(NULLIF(p_resolution_notes, ''), 'Resolved by LabTrack Technician'),
        "LastModifiedAtUtc" = clock_timestamp(),
        "LastModifiedBy"    = COALESCE(NULLIF(p_actor, ''), current_user)
    WHERE "Id" = p_report_id;

    IF v_ws_id IS NOT NULL THEN
        SELECT COUNT(*) INTO v_other_open
        FROM labtrack_schema."ProblemReports"
        WHERE "WorkstationId" = v_ws_id
          AND "Id" <> p_report_id
          AND "IsDeleted" = FALSE
          AND LOWER(COALESCE("Status", 'open')) NOT IN ('resolved', 'closed', 'completed');

        IF v_other_open = 0 THEN
            UPDATE labtrack_schema."Workstation"
            SET "Status"       = 'Available',
                "UpdatedAtUtc" = clock_timestamp()
            WHERE "Id" = v_ws_id AND "IsDeleted" = FALSE
              AND LOWER(COALESCE("Status", '')) IN ('maintenance', 'under_maintenance', 'faulty');
        END IF;
    END IF;

    INSERT INTO audit.outbox_events (event_type, aggregate_type, aggregate_id, payload)
    VALUES (
        'PROBLEM_REPORT_RESOLVED',
        'ProblemReport',
        p_report_id::TEXT,
        jsonb_build_object('reportId', p_report_id, 'workstationId', v_ws_id, 'actor', p_actor)
    );
END;
$$;