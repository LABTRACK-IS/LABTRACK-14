-- =============================================================================
-- Migration 011: Institutional ID Auth, Official Roster & Admin Authority Guard
-- Safe & Additive (zero breaking changes to existing tables or API endpoints)
-- =============================================================================

-- 1. Add InstitutionalId (Employee/Admin/Student ID) to labtrack_schema."Users"
ALTER TABLE labtrack_schema."Users"
    ADD COLUMN IF NOT EXISTS "InstitutionalId" VARCHAR(50);

CREATE UNIQUE INDEX IF NOT EXISTS ux_users_institutional_id_active
    ON labtrack_schema."Users" (UPPER("InstitutionalId"))
    WHERE "InstitutionalId" IS NOT NULL AND NOT "IsDeleted";

-- 2. Backfill InstitutionalId cleanly for existing users that do not have one yet
DO $$
DECLARE
    rec RECORD;
    v_prefix TEXT;
    v_seq INT;
    v_candidate TEXT;
BEGIN
    FOR rec IN
        SELECT "Id", UPPER(COALESCE("Role", '')) AS urole
        FROM labtrack_schema."Users"
        WHERE "InstitutionalId" IS NULL
        ORDER BY "CreatedAtUtc", "Id"
    LOOP
        IF rec.urole IN ('ADMIN', 'ADMINISTRATOR', 'ADMIN_TECHNICIAN', 'TECHNICIAN') THEN
            v_prefix := 'ADM-2026-';
        ELSIF rec.urole = 'INSTRUCTOR' THEN
            v_prefix := 'FAC-2026-';
        ELSE
            v_prefix := 'STU-2026-';
        END IF;

        v_seq := 1;
        LOOP
            v_candidate := v_prefix || LPAD(v_seq::TEXT, 3, '0');
            EXIT WHEN NOT EXISTS (
                SELECT 1 FROM labtrack_schema."Users"
                WHERE UPPER("InstitutionalId") = UPPER(v_candidate)
            );
            v_seq := v_seq + 1;
        END LOOP;

        UPDATE labtrack_schema."Users"
        SET "InstitutionalId" = v_candidate
        WHERE "Id" = rec."Id";
    END LOOP;
END $$;

