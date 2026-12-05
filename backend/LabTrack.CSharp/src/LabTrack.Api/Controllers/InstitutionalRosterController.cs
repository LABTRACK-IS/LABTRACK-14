using System.Data;
using System.Net;
using System.Net.Mail;
using System.Security.Claims;
using LabTrack.Api.Contracts;
using LabTrack.Infrastructure.Persistence.DbContext;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace LabTrack.Api.Controllers;

public sealed record RosterUpsertDto(
    string? InstitutionalId,
    string FirstName,
    string LastName,
    string Email,
    string UserCategory,
    string? Department = null
);

public sealed record BulkRosterImportDto(List<RosterUpsertDto> Records);

public sealed record ProvisionAuthorityRequestDto(
    string? InstitutionalId,
    string FirstName,
    string LastName,
    string Email,
    string Role
);

[ApiController]
[Route("api/v1/admin/roster")]
[Authorize(Roles = "ADMIN,ADMINISTRATOR,ADMIN_TECHNICIAN,TECHNICIAN")]
public sealed class InstitutionalRosterController : ControllerBase
{
    private readonly LabTrackDbContext _db;
    private readonly IConfiguration _config;
    private readonly ILogger<InstitutionalRosterController> _logger;

    public InstitutionalRosterController(
        LabTrackDbContext db,
        IConfiguration config,
        ILogger<InstitutionalRosterController> logger)
    {
        _db = db;
        _config = config;
        _logger = logger;
    }

    private string CurrentActor =>
        User?.FindFirstValue(ClaimTypes.Email)
        ?? User?.Identity?.Name
        ?? "authorized-admin";

    private static string NormalizeCategory(string? rawRole)
    {
        var r = (rawRole ?? string.Empty).Trim().ToUpperInvariant();
        if (r.Contains("ADMIN") || r.Contains("TECH")) return "ADMIN";
        if (r.Contains("INSTRUCT") || r.Contains("FACULT") || r.Contains("TEACH")) return "INSTRUCTOR";
        return string.Empty;
    }

