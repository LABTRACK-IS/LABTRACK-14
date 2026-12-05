-- 001_enterprise_schemas_and_tables.sql
-- Additive Enterprise Schemas & Tables (EF Core labtrack_schema untouched)

CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS reporting;
CREATE SCHEMA IF NOT EXISTS security;

-- 1. Migration Version Ledger
CREATE TABLE IF NOT EXISTS audit.schema_migrations (
    version      TEXT PRIMARY KEY,
    description  TEXT NOT NULL,
    applied_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    applied_by   TEXT NOT NULL DEFAULT current_user
);

-- 2. Universal JSONB Row-Change Audit Engine (with XID8 transaction tracking)
CREATE TABLE IF NOT EXISTS audit.row_changes (
    audit_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    schema_name     TEXT NOT NULL,
    table_name      TEXT NOT NULL,
    operation       TEXT NOT NULL CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE', 'SOFT_DELETE')),
    record_id       JSONB NOT NULL,
    old_data        JSONB,
    new_data        JSONB,
    changed_fields  JSONB,
    changed_by      TEXT NOT NULL DEFAULT current_user,
    transaction_id  XID8 NOT NULL DEFAULT pg_current_xact_id(),
    changed_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

-- 3. Transactional Outbox Pattern (Async Event Delivery without Trigger HTTP Calls)
CREATE TABLE IF NOT EXISTS audit.outbox_events (
    event_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_type      TEXT NOT NULL,
    aggregate_type  TEXT NOT NULL,
    aggregate_id    TEXT NOT NULL,
    payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
    status          TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED')),
    attempts        INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    processed_at    TIMESTAMPTZ,
    last_error      TEXT
);

-- 4. Range-Partitioned Activity Stream (Enterprise Large-Scale Telemetry/Audit History)
CREATE TABLE IF NOT EXISTS audit.lab_activity_stream (
    event_id        BIGINT GENERATED ALWAYS AS IDENTITY,
    event_time      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    event_type      TEXT NOT NULL,
    entity_type     TEXT NOT NULL,
    entity_id       TEXT,
    actor           TEXT NOT NULL DEFAULT current_user,
    payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (event_id, event_time)
) PARTITION BY RANGE (event_time);

CREATE TABLE IF NOT EXISTS audit.lab_activity_stream_2026_10
    PARTITION OF audit.lab_activity_stream
    FOR VALUES FROM ('2026-10-01 00:00:00+00') TO ('2026-11-01 00:00:00+00');

CREATE TABLE IF NOT EXISTS audit.lab_activity_stream_2026_11
    PARTITION OF audit.lab_activity_stream
    FOR VALUES FROM ('2026-11-01 00:00:00+00') TO ('2026-12-01 00:00:00+00');

CREATE TABLE IF NOT EXISTS audit.lab_activity_stream_2026_12
    PARTITION OF audit.lab_activity_stream
    FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');

CREATE TABLE IF NOT EXISTS audit.lab_activity_stream_2027_01
    PARTITION OF audit.lab_activity_stream
    FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');

CREATE TABLE IF NOT EXISTS audit.lab_activity_stream_default
    PARTITION OF audit.lab_activity_stream DEFAULT;