-- 3. Official Institutional Roster Table (SSAMM / University Portal Mirror)
--    Strictly limited to INSTRUCTOR and STUDENT (ADMIN cannot exist in public roster)
CREATE TABLE IF NOT EXISTS security.institutional_roster (
    institutional_id   VARCHAR(50) PRIMARY KEY,
    first_name         VARCHAR(100) NOT NULL,
    last_name          VARCHAR(100) NOT NULL,
    email              VARCHAR(256) NOT NULL,
    user_category      VARCHAR(20)  NOT NULL CHECK (user_category IN ('INSTRUCTOR', 'STUDENT')),
    department         VARCHAR(150) NOT NULL DEFAULT 'College of Computing Studies',
    campus_id          UUID NULL REFERENCES labtrack_schema."Campuses"("Id") ON DELETE SET NULL,
    is_active          BOOLEAN NOT NULL DEFAULT TRUE,
    is_claimed         BOOLEAN NOT NULL DEFAULT FALSE,
    claimed_user_id    UUID NULL REFERENCES labtrack_schema."Users"("Id") ON DELETE SET NULL,
    created_at_utc     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at_utc     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_institutional_roster_category_active
    ON security.institutional_roster (user_category, is_active);

-- 4. Sync existing Instructors & Students into roster + seed test unclaimed IDs
INSERT INTO security.institutional_roster (
    institutional_id, first_name, last_name, email, user_category, department, campus_id, is_active, is_claimed, claimed_user_id
)
SELECT
    UPPER(u."InstitutionalId"),
    COALESCE(NULLIF(u."FirstName", ''), 'LabTrack'),
    COALESCE(NULLIF(u."LastName", ''), 'User'),
    u."Email",
    CASE WHEN UPPER(u."Role") = 'INSTRUCTOR' THEN 'INSTRUCTOR' ELSE 'STUDENT' END,
    COALESCE(NULLIF(u."Department", ''), 'BS Information Systems'),
    u."CampusId",
    u."IsActive",
    TRUE,
    u."Id"
FROM labtrack_schema."Users" u
WHERE UPPER(u."Role") IN ('INSTRUCTOR', 'STUDENT')
  AND u."InstitutionalId" IS NOT NULL
  AND NOT u."IsDeleted"
ON CONFLICT (institutional_id) DO NOTHING;

INSERT INTO security.institutional_roster (
    institutional_id, first_name, last_name, email, user_category, department, is_active, is_claimed
) VALUES
    ('FAC-2026-101', 'Mark',   'Mascardo',  'mark.mascardo@jrmsu.edu.ph',   'INSTRUCTOR', 'BS Information Systems', TRUE, FALSE),
    ('FAC-2026-102', 'Cora',   'Villanueva','cora.villanueva@jrmsu.edu.ph', 'INSTRUCTOR', 'BS Information Systems', TRUE, FALSE),
    ('FAC-2026-103', 'Elena',  'Reyes',     'elena.reyes@jrmsu.edu.ph',     'INSTRUCTOR', 'BS Computer Science',    TRUE, FALSE),
    ('2023-01001',   'John',   'Morales',   '2023-01001@jrmsu.edu.ph',      'STUDENT',    'BS Information Systems', TRUE, FALSE),
    ('2023-01002',   'Maria',  'Santos',    '2023-01002@jrmsu.edu.ph',      'STUDENT',    'BS Information Systems', TRUE, FALSE),
    ('2023-01003',   'Carlo',  'Mendoza',   '2023-01003@jrmsu.edu.ph',      'STUDENT',    'BS Computer Science',    TRUE, FALSE)
ON CONFLICT (institutional_id) DO NOTHING;

-- 5. Function: Verify Institutional ID against Official Roster (SSAMM-style lookup)
CREATE OR REPLACE FUNCTION security.fn_verify_institutional_id(
    p_institutional_id TEXT,
    p_expected_category TEXT DEFAULT NULL
)
RETURNS TABLE (
    is_valid         BOOLEAN,
    status_code      TEXT,
    message          TEXT,
    institutional_id TEXT,
    first_name       TEXT,
    last_name        TEXT,
    full_name        TEXT,
    email            TEXT,
    user_category    TEXT,
    department       TEXT,
    campus_id        UUID,
    is_claimed       BOOLEAN
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_row security.institutional_roster%ROWTYPE;
    v_clean_id TEXT := UPPER(TRIM(COALESCE(p_institutional_id, '')));
BEGIN
    IF v_clean_id = '' THEN
        RETURN QUERY SELECT FALSE, 'INVALID_INPUT', 'Institutional ID Number is required.',
            NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, FALSE;
        RETURN;
    END IF;

    SELECT * INTO v_row
    FROM security.institutional_roster r
    WHERE UPPER(r.institutional_id) = v_clean_id;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'NOT_FOUND', 'ID Number was not found in the official university roster.',
            v_clean_id, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::UUID, FALSE;
        RETURN;
    END IF;

    IF NOT v_row.is_active THEN
        RETURN QUERY SELECT FALSE, 'INACTIVE', 'This university ID is currently inactive. Contact the administrator.',
            v_row.institutional_id::TEXT, v_row.first_name::TEXT, v_row.last_name::TEXT,
            (v_row.first_name || ' ' || v_row.last_name)::TEXT, v_row.email::TEXT,
            v_row.user_category::TEXT, v_row.department::TEXT, v_row.campus_id, v_row.is_claimed;
        RETURN;
    END IF;

    IF p_expected_category IS NOT NULL AND UPPER(TRIM(p_expected_category)) <> UPPER(v_row.user_category) THEN
        RETURN QUERY SELECT FALSE, 'CATEGORY_MISMATCH',
            format('ID %s is registered as %s, not %s.', v_row.institutional_id, v_row.user_category, UPPER(p_expected_category)),
            v_row.institutional_id::TEXT, v_row.first_name::TEXT, v_row.last_name::TEXT,
            (v_row.first_name || ' ' || v_row.last_name)::TEXT, v_row.email::TEXT,
            v_row.user_category::TEXT, v_row.department::TEXT, v_row.campus_id, v_row.is_claimed;
        RETURN;
    END IF;

    RETURN QUERY SELECT TRUE,
        CASE WHEN v_row.is_claimed THEN 'ALREADY_CLAIMED' ELSE 'VERIFIED' END,
        CASE WHEN v_row.is_claimed THEN 'This institutional ID has already activated an account.' ELSE 'Official university ID verified.' END,
        v_row.institutional_id::TEXT, v_row.first_name::TEXT, v_row.last_name::TEXT,
        (v_row.first_name || ' ' || v_row.last_name)::TEXT, v_row.email::TEXT,
        v_row.user_category::TEXT, v_row.department::TEXT, v_row.campus_id, v_row.is_claimed;
END;
$$;

-- 6. Function: Unified ID-or-Email Login Lookup + Strict Portal-Role Authority Check
CREATE OR REPLACE FUNCTION security.fn_lookup_login_account(
    p_identifier TEXT,
    p_portal_role TEXT DEFAULT NULL
)
RETURNS TABLE (
    user_id          UUID,
    institutional_id TEXT,
    email            TEXT,
    first_name       TEXT,
    last_name        TEXT,
    role_name        TEXT,
    privilege_level  INTEGER,
    is_active        BOOLEAN,
    portal_allowed   BOOLEAN,
    denial_reason    TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_ident TEXT := UPPER(TRIM(COALESCE(p_identifier, '')));
    v_portal TEXT := UPPER(TRIM(COALESCE(p_portal_role, '')));
    v_u RECORD;
    v_priv INT := 0;
    v_allowed BOOLEAN := TRUE;
    v_reason TEXT := NULL;
BEGIN
    SELECT u."Id", u."InstitutionalId", u."Email", u."FirstName", u."LastName",
           UPPER(u."Role") AS norm_role, u."IsActive"
    INTO v_u
    FROM labtrack_schema."Users" u
    WHERE NOT u."IsDeleted"
      AND (UPPER(u."Email") = v_ident OR UPPER(COALESCE(u."InstitutionalId", '')) = v_ident)
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT COALESCE(r.privilege_level, 0) INTO v_priv
    FROM security.roles r
    WHERE UPPER(r.role_name) = v_u.norm_role;

    -- Strict Portal Authority Isolation:
    -- ADMIN portal accepts ONLY Admin/Technician (privilege >= 70)
    -- INSTRUCTOR portal accepts ONLY Instructor (and rejects Students)
    -- STUDENT accounts cannot use password login portals
    IF v_u.norm_role = 'STUDENT' THEN
        v_allowed := FALSE;
        v_reason := 'Students do not require password login. Please scan a workstation QR code in the Student Portal.';
    ELSIF v_portal IN ('ADMIN', 'ADMIN_TECHNICIAN', 'TECHNICIAN') THEN
        IF v_priv < 70 THEN
            v_allowed := FALSE;
            v_reason := 'Unauthorized: This account does not have Administrator/Technician authority.';
        END IF;
    ELSIF v_portal = 'INSTRUCTOR' THEN
        IF v_u.norm_role <> 'INSTRUCTOR' THEN
            v_allowed := FALSE;
            v_reason := 'This account belongs to the Admin/Technician portal. Please sign in through the Admin portal.';
        END IF;
    END IF;

    RETURN QUERY SELECT
        v_u."Id",
        v_u."InstitutionalId"::TEXT,
        v_u."Email"::TEXT,
        v_u."FirstName"::TEXT,
        v_u."LastName"::TEXT,
        v_u.norm_role::TEXT,
        v_priv,
        v_u."IsActive",
        v_allowed,
        v_reason;
END;
$$;

-- 7. Stored Procedure: Mark Institutional Roster ID as Claimed + Log Security Event
CREATE OR REPLACE PROCEDURE security.sp_claim_roster_id(
    IN p_institutional_id TEXT,
    IN p_user_id UUID,
    IN p_actor TEXT DEFAULT 'system'
)
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE security.institutional_roster
    SET is_claimed = TRUE,
        claimed_user_id = p_user_id,
        updated_at_utc = NOW()
    WHERE UPPER(institutional_id) = UPPER(TRIM(p_institutional_id));

    CALL security.sp_log_security_event(
        p_user_id,
        COALESCE(NULLIF(p_actor, ''), 'self-activation'),
        'ROSTER_ACCOUNT_ACTIVATED',
        'INFO',
        NULL,
        jsonb_build_object('institutional_id', UPPER(TRIM(p_institutional_id)))
    );
END;
$$;

-- 8. Trigger Guard: Block Admin/Technician creation from Public Registration channel
CREATE OR REPLACE FUNCTION security.fn_guard_public_admin_registration()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_channel TEXT := COALESCE(current_setting('app.registration_channel', true), '');
BEGIN
    IF v_channel = 'PUBLIC_REGISTER'
       AND UPPER(COALESCE(NEW."Role", '')) IN ('ADMIN', 'ADMINISTRATOR', 'ADMIN_TECHNICIAN', 'TECHNICIAN') THEN
        RAISE EXCEPTION 'Unauthorized: Admin/Technician accounts can only be provisioned by an authorized Administrator.'
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_public_admin_registration ON labtrack_schema."Users";
CREATE TRIGGER trg_guard_public_admin_registration
    BEFORE INSERT OR UPDATE OF "Role"
    ON labtrack_schema."Users"
    FOR EACH ROW
    EXECUTE FUNCTION security.fn_guard_public_admin_registration();
