-- 010_security_roles_3nf_normalization.sql
-- Normalizes RBAC roles into security.roles (3NF) and links Users.Role + security.role_permissions
-- via enforced Foreign Keys with an automatic BEFORE trigger for case-safe C#/API compatibility.

-- 1. Create normalized security.roles lookup table
CREATE TABLE IF NOT EXISTS security.roles (
    role_name       VARCHAR(40) PRIMARY KEY,
    display_name    VARCHAR(80) NOT NULL,
    privilege_level SMALLINT NOT NULL CHECK (privilege_level BETWEEN 1 AND 100),
    description     TEXT,
    is_system_role  BOOLEAN NOT NULL DEFAULT TRUE,
    created_at_utc  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- 2. Seed all official LabTrack roles (idempotent UPSERT)
INSERT INTO security.roles (role_name, display_name, privilege_level, description, is_system_role) VALUES
    ('ADMIN',            'System Administrator',        100, 'Full platform, database governance, and security authority', TRUE),
    ('ADMINISTRATOR',    'Administrator',               100, 'Alias role with full administrative authority', TRUE),
    ('ADMIN_TECHNICIAN', 'Admin Technician',             90, 'Full laboratory fleet, maintenance, user, and audit management', TRUE),
    ('TECHNICIAN',       'Laboratory Technician',        70, 'Hardware repair, workstation maintenance, and diagnostics', TRUE),
    ('INSTRUCTOR',       'Faculty Instructor',           50, 'Laboratory sessions, reservations, student monitoring, and reports', TRUE),
    ('STAFF',            'Laboratory Staff',             40, 'Operational support and equipment assistance', TRUE),
    ('STUDENT',          'Student User',                 10, 'Self-scoped QR check-in, workstation usage, and issue reporting', TRUE)
ON CONFLICT (role_name) DO UPDATE SET
    display_name    = EXCLUDED.display_name,
    privilege_level = EXCLUDED.privilege_level,
    description     = EXCLUDED.description;

-- 3. Safety net: ensure any existing distinct role in Users or role_permissions exists in security.roles
INSERT INTO security.roles (role_name, display_name, privilege_level, description, is_system_role)
SELECT DISTINCT UPPER(TRIM("Role")), INITCAP(REPLACE(TRIM("Role"), '_', ' ')), 10, 'Auto-registered existing role', FALSE
FROM labtrack_schema."Users"
WHERE "Role" IS NOT NULL AND TRIM("Role") <> ''
ON CONFLICT (role_name) DO NOTHING;

INSERT INTO security.roles (role_name, display_name, privilege_level, description, is_system_role)
SELECT DISTINCT UPPER(TRIM(role_name)), INITCAP(REPLACE(TRIM(role_name), '_', ' ')), 10, 'Auto-registered permission role', FALSE
FROM security.role_permissions
WHERE role_name IS NOT NULL AND TRIM(role_name) <> ''
ON CONFLICT (role_name) DO NOTHING;

-- 4. Normalize existing whitespace/case only if needed (0 rows touched if already uppercase)
UPDATE labtrack_schema."Users"
SET "Role" = UPPER(TRIM("Role"))
WHERE "Role" IS NOT NULL AND "Role" IS DISTINCT FROM UPPER(TRIM("Role"));

-- 5. Case-safe BEFORE trigger so C#/Frontend/Postman writes like 'Student' never fail the FK
CREATE OR REPLACE FUNCTION security.fn_normalize_user_role()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."Role" IS NOT NULL THEN
        NEW."Role" := UPPER(TRIM(NEW."Role"));
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_user_role ON labtrack_schema."Users";
CREATE TRIGGER trg_normalize_user_role
    BEFORE INSERT OR UPDATE OF "Role" ON labtrack_schema."Users"
    FOR EACH ROW
    EXECUTE FUNCTION security.fn_normalize_user_role();

-- 6. Connect security.role_permissions -> security.roles AND labtrack_schema."Users" -> security.roles
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'security' AND c.relname = 'role_permissions' AND con.conname = 'fk_role_permissions_role'
    ) THEN
        ALTER TABLE security.role_permissions
            ADD CONSTRAINT fk_role_permissions_role
            FOREIGN KEY (role_name) REFERENCES security.roles (role_name)
            ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'labtrack_schema' AND c.relname = 'Users' AND con.conname = 'fk_users_security_role'
    ) THEN
        ALTER TABLE labtrack_schema."Users"
            ADD CONSTRAINT fk_users_security_role
            FOREIGN KEY ("Role") REFERENCES security.roles (role_name)
            ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;
END
$$;

-- 7. Least-privilege read grants for app/auditor roles
GRANT SELECT ON security.roles
    TO labtrack_reporting_reader, labtrack_security_auditor, labtrack_instructor_scoped, labtrack_student_scoped;