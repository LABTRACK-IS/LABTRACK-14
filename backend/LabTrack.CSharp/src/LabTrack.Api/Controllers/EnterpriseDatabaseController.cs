using System.Data;
using System.Data.Common;
using System.Security.Claims;
using System.Text.Json;
using LabTrack.Api.Contracts;
using LabTrack.Infrastructure.Persistence.DbContext;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace LabTrack.Api.Controllers;

public sealed record StartSessionProcedureRequest(Guid WorkstationId, Guid UserId);
public sealed record ResolveReportProcedureRequest(string? ResolutionNotes);

/// <summary>
/// Exposes LabTrack's PostgreSQL 18.3 enterprise database layer:
/// User-Defined Functions (CTE/Window/LATERAL), Stored Procedures (FOR UPDATE),
/// Universal JSONB Audit Feed, Transactional Outbox Monitor, and Materialized Views.
/// </summary>
[ApiController]
[Route("api/v1/enterprise")]
[Authorize]
public sealed class EnterpriseDatabaseController : ControllerBase
{
    private readonly LabTrackDbContext _db;
    private readonly ILogger<EnterpriseDatabaseController> _logger;

    public EnterpriseDatabaseController(
        LabTrackDbContext db,
        ILogger<EnterpriseDatabaseController> logger)
    {
        _db = db;
        _logger = logger;
    }

    private string CurrentActor =>
        User.FindFirstValue(ClaimTypes.Email)
        ?? User.FindFirstValue(ClaimTypes.Name)
        ?? User.FindFirstValue(ClaimTypes.NameIdentifier)
        ?? "authenticated-user";

    /// <summary>Real-time campus telemetry computed directly by PostgreSQL fn_get_live_command_telemetry().</summary>
    [HttpGet("telemetry")]
    [ProducesResponseType(typeof(ApiResponse<JsonElement>), StatusCodes.Status200OK)]
    public async Task<ActionResult<ApiResponse<JsonElement>>> GetLiveTelemetry(CancellationToken ct)
    {
        var conn = await EnsureOpenConnectionAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT labtrack_schema.fn_get_live_command_telemetry()::text;";
        var raw = (await cmd.ExecuteScalarAsync(ct))?.ToString() ?? "{}";
        using var doc = JsonDocument.Parse(raw);
        return Ok(ApiResponse<JsonElement>.Ok(doc.RootElement.Clone()));
    }

