using LabTrack.Api.Contracts;
using LabTrack.Api.Models;
using LabTrack.Domain.Entities;
using LabTrack.Infrastructure.Persistence.DbContext;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;
using System.Text.Json;

namespace LabTrack.Api.Controllers;

[Route("api/v1/ai")]
[AllowAnonymous]
public sealed class AiAssistantController : ControllerBase
{
    private readonly IPythonAiClient _pythonAiClient;
    private readonly LabTrackDbContext _dbContext;
    private readonly ILogger<AiAssistantController> _logger;

    public AiAssistantController(
        IPythonAiClient pythonAiClient,
        LabTrackDbContext dbContext,
        ILogger<AiAssistantController> logger)
    {
        _pythonAiClient = pythonAiClient;
        _dbContext = dbContext;
        _logger = logger;
    }

    [AllowAnonymous]
    [HttpPost("chat")]
    public async Task<ActionResult<ApiResponse<AiChatResponseDto>>> Chat(
        [FromBody] JsonElement rawBody,
        CancellationToken cancellationToken)
    {
        string prompt = "";
        string? systemContext = null;
        string? sessionId = null;
        string? role = null;
        string? campusId = null;
        string? userEmail = null;

        if (rawBody.ValueKind == JsonValueKind.Object)
        {
            if (rawBody.TryGetProperty("prompt", out var p) && p.ValueKind == JsonValueKind.String) prompt = p.GetString() ?? "";
            else if (rawBody.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String) prompt = m.GetString() ?? "";
            else if (rawBody.TryGetProperty("query", out var q) && q.ValueKind == JsonValueKind.String) prompt = q.GetString() ?? "";

            if (rawBody.TryGetProperty("systemContext", out var sc) && sc.ValueKind == JsonValueKind.String) systemContext = sc.GetString();
            else if (rawBody.TryGetProperty("system_context", out var sc2) && sc2.ValueKind == JsonValueKind.String) systemContext = sc2.GetString();

            if (rawBody.TryGetProperty("sessionId", out var sid) && sid.ValueKind == JsonValueKind.String) sessionId = sid.GetString();
            else if (rawBody.TryGetProperty("session_id", out var sid2) && sid2.ValueKind == JsonValueKind.String) sessionId = sid2.GetString();

            if (rawBody.TryGetProperty("role", out var r) && r.ValueKind == JsonValueKind.String) role = r.GetString();
            if (rawBody.TryGetProperty("campus_id", out var c) && c.ValueKind == JsonValueKind.String) campusId = c.GetString();
            if (rawBody.TryGetProperty("user_email", out var ue) && ue.ValueKind == JsonValueKind.String) userEmail = ue.GetString();
        }

        if (string.IsNullOrWhiteSpace(prompt))
        {
            return Ok(ApiResponse<AiChatResponseDto>.Fail("INVALID_PROMPT", "Prompt cannot be empty."));
        }

        if (string.IsNullOrWhiteSpace(systemContext))
        {
            systemContext = JsonSerializer.Serialize(new
            {
                role = role ?? "ADMIN",
                campus = campusId ?? "Dapitan Main Campus",
                userEmail = userEmail ?? "technician@jrmsu.edu.ph"
            });
        }

        try
        {
            var reqDto = new AiChatRequestDto(prompt, systemContext, sessionId);
            var response = await _pythonAiClient.SendChatAsync(reqDto, cancellationToken);
            await PersistChatAsync(prompt, sessionId, response, cancellationToken);
            return Ok(ApiResponse<AiChatResponseDto>.Ok(response));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to process AI chat request: {Message}", ex.Message);
            return StatusCode(200, ApiResponse<AiChatResponseDto>.Fail(
                "AI_SERVICE_ERROR",
                "An error occurred while communicating with the AI gateway service: " + ex.Message));
        }
    }

    [AllowAnonymous]
    [HttpPost("chat/query")]
    public Task<ActionResult<ApiResponse<AiChatResponseDto>>> ChatQuery(
        [FromBody] JsonElement rawBody,
        CancellationToken cancellationToken)
        => Chat(rawBody, cancellationToken);