    private async Task<string> GenerateNextIdAsync(string category, CancellationToken ct)
    {
        var year = DateTime.UtcNow.Year;
        var prefix = category == "ADMIN" ? $"ADM-{year}-" : $"FAC-{year}-";
        var existingIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        var conn = _db.Database.GetDbConnection();
        var shouldClose = conn.State != ConnectionState.Open;
        if (shouldClose) await conn.OpenAsync(ct);
        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT UPPER(institutional_id) FROM security.institutional_roster WHERE UPPER(institutional_id) LIKE @pfx
                UNION
                SELECT UPPER(""InstitutionalId"") FROM labtrack_schema.""Users"" WHERE ""InstitutionalId"" IS NOT NULL AND UPPER(""InstitutionalId"") LIKE @pfx;";
            var p = cmd.CreateParameter();
            p.ParameterName = "@pfx";
            p.Value = prefix + "%";
            cmd.Parameters.Add(p);

            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                if (!reader.IsDBNull(0)) existingIds.Add(reader.GetString(0));
            }
        }
        finally
        {
            if (shouldClose) await conn.CloseAsync();
        }

        var seq = 101;
        while (existingIds.Contains($"{prefix}{seq:D3}"))
        {
            seq++;
        }
        return $"{prefix}{seq:D3}";
    }

    private async Task<(bool Sent, string StatusMessage)> SendApprovalGmailAsync(
        string recipientEmail,
        string fullName,
        string institutionalId,
        string category,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(recipientEmail) || !recipientEmail.Contains('@'))
            return (false, "No valid recipient email provided.");

        var smtpHost = _config["EmailSettings:SmtpServer"] ?? "smtp.gmail.com";
        var smtpPort = int.TryParse(_config["EmailSettings:SmtpPort"], out var port) ? port : 587;
        var smtpUser = _config["EmailSettings:Username"] ?? Environment.GetEnvironmentVariable("GMAIL_USER") ?? string.Empty;
        var smtpPass = _config["EmailSettings:Password"] ?? Environment.GetEnvironmentVariable("GMAIL_APP_PASSWORD") ?? string.Empty;
        var senderEmail = !string.IsNullOrWhiteSpace(_config["EmailSettings:SenderEmail"]) ? (_config["EmailSettings:SenderEmail"] ?? string.Empty).Trim() : (!string.IsNullOrWhiteSpace(smtpUser) ? smtpUser : "labtrackanalassistedcomputerla@gmail.com");
        var senderName = _config["EmailSettings:SenderName"] ?? "JRMSU LabTrack Security";
        var frontendUrl = (_config["AppSettings:FrontendUrl"] ?? "http://localhost:3000").TrimEnd('/');

        if (string.IsNullOrWhiteSpace(smtpUser) || string.IsNullOrWhiteSpace(smtpPass))
        {
            _logger.LogWarning("Gmail SMTP not configured; skipped approval email for {Email}", recipientEmail);
            return (false, "Saved in PostgreSQL, but Gmail SMTP Username/App Password is not set in appsettings.json.");
        }

        var isAdmin = category == "ADMIN";
        var roleLabel = isAdmin ? "Admin / Laboratory Technician" : "Faculty / Instructor";
        var registerUrl = isAdmin ? $"{frontendUrl}/register/admin" : $"{frontendUrl}/register/instructor";

        var htmlBody = $@"
            <div style='font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:26px;border:1px solid #334155;border-radius:16px;background:#0f172a;color:#f8fafc;'>
                <div style='display:inline-block;padding:4px 12px;border-radius:999px;background:#10b98122;border:1px solid #10b981;color:#34d399;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;margin-bottom:12px;'>
                    Approved &amp; Verified Authority
                </div>
                <h2 style='margin:0 0 10px 0;color:#38bdf8;'>JRMSU LabTrack Account Authorization</h2>
                <p style='font-size:14px;color:#cbd5e1;line-height:1.6;'>Hello <strong>{WebUtility.HtmlEncode(fullName)}</strong>,</p>
                <p style='font-size:13px;color:#cbd5e1;line-height:1.6;'>
                    Your access to <strong>JRMSU LabTrack</strong> has been approved and verified by the System Administrator. You can now activate your account and create your own Password and 6-Digit Security PIN.
                </p>
                <div style='margin:18px 0;padding:16px 20px;background:#1e293b;border:1px solid #38bdf8;border-radius:12px;'>
                    <p style='margin:0 0 6px 0;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:1px;'>Official Institutional ID</p>
                    <p style='margin:0 0 12px 0;font-size:24px;font-weight:900;color:#ffffff;font-family:monospace;letter-spacing:2px;'>{WebUtility.HtmlEncode(institutionalId)}</p>
                    <p style='margin:0;font-size:12px;color:#cbd5e1;'><strong>Authorized Role:</strong> {roleLabel}</p>
                    <p style='margin:4px 0 0 0;font-size:12px;color:#cbd5e1;'><strong>Registered Email:</strong> {WebUtility.HtmlEncode(recipientEmail)}</p>
                </div>
                <div style='text-align:center;margin:22px 0;'>
                    <a href='{registerUrl}' style='display:inline-block;padding:12px 24px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:13px;'>
                        Activate Your Account Now
                    </a>
                </div>
                <p style='font-size:12px;color:#94a3b8;line-height:1.5;'>
                    <strong>Steps to activate:</strong><br/>
                    1. Open <a href='{registerUrl}' style='color:#38bdf8;'>{registerUrl}</a><br/>
                    2. Enter your Official ID (<strong>{WebUtility.HtmlEncode(institutionalId)}</strong>) and click <strong>Verify ID</strong>.<br/>
                    3. Set your Password and 6-Digit Security PIN, then sign in anytime.
                </p>
            </div>";

        try
        {
            using var mail = new MailMessage
            {
                From = new MailAddress(senderEmail, senderName),
                Subject = $"[JRMSU LabTrack] Approved: Your {roleLabel} ID ({institutionalId}) is Ready to Activate",
                Body = htmlBody,
                IsBodyHtml = true
            };
            mail.To.Add(recipientEmail);

            using var client = new SmtpClient(smtpHost, smtpPort)
            {
                Credentials = new NetworkCredential(smtpUser, smtpPass),
                EnableSsl = true,
                Timeout = 10000
            };

            // LABTRACK_EN_TEMPLATE_START
            mail.Subject = BuildApprovalEmailSubject(institutionalId, category);
            mail.IsBodyHtml = true;
            mail.Body = BuildApprovalEmailHtml(fullName, recipientEmail, institutionalId, category, frontendUrl);
            // LABTRACK_EN_TEMPLATE_END
            await client.SendMailAsync(mail, ct);
            _logger.LogInformation("Sent Gmail approval notification to {Email} for ID {InstitutionalId}", recipientEmail, institutionalId);
            return (true, $"Real Gmail notification sent to {recipientEmail}.");
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed sending Gmail approval notification to {Email}", recipientEmail);
            return (false, $"Saved in PostgreSQL, but Gmail send failed: {ex.Message}");
        }
    }
        // LABTRACK_EN_HELPER_START
        private static string BuildApprovalEmailSubject(string institutionalId, string roleCategory)
        {
            var cleanId = string.IsNullOrWhiteSpace(institutionalId) ? "PENDING" : institutionalId.Trim().ToUpperInvariant();
            var norm = (roleCategory ?? string.Empty).Trim().ToUpperInvariant();
            var roleLabel = (norm.Contains("INSTRUCTOR") || norm.Contains("FACULTY"))
                ? "Faculty / Instructor"
                : "Admin / Laboratory Technician";
            return $"JRMSU LabTrack | Approved: Activate Your {roleLabel} ID ({cleanId})";
        }

        private static string BuildApprovalEmailHtml(string fullName, string recipientEmail, string institutionalId, string roleCategory, string frontendUrl = "http://localhost:3000")
        {
            var cleanId = string.IsNullOrWhiteSpace(institutionalId) ? "PENDING" : institutionalId.Trim().ToUpperInvariant();
            var norm = (roleCategory ?? string.Empty).Trim().ToUpperInvariant();
            var isInstructor = norm.Contains("INSTRUCTOR") || norm.Contains("FACULTY");
            var roleLabel = isInstructor ? "Faculty / Instructor" : "Admin / Laboratory Technician";
            var portalName = isInstructor ? "Instructor Registration Portal" : "Admin &amp; Technician Registration Portal";
            var baseUrl = string.IsNullOrWhiteSpace(frontendUrl) ? "http://localhost:3000" : frontendUrl.TrimEnd((char)47);
            var registerUrl = isInstructor ? $"{baseUrl}/register/instructor" : $"{baseUrl}/register/admin";
            var safeName = WebUtility.HtmlEncode(string.IsNullOrWhiteSpace(fullName) ? "Authorized Personnel" : fullName.Trim());
            var safeEmail = WebUtility.HtmlEncode((recipientEmail ?? string.Empty).Trim());
            var safeId = WebUtility.HtmlEncode(cleanId);
            var safeUrl = WebUtility.HtmlEncode(registerUrl);

            var html = @"<!DOCTYPE html>
<html><body style=""margin:0;padding:0;background-color:#060b16;font-family:Segoe UI,Arial,Helvetica,sans-serif;"">
<div style=""display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;"">Your {{ROLE}} access (ID: {{ID}}) has been approved by the JRMSU LabTrack System Administrator. Activate your account now.</div>
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""background-color:#060b16;padding:28px 14px;""><tr><td align=""center"">
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""max-width:600px;background-color:#0f172a;border:1px solid #1e3a5f;border-top:3px solid #38bdf8;border-bottom:6px solid #020617;border-radius:18px;box-shadow:0 20px 45px rgba(0,0,0,0.55);overflow:hidden;"">
<tr><td style=""padding:24px 28px;background-color:#0c1b33;background-image:linear-gradient(135deg,#0c2240 0%,#0f172a 65%,#0a1e38 100%);border-bottom:1px solid #1e3a5f;"">
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0""><tr>
<td width=""54"" valign=""middle""><div style=""width:44px;height:44px;line-height:44px;text-align:center;background-color:#0284c7;background-image:linear-gradient(180deg,#38bdf8 0%,#0369a1 100%);border-top:1px solid #bae6fd;border-bottom:4px solid #0c4a6e;border-radius:12px;color:#ffffff;font-weight:900;font-size:17px;letter-spacing:1px;"">LT</div></td>
<td valign=""middle"" style=""padding-left:12px;""><div style=""color:#f8fafc;font-size:17px;font-weight:800;letter-spacing:0.6px;"">JRMSU LABTRACK</div><div style=""color:#7dd3fc;font-size:11px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;margin-top:2px;"">Laboratory Access &amp; Security System</div></td>
<td align=""right"" valign=""middle""><span style=""display:inline-block;padding:6px 12px;border-radius:999px;background-color:#064e3b;border:1px solid #10b981;border-bottom:3px solid #047857;color:#6ee7b7;font-size:10px;font-weight:800;letter-spacing:1px;text-transform:uppercase;"">Approved</span></td>
</tr></table></td></tr>
<tr><td style=""padding:28px;"">
<h1 style=""margin:0 0 10px 0;font-size:21px;font-weight:800;color:#ffffff;line-height:1.3;"">Official Account Authorization</h1>
<p style=""margin:0 0 14px 0;font-size:14px;color:#e2e8f0;line-height:1.6;"">Hello <strong style=""color:#ffffff;"">{{NAME}}</strong>,</p>
<p style=""margin:0 0 22px 0;font-size:13.5px;color:#cbd5e1;line-height:1.65;"">Your institutional access to <strong style=""color:#38bdf8;"">JRMSU LabTrack</strong> has been approved and verified by the System Administrator. You may now activate your <strong style=""color:#ffffff;"">{{ROLE}}</strong> account and set up your personal Password and 6-Digit Security PIN.</p>
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""background-color:#132038;border:1px solid #2563eb;border-top:2px solid #38bdf8;border-bottom:5px solid #081226;border-radius:14px;margin-bottom:24px;"">
<tr><td style=""padding:20px 22px;"">
<div style=""font-size:10px;font-weight:800;color:#7dd3fc;letter-spacing:1.6px;text-transform:uppercase;margin-bottom:6px;"">Official Institutional ID</div>
<div style=""font-family:Consolas,Courier New,monospace;font-size:26px;font-weight:900;color:#ffffff;letter-spacing:2.5px;margin-bottom:16px;padding-bottom:14px;border-bottom:1px solid #1e3a5f;"">{{ID}}</div>
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""font-size:12.5px;line-height:1.7;"">
<tr><td width=""135"" style=""color:#94a3b8;font-weight:600;"">Authorized Role</td><td style=""color:#f8fafc;font-weight:700;"">{{ROLE}}</td></tr>
<tr><td style=""color:#94a3b8;font-weight:600;"">Registered Email</td><td style=""color:#e2e8f0;"">{{EMAIL}}</td></tr>
<tr><td style=""color:#94a3b8;font-weight:600;"">Assigned Portal</td><td style=""color:#7dd3fc;font-weight:600;"">{{PORTAL}}</td></tr>
</table></td></tr></table>
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""margin-bottom:24px;""><tr><td align=""center"">
<a href=""{{URL}}"" style=""display:inline-block;padding:14px 32px;background-color:#2563eb;background-image:linear-gradient(180deg,#3b82f6 0%,#1d4ed8 100%);border-top:1px solid #93c5fd;border-bottom:4px solid #1e3a8a;border-radius:12px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:800;letter-spacing:0.4px;"">Activate Your Account Now</a>
</td></tr></table>
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""background-color:#0b1220;border:1px solid #1e293b;border-bottom:3px solid #020617;border-radius:12px;"">
<tr><td style=""padding:16px 18px;font-size:12.5px;color:#cbd5e1;line-height:1.7;"">
<div style=""font-size:11px;font-weight:800;color:#38bdf8;letter-spacing:1.2px;text-transform:uppercase;margin-bottom:8px;"">How to Complete Activation</div>
<div><strong style=""color:#ffffff;"">1.</strong> Open the {{PORTAL}} at <a href=""{{URL}}"" style=""color:#38bdf8;text-decoration:underline;"">{{URL}}</a>.</div>
<div><strong style=""color:#ffffff;"">2.</strong> Enter your Official ID (<strong style=""color:#ffffff;"">{{ID}}</strong>) and click <strong style=""color:#ffffff;"">Verify ID</strong>.</div>
<div><strong style=""color:#ffffff;"">3.</strong> Set your personal <strong style=""color:#ffffff;"">Password</strong> and <strong style=""color:#ffffff;"">6-Digit Security PIN</strong>, then sign in anytime.</div>
</td></tr></table>
</td></tr>
<tr><td style=""padding:16px 28px;background-color:#09101f;border-top:1px solid #1e293b;text-align:center;"">
<div style=""font-size:11px;color:#94a3b8;font-weight:700;"">Jose Rizal Memorial State University &bull; JRMSU LabTrack Security</div>
<div style=""font-size:10.5px;color:#64748b;margin-top:4px;"">Official automated security notification. Never share your Password or 6-Digit Security PIN.</div>
</td></tr></table></td></tr></table></body></html>";

            return html
                .Replace("{{NAME}}", safeName)
                .Replace("{{EMAIL}}", safeEmail)
                .Replace("{{ID}}", safeId)
                .Replace("{{ROLE}}", roleLabel)
                .Replace("{{PORTAL}}", portalName)
                .Replace("{{URL}}", safeUrl);
        }
        // LABTRACK_EN_HELPER_END



    private async Task LogAuditSafeAsync(string eventType, string severity, string detailsJson, CancellationToken ct)
    {
        try
        {
            var conn = _db.Database.GetDbConnection();
            var shouldClose = conn.State != ConnectionState.Open;
            if (shouldClose) await conn.OpenAsync(ct);
            try
            {
                await using var cmd = conn.CreateCommand();
                cmd.CommandText = "CALL security.sp_log_security_event(NULL, @actor, @evt, @sev, @ip, CAST(@details AS jsonb));";
                var p1 = cmd.CreateParameter(); p1.ParameterName = "@actor"; p1.Value = CurrentActor; cmd.Parameters.Add(p1);
                var p2 = cmd.CreateParameter(); p2.ParameterName = "@evt"; p2.Value = eventType; cmd.Parameters.Add(p2);
                var p3 = cmd.CreateParameter(); p3.ParameterName = "@sev"; p3.Value = severity; cmd.Parameters.Add(p3);
                var p4 = cmd.CreateParameter(); p4.ParameterName = "@ip"; p4.Value = HttpContext?.Connection?.RemoteIpAddress?.ToString() ?? "unknown"; cmd.Parameters.Add(p4);
                var p5 = cmd.CreateParameter(); p5.ParameterName = "@details"; p5.Value = detailsJson; cmd.Parameters.Add(p5);
                await cmd.ExecuteNonQueryAsync(ct);
            }
            finally
            {
                if (shouldClose) await conn.CloseAsync();
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Non-fatal audit log warning for {EventType}", eventType);
        }
    }

    [HttpGet]
    public async Task<ActionResult<ApiResponse<object>>> GetRoster(
        [FromQuery] string? category = null,
        [FromQuery] string? search = null,
        CancellationToken cancellationToken = default)
    {
        var items = new List<object>();
        var catFilter = string.IsNullOrWhiteSpace(category) || category.Equals("ALL", StringComparison.OrdinalIgnoreCase)
            ? string.Empty
            : NormalizeCategory(category);
        var searchFilter = string.IsNullOrWhiteSpace(search) ? string.Empty : search.Trim();

        var conn = _db.Database.GetDbConnection();
        var shouldClose = conn.State != ConnectionState.Open;
        if (shouldClose) await conn.OpenAsync(cancellationToken);
        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                SELECT institutional_id, first_name, last_name, email, user_category, department,
                       is_active, is_claimed, claimed_user_id, created_at_utc, updated_at_utc
                FROM security.institutional_roster
                WHERE UPPER(user_category) IN ('ADMIN', 'INSTRUCTOR')
                  AND (@cat = '' OR UPPER(user_category) = @cat)
                  AND (@q = '' OR institutional_id ILIKE '%' || @q || '%'
                       OR first_name ILIKE '%' || @q || '%'
                       OR last_name ILIKE '%' || @q || '%'
                       OR email ILIKE '%' || @q || '%')
                ORDER BY user_category, is_claimed, institutional_id;";

            var p1 = cmd.CreateParameter(); p1.ParameterName = "@cat"; p1.Value = catFilter; cmd.Parameters.Add(p1);
            var p2 = cmd.CreateParameter(); p2.ParameterName = "@q"; p2.Value = searchFilter; cmd.Parameters.Add(p2);

            await using var r = await cmd.ExecuteReaderAsync(cancellationToken);
            while (await r.ReadAsync(cancellationToken))
            {
                items.Add(new
                {
                    institutionalId = r.GetString(0),
                    firstName = r.GetString(1),
                    lastName = r.GetString(2),
                    fullName = $"{r.GetString(1)} {r.GetString(2)}".Trim(),
                    email = r.GetString(3),
                    userCategory = r.GetString(4),
                    department = r.GetString(5),
                    isActive = r.GetBoolean(6),
                    isClaimed = r.GetBoolean(7),
                    claimedUserId = r.IsDBNull(8) ? (Guid?)null : r.GetGuid(8),
                    createdAtUtc = r.GetDateTime(9),
                    updatedAtUtc = r.GetDateTime(10)
                });
            }
        }
        finally
        {
            if (shouldClose) await conn.CloseAsync();
        }

        return Ok(ApiResponse<object>.Ok(new { total = items.Count, items }));
    }

    [HttpPost]
    public async Task<ActionResult<ApiResponse<object>>> UpsertRosterEntry(
        [FromBody] RosterUpsertDto dto,
        CancellationToken cancellationToken)
    {
        var cat = NormalizeCategory(dto.UserCategory);
        if (string.IsNullOrEmpty(cat))
            return BadRequest(ApiResponse<object>.Fail("INVALID_CATEGORY", "Authority role must be Admin / Technician or Instructor."));

        if (string.IsNullOrWhiteSpace(dto.FirstName) || string.IsNullOrWhiteSpace(dto.LastName))
            return BadRequest(ApiResponse<object>.Fail("INVALID_ROSTER_ENTRY", "First Name and Last Name are required."));

        var email = (dto.Email ?? string.Empty).Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(email) || !email.Contains('@'))
            return BadRequest(ApiResponse<object>.Fail("INVALID_EMAIL", "A valid Gmail address is required so the approval notification can be delivered."));

        var id = string.IsNullOrWhiteSpace(dto.InstitutionalId)
            ? await GenerateNextIdAsync(cat, cancellationToken)
            : dto.InstitutionalId.Trim().ToUpperInvariant();

        var dept = string.IsNullOrWhiteSpace(dto.Department)
            ? (cat == "ADMIN" ? "Laboratory Operations" : "College of Computing Studies")
            : dto.Department.Trim();

        var conn = _db.Database.GetDbConnection();
        var shouldClose = conn.State != ConnectionState.Open;
        if (shouldClose) await conn.OpenAsync(cancellationToken);
        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO security.institutional_roster (institutional_id, first_name, last_name, email, user_category, department, is_active, is_claimed)
                VALUES (@id, @fn, @ln, @em, @cat, @dept, TRUE, FALSE)
                ON CONFLICT (institutional_id) DO UPDATE SET
                    first_name = EXCLUDED.first_name,
                    last_name = EXCLUDED.last_name,
                    email = EXCLUDED.email,
                    user_category = EXCLUDED.user_category,
                    department = EXCLUDED.department,
                    is_active = TRUE,
                    updated_at_utc = NOW();";
            var p1 = cmd.CreateParameter(); p1.ParameterName = "@id"; p1.Value = id; cmd.Parameters.Add(p1);
            var p2 = cmd.CreateParameter(); p2.ParameterName = "@fn"; p2.Value = dto.FirstName.Trim(); cmd.Parameters.Add(p2);
            var p3 = cmd.CreateParameter(); p3.ParameterName = "@ln"; p3.Value = dto.LastName.Trim(); cmd.Parameters.Add(p3);
            var p4 = cmd.CreateParameter(); p4.ParameterName = "@em"; p4.Value = email; cmd.Parameters.Add(p4);
            var p5 = cmd.CreateParameter(); p5.ParameterName = "@cat"; p5.Value = cat; cmd.Parameters.Add(p5);
            var p6 = cmd.CreateParameter(); p6.ParameterName = "@dept"; p6.Value = dept; cmd.Parameters.Add(p6);
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }
        finally
        {
            if (shouldClose) await conn.CloseAsync();
        }

        var fullName = $"{dto.FirstName.Trim()} {dto.LastName.Trim()}".Trim();
        var (emailSent, emailMessage) = await SendApprovalGmailAsync(email, fullName, id, cat, cancellationToken);

        await LogAuditSafeAsync(
            "ADMIN_ACCOUNT_PROVISIONED",
            "INFO",
            $"{{\"institutional_id\":\"{id}\",\"category\":\"{cat}\",\"email\":\"{email}\",\"gmail_sent\":{emailSent.ToString().ToLowerInvariant()}}}",
            cancellationToken);

        return Ok(ApiResponse<object>.Ok(new
        {
            institutionalId = id,
            fullName,
            email,
            userCategory = cat,
            status = "VERIFIED_APPROVED",
            emailSent,
            emailMessage
        }));
    }

    [HttpPost("provision-admin")]
    public async Task<ActionResult<ApiResponse<object>>> ProvisionAuthorizedAccount(
        [FromBody] ProvisionAuthorityRequestDto request,
        CancellationToken cancellationToken)
    {
        var cat = NormalizeCategory(request.Role);
        if (string.IsNullOrEmpty(cat))
            return BadRequest(ApiResponse<object>.Fail("INVALID_ROLE", "Authority Role must be Admin / Technician or Instructor."));

        if (string.IsNullOrWhiteSpace(request.FirstName) || string.IsNullOrWhiteSpace(request.LastName))
            return BadRequest(ApiResponse<object>.Fail("INVALID_NAME", "First Name and Last Name are required."));

        var email = (request.Email ?? string.Empty).Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(email) || !email.Contains('@'))
            return BadRequest(ApiResponse<object>.Fail("INVALID_EMAIL", "A valid Gmail address is required."));

        var id = string.IsNullOrWhiteSpace(request.InstitutionalId)
            ? await GenerateNextIdAsync(cat, cancellationToken)
            : request.InstitutionalId.Trim().ToUpperInvariant();

        var dept = cat == "ADMIN" ? "Laboratory Operations" : "College of Computing Studies";

        var conn = _db.Database.GetDbConnection();
        var shouldClose = conn.State != ConnectionState.Open;
        if (shouldClose) await conn.OpenAsync(cancellationToken);
        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO security.institutional_roster (institutional_id, first_name, last_name, email, user_category, department, is_active, is_claimed)
                VALUES (@id, @fn, @ln, @em, @cat, @dept, TRUE, FALSE)
                ON CONFLICT (institutional_id) DO UPDATE SET
                    first_name = EXCLUDED.first_name,
                    last_name = EXCLUDED.last_name,
                    email = EXCLUDED.email,
                    user_category = EXCLUDED.user_category,
                    department = EXCLUDED.department,
                    is_active = TRUE,
                    updated_at_utc = NOW();";
            var p1 = cmd.CreateParameter(); p1.ParameterName = "@id"; p1.Value = id; cmd.Parameters.Add(p1);
            var p2 = cmd.CreateParameter(); p2.ParameterName = "@fn"; p2.Value = request.FirstName.Trim(); cmd.Parameters.Add(p2);
            var p3 = cmd.CreateParameter(); p3.ParameterName = "@ln"; p3.Value = request.LastName.Trim(); cmd.Parameters.Add(p3);
            var p4 = cmd.CreateParameter(); p4.ParameterName = "@em"; p4.Value = email; cmd.Parameters.Add(p4);
            var p5 = cmd.CreateParameter(); p5.ParameterName = "@cat"; p5.Value = cat; cmd.Parameters.Add(p5);
            var p6 = cmd.CreateParameter(); p6.ParameterName = "@dept"; p6.Value = dept; cmd.Parameters.Add(p6);
            await cmd.ExecuteNonQueryAsync(cancellationToken);
        }
        finally
        {
            if (shouldClose) await conn.CloseAsync();
        }

        var fullName = $"{request.FirstName.Trim()} {request.LastName.Trim()}".Trim();
        var (emailSent, emailMessage) = await SendApprovalGmailAsync(email, fullName, id, cat, cancellationToken);

        await LogAuditSafeAsync(
            "ADMIN_ACCOUNT_PROVISIONED",
            "HIGH",
            $"{{\"institutional_id\":\"{id}\",\"category\":\"{cat}\",\"email\":\"{email}\",\"provisioned_by\":\"{CurrentActor}\",\"gmail_sent\":{emailSent.ToString().ToLowerInvariant()}}}",
            cancellationToken);

        return Ok(ApiResponse<object>.Ok(new
        {
            institutionalId = id,
            fullName,
            email,
            role = cat == "ADMIN" ? "ADMIN_TECHNICIAN" : "INSTRUCTOR",
            userCategory = cat,
            provisionedBy = CurrentActor,
            emailSent,
            emailMessage
        }));
    }

    [HttpPost("bulk-import")]
    public async Task<ActionResult<ApiResponse<object>>> BulkImportRoster(
        [FromBody] BulkRosterImportDto payload,
        CancellationToken cancellationToken)
    {
        if (payload?.Records is null || payload.Records.Count == 0)
            return BadRequest(ApiResponse<object>.Fail("EMPTY_IMPORT", "Provide at least one ADMIN or INSTRUCTOR record to import."));

        var imported = 0;
        var skipped = 0;
        var emailsSent = 0;
        var savedTargets = new List<(string Email, string FullName, string Id, string Cat)>();

        var conn = _db.Database.GetDbConnection();
        var shouldClose = conn.State != ConnectionState.Open;
        if (shouldClose) await conn.OpenAsync(cancellationToken);
        try
        {
            await using var tx = await conn.BeginTransactionAsync(cancellationToken);
            foreach (var dto in payload.Records)
            {
                var cat = NormalizeCategory(dto.UserCategory);
                var id = (dto.InstitutionalId ?? string.Empty).Trim().ToUpperInvariant();
                if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(dto.FirstName) || string.IsNullOrEmpty(cat))
                {
                    skipped++;
                    continue;
                }

                var email = string.IsNullOrWhiteSpace(dto.Email) ? $"{id.ToLowerInvariant()}@jrmsu.edu.ph" : dto.Email.Trim().ToLowerInvariant();
                var dept = string.IsNullOrWhiteSpace(dto.Department)
                    ? (cat == "ADMIN" ? "Laboratory Operations" : "College of Computing Studies")
                    : dto.Department.Trim();

                await using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = @"
                    INSERT INTO security.institutional_roster (institutional_id, first_name, last_name, email, user_category, department, is_active, is_claimed)
                    VALUES (@id, @fn, @ln, @em, @cat, @dept, TRUE, FALSE)
                    ON CONFLICT (institutional_id) DO UPDATE SET
                        first_name = EXCLUDED.first_name,
                        last_name = EXCLUDED.last_name,
                        email = EXCLUDED.email,
                        user_category = EXCLUDED.user_category,
                        department = EXCLUDED.department,
                        is_active = TRUE,
                        updated_at_utc = NOW();";
                var p1 = cmd.CreateParameter(); p1.ParameterName = "@id"; p1.Value = id; cmd.Parameters.Add(p1);
                var p2 = cmd.CreateParameter(); p2.ParameterName = "@fn"; p2.Value = dto.FirstName.Trim(); cmd.Parameters.Add(p2);
                var p3 = cmd.CreateParameter(); p3.ParameterName = "@ln"; p3.Value = (dto.LastName ?? "").Trim(); cmd.Parameters.Add(p3);
                var p4 = cmd.CreateParameter(); p4.ParameterName = "@em"; p4.Value = email; cmd.Parameters.Add(p4);
                var p5 = cmd.CreateParameter(); p5.ParameterName = "@cat"; p5.Value = cat; cmd.Parameters.Add(p5);
                var p6 = cmd.CreateParameter(); p6.ParameterName = "@dept"; p6.Value = dept; cmd.Parameters.Add(p6);
                await cmd.ExecuteNonQueryAsync(cancellationToken);

                imported++;
                if (email.Contains('@'))
                {
                    savedTargets.Add((email, $"{dto.FirstName.Trim()} {(dto.LastName ?? "").Trim()}".Trim(), id, cat));
                }
            }
            await tx.CommitAsync(cancellationToken);
        }
        finally
        {
            if (shouldClose) await conn.CloseAsync();
        }

        foreach (var target in savedTargets.Take(15))
        {
            var (sent, _) = await SendApprovalGmailAsync(target.Email, target.FullName, target.Id, target.Cat, cancellationToken);
            if (sent) emailsSent++;
        }

        return Ok(ApiResponse<object>.Ok(new { imported, skipped, emailsSent, actor = CurrentActor }));
    }

    [HttpDelete("{institutionalId}")]
    public async Task<ActionResult<ApiResponse<object>>> DeactivateRosterEntry(
        string institutionalId,
        CancellationToken cancellationToken)
    {
        var id = (institutionalId ?? string.Empty).Trim().ToUpperInvariant();
        var conn = _db.Database.GetDbConnection();
        var shouldClose = conn.State != ConnectionState.Open;
        if (shouldClose) await conn.OpenAsync(cancellationToken);
        try
        {
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE security.institutional_roster SET is_active = FALSE, updated_at_utc = NOW() WHERE UPPER(institutional_id) = @id;";
            var p1 = cmd.CreateParameter(); p1.ParameterName = "@id"; p1.Value = id; cmd.Parameters.Add(p1);
            var rows = await cmd.ExecuteNonQueryAsync(cancellationToken);
            if (rows == 0)
                return NotFound(ApiResponse<object>.Fail("ROSTER_NOT_FOUND", $"Roster ID '{id}' was not found."));
        }
        finally
        {
            if (shouldClose) await conn.CloseAsync();
        }
        return Ok(ApiResponse<object>.Ok(new { institutionalId = id, isActive = false }));
    }
}