    /// <summary>Laboratory occupancy and utilization ranking via CTE + DENSE_RANK() window function.</summary>
    [HttpGet("occupancy-ranking")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetOccupancyRanking(CancellationToken ct)
    {
        const string sql = @"
            SELECT laboratory_id, laboratory_name, building, room_number, capacity,
                   total_workstations, active_sessions, open_issues, utilization_pct, utilization_rank
            FROM labtrack_schema.fn_get_laboratory_occupancy_ranking();";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Live workstation health matrix powered by PostgreSQL LATERAL joins.</summary>
    [HttpGet("workstation-health")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetWorkstationHealth(
        [FromQuery] Guid? laboratoryId,
        CancellationToken ct)
    {
        const string sql = @"
            SELECT workstation_id, workstation_code, workstation_name, laboratory_id, laboratory_name,
                   status, active_user_email, last_session_start, open_report_count, latest_issue_title, health_score
            FROM labtrack_schema.fn_get_workstation_health_matrix(@labId);";
        var rows = await QueryRowsAsync(sql, cmd =>
        {
            var p = cmd.CreateParameter();
            p.ParameterName = "labId";
            p.Value = laboratoryId.HasValue ? laboratoryId.Value : DBNull.Value;
            cmd.Parameters.Add(p);
        }, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Universal JSONB trigger audit stream combined with application audit logs.</summary>
    [HttpGet("audit-feed")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetUniversalAuditFeed(
        [FromQuery] int limit = 50,
        [FromQuery] string? entityName = null,
        CancellationToken ct = default)
    {
        var safeLimit = Math.Clamp(limit, 1, 200);
        const string sql = @"
            SELECT source, audit_ref, action, entity_name, entity_id, actor,
                   details_json::text AS details_json, event_utc
            FROM reporting.vw_universal_audit_feed
            WHERE (CAST(@entity AS text) IS NULL OR LOWER(entity_name) = LOWER(CAST(@entity AS text)))
            ORDER BY event_utc DESC
            LIMIT @lim;";
        var rows = await QueryRowsAsync(sql, cmd =>
        {
            AddParam(cmd, "entity", string.IsNullOrWhiteSpace(entityName) ? DBNull.Value : entityName.Trim());
            AddParam(cmd, "lim", safeLimit);
        }, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Unified maintenance and problem-report pipeline from reporting.vw_maintenance_and_issues_pipeline.</summary>
    [HttpGet("maintenance-pipeline")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetMaintenancePipeline(
        [FromQuery] int limit = 50,
        CancellationToken ct = default)
    {
        var safeLimit = Math.Clamp(limit, 1, 200);
        const string sql = @"
            SELECT item_type, item_id, title, priority, status, laboratory_name, workstation_code, event_utc
            FROM reporting.vw_maintenance_and_issues_pipeline
            ORDER BY event_utc DESC
            LIMIT @lim;";
        var rows = await QueryRowsAsync(sql, cmd => AddParam(cmd, "lim", safeLimit), ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Transactional Outbox queue health summary.</summary>
    [HttpGet("outbox-health")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetOutboxHealth(CancellationToken ct)
    {
        const string sql = @"
            SELECT status, event_count, oldest_event_utc, newest_event_utc, avg_attempts
            FROM reporting.vw_outbox_queue_health
            ORDER BY status;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Reads precomputed lab utilization materialized view.</summary>
    [HttpGet("analytics/utilization")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetUtilizationAnalytics(CancellationToken ct)
    {
        const string sql = @"
            SELECT laboratory_id, laboratory_name, building, room_number, capacity,
                   workstation_count, historical_sessions, total_usage_minutes,
                   total_problem_reports, open_problem_reports, refreshed_at_utc
            FROM reporting.mv_lab_utilization_analytics
            ORDER BY historical_sessions DESC, laboratory_name ASC;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Concurrently refreshes reporting.mv_lab_utilization_analytics without blocking readers.</summary>
    [HttpPost("analytics/refresh")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<object>>> RefreshAnalyticsMaterializedView(CancellationToken ct)
    {
        var conn = await EnsureOpenConnectionAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT reporting.fn_refresh_analytics_matviews();";
        var refreshedAt = await cmd.ExecuteScalarAsync(ct);
        return Ok(ApiResponse<object>.Ok(new { refreshedAtUtc = refreshedAt }));
    }

    /// <summary>Atomic workstation check-in via sp_start_workstation_session() with row locking.</summary>
    [HttpPost("sessions/start")]
    public async Task<ActionResult<ApiResponse<object>>> StartSessionAtomic(
        [FromBody] StartSessionProcedureRequest request,
        CancellationToken ct)
    {
        try
        {
            var conn = await EnsureOpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "CALL labtrack_schema.sp_start_workstation_session(@wsId, @userId, @actor, NULL);";
            AddParam(cmd, "wsId", request.WorkstationId);
            AddParam(cmd, "userId", request.UserId);
            AddParam(cmd, "actor", CurrentActor);
            var sessionId = await cmd.ExecuteScalarAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(ApiResponse<object>.Ok(new { sessionId }));
        }
        catch (PostgresException pg)
        {
            _logger.LogWarning(pg, "sp_start_workstation_session rejected ({SqlState})", pg.SqlState);
            var status = pg.SqlState == "P0002" ? StatusCodes.Status404NotFound
                       : pg.SqlState == "23505" ? StatusCodes.Status409Conflict
                       : StatusCodes.Status400BadRequest;
            return StatusCode(status, ApiResponse<object>.Fail(pg.SqlState, pg.MessageText));
        }
    }

    /// <summary>Atomic workstation session checkout via sp_end_workstation_session().</summary>
    [HttpPost("sessions/{sessionId:guid}/end")]
    public async Task<ActionResult<ApiResponse<bool>>> EndSessionAtomic(Guid sessionId, CancellationToken ct)
    {
        try
        {
            var conn = await EnsureOpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "CALL labtrack_schema.sp_end_workstation_session(@sessionId, @actor);";
            AddParam(cmd, "sessionId", sessionId);
            AddParam(cmd, "actor", CurrentActor);
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(ApiResponse<bool>.Ok(true));
        }
        catch (PostgresException pg)
        {
            var status = pg.SqlState == "P0002" ? StatusCodes.Status404NotFound : StatusCodes.Status400BadRequest;
            return StatusCode(status, ApiResponse<bool>.Fail(pg.SqlState, pg.MessageText));
        }
    }

    /// <summary>Atomic problem report resolution + workstation recovery via sp_resolve_problem_report_atomic().</summary>
    [HttpPost("problem-reports/{reportId:guid}/resolve")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN,INSTRUCTOR")]
    public async Task<ActionResult<ApiResponse<bool>>> ResolveReportAtomic(
        Guid reportId,
        [FromBody] ResolveReportProcedureRequest? request,
        CancellationToken ct)
    {
        try
        {
            var conn = await EnsureOpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "CALL labtrack_schema.sp_resolve_problem_report_atomic(@reportId, @notes, @actor);";
            AddParam(cmd, "reportId", reportId);
            AddParam(cmd, "notes", request?.ResolutionNotes ?? "Resolved via LabTrack");
            AddParam(cmd, "actor", CurrentActor);
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(ApiResponse<bool>.Ok(true));
        }
        catch (PostgresException pg)
        {
            var status = pg.SqlState == "P0002" ? StatusCodes.Status404NotFound : StatusCodes.Status400BadRequest;
            return StatusCode(status, ApiResponse<bool>.Fail(pg.SqlState, pg.MessageText));
        }
    }

    /// <summary>Lists all soft-deleted records across LabTrack modules via reporting.vw_soft_deleted_records.</summary>
    [HttpGet("recycle-bin")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetSoftDeletedRecycleBin(
        [FromQuery] int limit = 100,
        CancellationToken ct = default)
    {
        var safeLimit = Math.Clamp(limit, 1, 300);
        const string sql = @"
            SELECT entity_table, record_id, label, deleted_at_utc
            FROM reporting.vw_soft_deleted_records
            ORDER BY deleted_at_utc DESC NULLS LAST
            LIMIT @lim;";
        var rows = await QueryRowsAsync(sql, cmd => AddParam(cmd, "lim", safeLimit), ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Universal allowlisted soft delete via labtrack_schema.sp_soft_delete_record().</summary>
    [HttpDelete("soft-delete/{tableName}/{recordId:guid}")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN,INSTRUCTOR")]
    public async Task<ActionResult<ApiResponse<bool>>> SoftDeleteUniversal(
        string tableName,
        Guid recordId,
        CancellationToken ct)
    {
        try
        {
            var conn = await EnsureOpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "CALL labtrack_schema.sp_soft_delete_record(@tbl, @id, @actor);";
            AddParam(cmd, "tbl", tableName);
            AddParam(cmd, "id", recordId);
            AddParam(cmd, "actor", CurrentActor);
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(ApiResponse<bool>.Ok(true));
        }
        catch (PostgresException pg)
        {
            var status = pg.SqlState == "P0002" ? StatusCodes.Status404NotFound : StatusCodes.Status400BadRequest;
            return StatusCode(status, ApiResponse<bool>.Fail(pg.SqlState, pg.MessageText));
        }
    }

    /// <summary>Restores a soft-deleted record atomically via labtrack_schema.sp_restore_soft_deleted_record().</summary>
    [HttpPost("recycle-bin/{tableName}/{recordId:guid}/restore")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<bool>>> RestoreSoftDeletedRecord(
        string tableName,
        Guid recordId,
        CancellationToken ct)
    {
        try
        {
            var conn = await EnsureOpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "CALL labtrack_schema.sp_restore_soft_deleted_record(@tbl, @id, @actor);";
            AddParam(cmd, "tbl", tableName);
            AddParam(cmd, "id", recordId);
            AddParam(cmd, "actor", CurrentActor);
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(ApiResponse<bool>.Ok(true));
        }
        catch (PostgresException pg)
        {
            var status = pg.SqlState == "P0002" ? StatusCodes.Status404NotFound : StatusCodes.Status400BadRequest;
            return StatusCode(status, ApiResponse<bool>.Fail(pg.SqlState, pg.MessageText));
        }
    }

    /// <summary>Live enterprise security posture summary from security.vw_security_posture_summary.</summary>
    [HttpGet("security/posture")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<Dictionary<string, object?>>>> GetSecurityPosture(CancellationToken ct)
    {
        const string sql = @"
            SELECT active_accounts, suspended_accounts, soft_deleted_accounts, active_auth_sessions,
                   rbac_rules_configured, rls_protected_tables, active_rls_policies,
                   security_events_24h, evaluated_at_utc
            FROM security.vw_security_posture_summary
            LIMIT 1;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<Dictionary<string, object?>>.Ok(rows.FirstOrDefault() ?? new Dictionary<string, object?>()));
    }

    /// <summary>Formal RBAC permission matrix from security.vw_rbac_permission_matrix.</summary>
    [HttpGet("security/rbac")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetRbacMatrix(CancellationToken ct)
    {
        const string sql = @"
            SELECT role_name, module_name, can_read, can_create, can_update,
                   can_soft_delete, can_restore, can_view_audit, updated_at_utc
            FROM security.vw_rbac_permission_matrix;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Active PostgreSQL Row-Level Security policies from security.vw_rls_governance_catalog.</summary>
    [HttpGet("security/rls-policies")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetRlsGovernanceCatalog(CancellationToken ct)
    {
        const string sql = @"
            SELECT schema_name, table_name, policy_name, target_roles::text AS target_roles,
                   command_scope, predicate_using
            FROM security.vw_rls_governance_catalog;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Recent security access & lifecycle events from security.access_events.</summary>
    [HttpGet("security/events")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetSecurityEvents(
        [FromQuery] int limit = 50,
        CancellationToken ct = default)
    {
        var safeLimit = Math.Clamp(limit, 1, 200);
        const string sql = @"
            SELECT event_id, user_id, actor_email, event_type, severity, ip_address,
                   details::text AS details, occurred_at_utc
            FROM security.access_events
            ORDER BY occurred_at_utc DESC
            LIMIT @lim;";
        var rows = await QueryRowsAsync(sql, cmd => AddParam(cmd, "lim", safeLimit), ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Atomically revokes all active auth & PC sessions for a user via security.sp_revoke_user_sessions().</summary>
    [HttpPost("security/users/{userId:guid}/revoke-sessions")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR")]
    public async Task<ActionResult<ApiResponse<bool>>> RevokeUserSessions(
        Guid userId,
        [FromQuery] string? reason = null,
        CancellationToken ct = default)
    {
        try
        {
            var conn = await EnsureOpenConnectionAsync(ct);
            await using var tx = await conn.BeginTransactionAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "CALL security.sp_revoke_user_sessions(@uid, @actor, @reason);";
            AddParam(cmd, "uid", userId);
            AddParam(cmd, "actor", CurrentActor);
            AddParam(cmd, "reason", string.IsNullOrWhiteSpace(reason) ? "Revoked via Admin Security Console" : reason.Trim());
            await cmd.ExecuteNonQueryAsync(ct);
            await tx.CommitAsync(ct);
            return Ok(ApiResponse<bool>.Ok(true));
        }
        catch (PostgresException pg)
        {
            var status = pg.SqlState == "P0002" ? StatusCodes.Status404NotFound : StatusCodes.Status400BadRequest;
            return StatusCode(status, ApiResponse<bool>.Fail(pg.SqlState, pg.MessageText));
        }
    }

    /// <summary>Historical daily campus KPI snapshots from reporting.daily_campus_kpi_snapshots.</summary>
    [HttpGet("reporting/snapshots")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetDailyCampusSnapshots(
        [FromQuery] int days = 30,
        CancellationToken ct = default)
    {
        var safeDays = Math.Clamp(days, 1, 365);
        const string sql = @"
            SELECT s.snapshot_id, s.snapshot_date, s.campus_id, c.""Name"" AS campus_name,
                   s.active_users, s.active_laboratories, s.total_workstations,
                   s.available_workstations, s.maintenance_workstations, s.active_sessions,
                   s.open_problem_reports, s.critical_reports, s.fleet_health_pct,
                   s.occupancy_rate_pct, s.captured_at_utc
            FROM reporting.daily_campus_kpi_snapshots s
            JOIN labtrack_schema.""Campuses"" c ON c.""Id"" = s.campus_id
            ORDER BY s.snapshot_date DESC
            LIMIT @lim;";
        var rows = await QueryRowsAsync(sql, cmd => AddParam(cmd, "lim", safeDays), ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Captures/updates today's live KPI snapshot via reporting.sp_capture_daily_campus_snapshot().</summary>
    [HttpPost("reporting/snapshots/capture")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<bool>>> CaptureDailySnapshot(CancellationToken ct)
    {
        var conn = await EnsureOpenConnectionAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "CALL reporting.sp_capture_daily_campus_snapshot(@actor);";
        AddParam(cmd, "actor", CurrentActor);
        await cmd.ExecuteNonQueryAsync(ct);
        await tx.CommitAsync(ct);
        return Ok(ApiResponse<bool>.Ok(true));
    }

    /// <summary>Reads precomputed daily lab usage trends from reporting.mv_daily_usage_trends.</summary>
    [HttpGet("reporting/daily-trends")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetDailyUsageTrends(CancellationToken ct)
    {
        const string sql = @"
            SELECT usage_date, laboratory_id, laboratory_name, session_count,
                   unique_users, total_minutes, refreshed_at_utc
            FROM reporting.mv_daily_usage_trends
            ORDER BY usage_date DESC, session_count DESC;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    /// <summary>Live PostgreSQL storage & index/scan health across all 5 schemas.</summary>
    [HttpGet("reporting/db-health")]
    [Authorize(Roles = "ADMIN,ADMIN_TECHNICIAN,ADMINISTRATOR,TECHNICIAN")]
    public async Task<ActionResult<ApiResponse<List<Dictionary<string, object?>>>>> GetDatabaseHealthContract(CancellationToken ct)
    {
        const string sql = @"
            SELECT schema_name, table_name, live_tuples, dead_tuples, seq_scans, idx_scans, total_size
            FROM reporting.vw_database_health_contract;";
        var rows = await QueryRowsAsync(sql, null, ct);
        return Ok(ApiResponse<List<Dictionary<string, object?>>>.Ok(rows));
    }

    private async Task<DbConnection> EnsureOpenConnectionAsync(CancellationToken ct)
    {
        var conn = _db.Database.GetDbConnection();
        if (conn.State != ConnectionState.Open)
        {
            await conn.OpenAsync(ct);
        }
        return conn;
    }

    private async Task<List<Dictionary<string, object?>>> QueryRowsAsync(
        string sql,
        Action<DbCommand>? configureParams,
        CancellationToken ct)
    {
        var conn = await EnsureOpenConnectionAsync(ct);
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        configureParams?.Invoke(cmd);

        var results = new List<Dictionary<string, object?>>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var row = new Dictionary<string, object?>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < reader.FieldCount; i++)
            {
                var name = ToCamelCase(reader.GetName(i));
                row[name] = reader.IsDBNull(i) ? null : reader.GetValue(i);
            }
            results.Add(row);
        }
        return results;
    }

    private static void AddParam(DbCommand cmd, string name, object? value)
    {
        var p = cmd.CreateParameter();
        p.ParameterName = name;
        p.Value = value ?? DBNull.Value;
        cmd.Parameters.Add(p);
    }

    private static string ToCamelCase(string snakeOrPascal)
    {
        if (string.IsNullOrEmpty(snakeOrPascal)) return snakeOrPascal;
        var parts = snakeOrPascal.Split('_', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0) return snakeOrPascal;
        var first = char.ToLowerInvariant(parts[0][0]) + parts[0][1..];
        if (parts.Length == 1) return first;
        return first + string.Concat(parts.Skip(1).Select(p => char.ToUpperInvariant(p[0]) + p[1..]));
    }
}