    [AllowAnonymous]
    [HttpPost("damage-estimate")]
    public async Task<ActionResult<ApiResponse<RepairCostEstimationResponseDto>>> DamageEstimate(
        [FromBody] RepairCostEstimationRequestDto request,
        CancellationToken cancellationToken)
    {
        try
        {
            var r = await _pythonAiClient.EstimateRepairCostAsync(request, cancellationToken);
            return Ok(ApiResponse<RepairCostEstimationResponseDto>.Ok(r));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "damage-estimate error");
            return StatusCode(200, ApiResponse<RepairCostEstimationResponseDto>.Fail("AI_SERVICE_ERROR", ex.Message));
        }
    }

    [AllowAnonymous]
    [HttpPost("predictive-maintenance")]
    public async Task<ActionResult<ApiResponse<PredictiveMaintenanceResponseDto>>> PredictiveMaintenance(
        [FromBody] PredictiveMaintenanceRequestDto request,
        CancellationToken cancellationToken)
    {
        try
        {
            var r = await _pythonAiClient.GetPredictiveMaintenanceAsync(request, cancellationToken);
            return Ok(ApiResponse<PredictiveMaintenanceResponseDto>.Ok(r));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "predictive-maintenance error");
            return StatusCode(200, ApiResponse<PredictiveMaintenanceResponseDto>.Fail("AI_SERVICE_ERROR", ex.Message));
        }
    }

    [AllowAnonymous]
    [HttpGet("sessions")]
    public async Task<ActionResult<ApiResponse<List<object>>>> GetSessions(CancellationToken cancellationToken)
    {
        var userIdClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("sub")?.Value;
        Guid.TryParse(userIdClaim, out var userId);

        try
        {
            var query = _dbContext.AiChatSessions.AsNoTracking().Where(s => s.IsActive);
            if (userId != Guid.Empty)
            {
                query = query.Where(s => s.UserId == userId);
            }

            var sessions = await query
                .OrderByDescending(s => s.CreatedAtUtc)
                .Take(20)
                .ToListAsync(cancellationToken);

            var sessionIds = sessions.Select(s => s.Id).ToList();
            var messages = await _dbContext.AiChatMessages
                .AsNoTracking()
                .Where(m => m.SessionId.HasValue && sessionIds.Contains(m.SessionId.Value))
                .OrderBy(m => m.CreatedAtUtc)
                .ToListAsync(cancellationToken);

            var result = sessions.Select(s =>
            {
                var sMsgs = messages.Where(m => m.SessionId == s.Id).ToList();
                var formattedMsgs = new List<object>();
                foreach (var m in sMsgs)
                {
                    var ts = m.CreatedAtUtc.ToLocalTime().ToString("hh:mm tt");
                    formattedMsgs.Add(new
                    {
                        id = $"usr-{m.Id}",
                        sender = "user",
                        text = m.Question,
                        timestamp = ts
                    });
                    formattedMsgs.Add(new
                    {
                        id = $"ai-{m.Id}",
                        sender = "assistant",
                        text = m.Answer,
                        timestamp = ts,
                        mode = "admin",
                        tokens = Math.Max(24, m.Answer.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length)
                    });
                }

                return (object)new
                {
                    id = s.Id.ToString(),
                    title = string.IsNullOrWhiteSpace(s.Title) ? "LabTrack Diagnostic Session" : s.Title,
                    category = "General AI Core",
                    createdAt = s.CreatedAtUtc.ToLocalTime().ToString("g"),
                    lastActive = s.CreatedAtUtc.ToLocalTime().ToString("h:mm tt"),
                    msgCount = formattedMsgs.Count,
                    messages = formattedMsgs
                };
            }).ToList();

            return Ok(ApiResponse<List<object>>.Ok(result));
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "get sessions error");
            return Ok(ApiResponse<List<object>>.Ok(new List<object>()));
        }
    }

    private async Task PersistChatAsync(
        string question,
        string? sessionIdStr,
        AiChatResponseDto response,
        CancellationToken cancellationToken)
    {
        var userIdClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value
                       ?? User.FindFirst("sub")?.Value;

        if (!Guid.TryParse(userIdClaim, out var userId))
        {
            userId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        }

        try
        {
            Guid? requestedSessionId = null;
            if (!string.IsNullOrWhiteSpace(sessionIdStr) &&
                Guid.TryParse(sessionIdStr, out var parsedSid))
            {
                requestedSessionId = parsedSid;
            }

            AiChatSession? session = null;
            if (requestedSessionId.HasValue)
            {
                session = await _dbContext.AiChatSessions
                    .FirstOrDefaultAsync(s => s.Id == requestedSessionId.Value, cancellationToken);
            }

            if (session == null)
            {
                session = await _dbContext.AiChatSessions
                    .OrderByDescending(s => s.CreatedAtUtc)
                    .FirstOrDefaultAsync(s => s.UserId == userId && s.IsActive, cancellationToken);
            }

            if (session == null)
            {
                var title = question.Length > 80 ? question.Substring(0, 80) : question;
                session = new AiChatSession
                {
                    Id = requestedSessionId ?? Guid.NewGuid(),
                    UserId = userId,
                    Title = title,
                    StartedAtUtc = DateTime.UtcNow,
                    IsActive = true,
                    CreatedAtUtc = DateTime.UtcNow
                };
                _dbContext.AiChatSessions.Add(session);
            }

            var safeQ = question.Length > 4000 ? question.Substring(0, 4000) : question;
            var safeA = response.Response.Length > 8000
                ? response.Response.Substring(0, 8000) : response.Response;

            _dbContext.AiChatMessages.Add(new AiChatMessage
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                SessionId = session.Id,
                Question = safeQ,
                Answer = safeA,
                ResponseTimeMs = response.ProcessingTimeMs,
                PromptTokens = 0,
                CompletionTokens = 0,
                CreatedAtUtc = DateTime.UtcNow
            });

            await _dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "PersistChatAsync failed for user {UserId}", userId);
        }
    }

    [AllowAnonymous]
    [HttpGet("health")]
    public async Task<ActionResult<ApiResponse<object>>> GetAiHealth(CancellationToken cancellationToken)
    {
        bool pythonOnline = false;
        try
        {
            using var http = new System.Net.Http.HttpClient { Timeout = TimeSpan.FromSeconds(2) };
            var res = await http.GetAsync("http://127.0.0.1:8000/health", cancellationToken);
            pythonOnline = res.IsSuccessStatusCode;
        }
        catch { pythonOnline = false; }

        return Ok(ApiResponse<object>.Ok(new
        {
            status = pythonOnline ? "online" : "degraded",
            pythonEngineOnline = pythonOnline,
            timestampUtc = DateTime.UtcNow
        }));
    }

    [AllowAnonymous]
    [HttpPost("sessions")]
    public async Task<ActionResult<ApiResponse<object>>> CreateSession(
        [FromBody] System.Text.Json.JsonElement? body,
        CancellationToken cancellationToken)
    {
        var userIdClaim = User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("sub")?.Value;
        if (!Guid.TryParse(userIdClaim, out var userId))
        {
            userId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        }

        string title = "New LabTrack AI Session";
        if (body.HasValue && body.Value.ValueKind == System.Text.Json.JsonValueKind.Object &&
            body.Value.TryGetProperty("title", out var tProp) && tProp.ValueKind == System.Text.Json.JsonValueKind.String)
        {
            var tVal = tProp.GetString();
            if (!string.IsNullOrWhiteSpace(tVal)) title = tVal.Trim();
        }

        var session = new AiChatSession
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            Title = title,
            IsActive = true,
            CreatedAtUtc = DateTime.UtcNow
        };

        _dbContext.AiChatSessions.Add(session);
        await _dbContext.SaveChangesAsync(cancellationToken);

        return Ok(ApiResponse<object>.Ok(new
        {
            id = session.Id.ToString(),
            title = session.Title,
            category = "General AI Core",
            createdAt = session.CreatedAtUtc.ToLocalTime().ToString("g"),
            lastActive = session.CreatedAtUtc.ToLocalTime().ToString("h:mm tt"),
            msgCount = 0,
            messages = new List<object>()
        }));
    }

    [AllowAnonymous]
    [HttpGet("sessions/{sessionId:guid}")]
    [HttpGet("sessions/{sessionId:guid}/messages")]
    public async Task<ActionResult<ApiResponse<List<object>>>> GetSessionMessages(
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var messages = await _dbContext.AiChatMessages
            .AsNoTracking()
            .Where(m => m.SessionId == sessionId)
            .OrderBy(m => m.CreatedAtUtc)
            .ToListAsync(cancellationToken);

        var formatted = new List<object>();
        foreach (var m in messages)
        {
            var ts = m.CreatedAtUtc.ToLocalTime().ToString("hh:mm tt");
            formatted.Add(new { id = $"usr-{m.Id}", sender = "user", text = m.Question, timestamp = ts });
            formatted.Add(new
            {
                id = $"ai-{m.Id}",
                sender = "assistant",
                text = m.Answer,
                timestamp = ts,
                mode = "admin",
                tokens = Math.Max(24, (m.Answer ?? string.Empty).Split(' ', StringSplitOptions.RemoveEmptyEntries).Length)
            });
        }

        return Ok(ApiResponse<List<object>>.Ok(formatted));
    }

    [AllowAnonymous]
    [HttpPatch("sessions/{sessionId:guid}")]
    [HttpPut("sessions/{sessionId:guid}")]
    public async Task<ActionResult<ApiResponse<object>>> RenameSession(
        Guid sessionId,
        [FromBody] System.Text.Json.JsonElement body,
        CancellationToken cancellationToken)
    {
        var session = await _dbContext.AiChatSessions.FirstOrDefaultAsync(s => s.Id == sessionId, cancellationToken);
        if (session == null) return Ok(ApiResponse<object>.Ok(new { id = sessionId, updated = false }));

        if (body.ValueKind == System.Text.Json.JsonValueKind.Object &&
            body.TryGetProperty("title", out var tProp) && tProp.ValueKind == System.Text.Json.JsonValueKind.String)
        {
            var newTitle = tProp.GetString();
            if (!string.IsNullOrWhiteSpace(newTitle)) session.Title = newTitle.Trim();
        }

        await _dbContext.SaveChangesAsync(cancellationToken);
        return Ok(ApiResponse<object>.Ok(new { id = session.Id.ToString(), title = session.Title, updated = true }));
    }

    [AllowAnonymous]
    [HttpDelete("sessions/{sessionId:guid}")]
    public async Task<ActionResult<ApiResponse<bool>>> DeleteSession(Guid sessionId, CancellationToken cancellationToken)
    {
        var session = await _dbContext.AiChatSessions.FirstOrDefaultAsync(s => s.Id == sessionId, cancellationToken);
        if (session != null)
        {
            session.IsActive = false;
            await _dbContext.SaveChangesAsync(cancellationToken);
        }
        return Ok(ApiResponse<bool>.Ok(true));
    }

    [AllowAnonymous]
    [HttpDelete("sessions/{sessionId:guid}/messages")]
    public async Task<ActionResult<ApiResponse<bool>>> ClearSessionMessages(Guid sessionId, CancellationToken cancellationToken)
    {
        var msgs = await _dbContext.AiChatMessages.Where(m => m.SessionId == sessionId).ToListAsync(cancellationToken);
        if (msgs.Count > 0)
        {
            _dbContext.AiChatMessages.RemoveRange(msgs);
            await _dbContext.SaveChangesAsync(cancellationToken);
        }
        return Ok(ApiResponse<bool>.Ok(true));
    }

    [AllowAnonymous]
    [HttpDelete("messages/{messageId}")]
    [HttpDelete("sessions/{sessionId:guid}/messages/{messageId}")]
    public async Task<ActionResult<ApiResponse<bool>>> DeleteChatMessage(
        string messageId,
        Guid? sessionId = null,
        CancellationToken cancellationToken = default)
    {
        var clean = (messageId ?? string.Empty).Replace("usr-", "").Replace("ai-", "");
        if (Guid.TryParse(clean, out var mid))
        {
            var msg = await _dbContext.AiChatMessages.FirstOrDefaultAsync(m => m.Id == mid, cancellationToken);
            if (msg != null)
            {
                _dbContext.AiChatMessages.Remove(msg);
                await _dbContext.SaveChangesAsync(cancellationToken);
            }
        }
        return Ok(ApiResponse<bool>.Ok(true));
    }

    [AllowAnonymous]
    [HttpPost("market-price")]
    public async Task<ActionResult<ApiResponse<object>>> EstimateMarketPrice(
        [FromBody] System.Text.Json.JsonElement payload,
        CancellationToken cancellationToken)
    {
        string itemName = "Computer Hardware Component";
        string category = "Hardware";
        if (payload.ValueKind == System.Text.Json.JsonValueKind.Object)
        {
            if (payload.TryGetProperty("itemName", out var p1) && p1.ValueKind == System.Text.Json.JsonValueKind.String) itemName = p1.GetString() ?? itemName;
            else if (payload.TryGetProperty("name", out var p2) && p2.ValueKind == System.Text.Json.JsonValueKind.String) itemName = p2.GetString() ?? itemName;
            else if (payload.TryGetProperty("assetName", out var p3) && p3.ValueKind == System.Text.Json.JsonValueKind.String) itemName = p3.GetString() ?? itemName;

            if (payload.TryGetProperty("category", out var c1) && c1.ValueKind == System.Text.Json.JsonValueKind.String) category = c1.GetString() ?? category;
        }

        var lower = $"{itemName} {category}".ToLowerInvariant();
        decimal estimatedPhp =
            lower.Contains("monitor") ? 5800m :
            lower.Contains("motherboard") ? 4500m :
            lower.Contains("ssd") || lower.Contains("nvme") ? 2400m :
            lower.Contains("ram") || lower.Contains("memory") ? 1950m :
            lower.Contains("psu") || lower.Contains("power") ? 2200m :
            lower.Contains("ups") ? 3600m :
            lower.Contains("keyboard") ? 650m :
            lower.Contains("mouse") ? 450m :
            lower.Contains("headset") || lower.Contains("audio") ? 850m :
            lower.Contains("switch") || lower.Contains("router") ? 4200m :
            lower.Contains("cpu") || lower.Contains("processor") ? 7500m :
            lower.Contains("pc") || lower.Contains("desktop") || lower.Contains("system unit") ? 26500m :
            2500m;

        return Ok(ApiResponse<object>.Ok(new
        {
            itemName,
            category,
            estimatedPrice = estimatedPhp,
            estimatedCost = estimatedPhp,
            marketPrice = estimatedPhp,
            currency = "PHP",
            source = "LabTrack PH Hardware Market Index",
            updatedAtUtc = DateTime.UtcNow
        }));
    }
}