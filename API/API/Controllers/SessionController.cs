using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Attributes;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class SessionController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public SessionController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        [RequirePermission("READ_SESSION")]
        public async Task<ActionResult<object>> GetSessions(
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string search = "",
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null)
        {
            try
            {
                var query = _context.Sessions.AsNoTracking();

                if (isActive.HasValue)
                    query = query.Where(s => s.IsActive == isActive.Value);

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var searchLower = search.ToLower();
                    query = query.Where(s => s.SessionName.ToLower().Contains(searchLower));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("sessionName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.SessionName) : query.OrderBy(s => s.SessionName);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.IsActive) : query.OrderBy(s => s.IsActive);
                    else if (sortField.Equals("createdAt", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.CreatedAt) : query.OrderBy(s => s.CreatedAt);
                    else
                        query = query.OrderByDescending(s => s.SessionId);
                }
                else
                {
                    query = query.OrderByDescending(s => s.SessionId);
                }

                var projection = query.Select(s => new
                {
                    sessionId = s.SessionId,
                    sessionName = s.SessionName,
                    isActive = s.IsActive,
                    createdAt = s.CreatedAt
                });

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                var sessions = await projection
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = sessions,
                    totalCount = totalCount,
                    page = page,
                    pageSize = pageSize,
                    totalPages = totalPages
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<Session>> GetSession(int id)
        {
            try
            {
                var session = await _context.Sessions
                    .Include(s => s.Projects)
                    .FirstOrDefaultAsync(s => s.SessionId == id);

                if (session == null)
                    return NotFound(new { success = false, message = "Session not found" });

                return Ok(session);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("CREATE_SESSION")]
        public async Task<ActionResult<Session>> CreateSession([FromBody] SessionDto sessionDto)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(sessionDto.SessionName))
                    return BadRequest(new { success = false, message = "Session name is required" });

                if (!TryNormalizeYearRange(sessionDto.SessionName, out string normalizedName, out string? rangeError))
                    return BadRequest(new { success = false, message = rangeError });

                var duplicate = await _context.Sessions
                    .AnyAsync(s => s.SessionName.ToLower() == normalizedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Session '{normalizedName}' already exists" });

                var session = new Session
                {
                    SessionName = normalizedName,
                    IsActive = sessionDto.IsActive,
                    CreatedAt = DateTime.UtcNow
                };

                await using var tx = await _context.Database.BeginTransactionAsync();

                // Deactivate all other sessions since only one can be active at a time
                if (session.IsActive)
                {
                    var activeSessions = await _context.Sessions
                        .AsTracking()
                        .Where(s => s.IsActive)
                        .ToListAsync();
                    foreach (var activeSession in activeSessions)
                    {
                        activeSession.IsActive = false;
                    }
                    if (activeSessions.Count > 0)
                    {
                        _context.Sessions.UpdateRange(activeSessions);
                    }
                }

                _context.Sessions.Add(session);
                await _context.SaveChangesAsync();
                await tx.CommitAsync();

                return CreatedAtAction(nameof(GetSession), new { id = session.SessionId }, session);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_SESSION")]
        public async Task<IActionResult> UpdateSession(int id, [FromBody] SessionDto sessionDto)
        {
            try
            {
                var session = await _context.Sessions.FindAsync(id);
                if (session == null)
                    return NotFound(new { success = false, message = "Session not found" });

                if (string.IsNullOrWhiteSpace(sessionDto.SessionName))
                    return BadRequest(new { success = false, message = "Session name is required" });

                if (!TryNormalizeYearRange(sessionDto.SessionName, out string normalizedName, out string? rangeError))
                    return BadRequest(new { success = false, message = rangeError });

                var duplicate = await _context.Sessions
                    .AnyAsync(s => s.SessionId != id && s.SessionName.ToLower() == normalizedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Session '{normalizedName}' already exists" });

                await using var tx = await _context.Database.BeginTransactionAsync();

                session.SessionName = normalizedName;

                if (sessionDto.IsActive)
                {
                    // Only one session can be active at a time — deactivate all other active sessions
                    var otherActiveSessions = await _context.Sessions
                        .AsTracking()
                        .Where(s => s.IsActive && s.SessionId != id)
                        .ToListAsync();
                    foreach (var activeSession in otherActiveSessions)
                    {
                        activeSession.IsActive = false;
                    }
                    if (otherActiveSessions.Count > 0)
                    {
                        _context.Sessions.UpdateRange(otherActiveSessions);
                    }
                }

                session.IsActive = sessionDto.IsActive;

                _context.Sessions.Update(session);
                await _context.SaveChangesAsync();
                await tx.CommitAsync();

                return Ok(new { success = true, message = "Session updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_SESSION")]
        public async Task<IActionResult> BulkImportSessions([FromBody] SessionBulkImportDto dto)
        {
            try
            {
                if (dto?.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                var existingNames = (await _context.Sessions.Select(s => s.SessionName).ToListAsync())
                    .Select(n => n.Trim().ToLower())
                    .ToHashSet();

                var batchNames = new HashSet<string>();
                var toAdd = new List<Session>();
                var errors = new List<string>();
                Session? lastActive = null;

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    string rawName = !string.IsNullOrWhiteSpace(item.SessionName)
                        ? item.SessionName.Trim()
                        : (item.FromYear.HasValue && item.ToYear.HasValue ? $"{item.FromYear.Value}-{item.ToYear.Value}" : "");

                    if (!TryNormalizeYearRange(rawName, out string normalizedName, out string? rangeError))
                    {
                        errors.Add($"Row {rowNo}: {rangeError}");
                        continue;
                    }

                    var key = normalizedName.ToLower();
                    if (existingNames.Contains(key) || batchNames.Contains(key))
                    {
                        errors.Add($"Row {rowNo}: Session '{normalizedName}' already exists.");
                        continue;
                    }

                    bool wantsActive = item.IsActive ?? false;
                    if (wantsActive && lastActive != null)
                    {
                        errors.Add($"Row {rowNo}: Only one session can be active at a time ('{lastActive.SessionName}' is already marked active in this file).");
                        continue;
                    }

                    batchNames.Add(key);
                    var session = new Session
                    {
                        SessionName = normalizedName,
                        IsActive = wantsActive,
                        CreatedAt = DateTime.UtcNow
                    };
                    if (session.IsActive) lastActive = session;
                    toAdd.Add(session);
                }

                if (toAdd.Count > 0)
                {
                    await using var tx = await _context.Database.BeginTransactionAsync();
                    if (lastActive != null)
                    {
                        var existingActive = await _context.Sessions
                            .AsTracking()
                            .Where(s => s.IsActive)
                            .ToListAsync();
                        foreach (var s in existingActive) s.IsActive = false;
                        if (existingActive.Count > 0)
                        {
                            _context.Sessions.UpdateRange(existingActive);
                        }
                    }

                    _context.Sessions.AddRange(toAdd);
                    await _context.SaveChangesAsync();
                    await tx.CommitAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = toAdd.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {toAdd.Count} sessions. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing sessions." });
            }
        }

        private static bool TryNormalizeYearRange(string raw, out string normalized, out string? error)
        {
            normalized = string.Empty;
            error = null;
            if (string.IsNullOrWhiteSpace(raw))
            {
                error = "Session year range (e.g. 2025-2026) is required.";
                return false;
            }

            var match = System.Text.RegularExpressions.Regex.Match(raw.Trim(), @"^(\d{4})\s*-\s*(\d{4})$");
            if (!match.Success)
            {
                error = $"Invalid session format '{raw}'. Expected hyphen-separated years (YYYY-YYYY, e.g. 2025-2026).";
                return false;
            }

            int fromYear = int.Parse(match.Groups[1].Value);
            int toYear = int.Parse(match.Groups[2].Value);
            if (fromYear < 1900 || toYear > 2100 || toYear < fromYear)
            {
                error = $"Invalid year range '{fromYear}-{toYear}'. 'To Year' must be greater than or equal to 'From Year'.";
                return false;
            }

            normalized = $"{fromYear}-{toYear}";
            return true;
        }

        [HttpGet("{id}/projects")]
        public async Task<ActionResult<IEnumerable<Project>>> GetSessionProjects(int id)
        {
            try
            {
                var projects = await _context.Projects
                    .Where(p => p.SessionId == id && p.IsActive)
                    .Include(p => p.ProjectPapers)
                        .ThenInclude(pp => pp.Paper)
                    .OrderBy(p => p.ProjectName)
                    .ToListAsync();

                return Ok(projects);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }
}
