using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Services;
using API.Attributes;
using Microsoft.Extensions.Caching.Distributed;
using System.Text.Json;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class MarkingController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IDistributedCache _cache;
        private readonly IScriptSecurityService _scriptSecurityService;

        public MarkingController(ApplicationDbContext context, IDistributedCache cache, IScriptSecurityService scriptSecurityService)
        {
            _context = context;
            _cache = cache;
            _scriptSecurityService = scriptSecurityService;
        }

        [HttpPost]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<ActionResult<MarkingDto>> CreateMarking([FromBody] SubmitMarkingRequest request)
        {
            try
            {
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int authenticatedExaminerId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                // Enforce examiner from authenticated claims
                request.ExaminerId = authenticatedExaminerId;

                // Verify allocation exists
                var allocation = await _context.Allocations
                    .Include(a => a.Script)
                        .ThenInclude(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .FirstOrDefaultAsync(a => a.AllocationId == request.AllocationId);

                if (allocation == null)
                    return BadRequest(new { success = false, message = "Allocation not found" });

                if (allocation.ExaminerId != authenticatedExaminerId)
                    return StatusCode(403, new { success = false, message = "Allocation not assigned to you." });

                var timePerCopy = await GetTimePerCopyMinutesForScriptAsync(allocation.ScriptId);

                decimal maxMarks = allocation.Script?.ProjectPaper?.Paper?.MaxMarks ?? 100;
                if (maxMarks <= 0) maxMarks = 100;

                // Load ALL markings for this ScriptId + ExaminerId combination
                var allMarkingsForScript = await _context.Markings
                    .Where(m => m.ScriptId == allocation.ScriptId && m.ExaminerId == request.ExaminerId)
                    .OrderByDescending(m => m.Status == MarkingStatus.submitted) // submitted first
                    .ThenByDescending(m => m.UpdatedAt)
                    .ToListAsync();

                if (allMarkingsForScript.Any())
                {
                    // Keep the most relevant one (submitted > latest updated draft)
                    var existingMarking = allMarkingsForScript.First();

                    // Remove any extra duplicate draft rows for this script+examiner
                    var duplicateDrafts = allMarkingsForScript
                        .Skip(1)
                        .Where(m => m.Status == MarkingStatus.draft)
                        .ToList();
                    if (duplicateDrafts.Any())
                    {
                        _context.Markings.RemoveRange(duplicateDrafts);
                        await _context.SaveChangesAsync();
                    }

                    // Reset active session checkpoint when resuming a non-submitted marking
                    if (existingMarking.Status != MarkingStatus.submitted && allocation.AssignmentStatus)
                    {
                        allocation.StartedAt = DateTime.UtcNow;
                        await _context.SaveChangesAsync();
                    }

                    // Return existing without modifying marks (examiner resumes active timer from saved seconds)
                    var existingMarkingDto = new MarkingDto
                    {
                        Id = existingMarking.Id,
                        ScriptId = existingMarking.ScriptId,
                        ExaminerId = existingMarking.ExaminerId,
                        AllocationId = existingMarking.AllocationId,
                        TotalMarks = existingMarking.TotalMarks,
                        Percentage = existingMarking.Percentage,
                        Remarks = existingMarking.Remarks,
                        Status = existingMarking.Status,
                        StartedAt = existingMarking.StartedAt,
                        TimePerCopyMinutes = timePerCopy,
                        ActiveSecondsSpent = allocation.TimeTakenSeconds,
                        ProjectId = existingMarking.ProjectId
                    };
                    return Ok(existingMarkingDto);
                }

                allocation.StartedAt = DateTime.UtcNow;

                var marking = new Marking
                {
                    ScriptId = allocation.ScriptId,
                    ExaminerId = request.ExaminerId,
                    AllocationId = request.AllocationId,
                    ProjectId = allocation.ProjectId ?? allocation.Script?.ProjectId ?? allocation.Script?.ProjectPaper?.ProjectId,
                    TotalMarks = Math.Round(request.TotalMarks, 2),
                    Percentage = Math.Round((request.TotalMarks / maxMarks) * 100, 2),
                    Remarks = request.Remarks ?? "",
                    Status = MarkingStatus.draft,
                    StartedAt = DateTime.UtcNow,
                    EvaluatedPdfUrl = "" // Avoid Column 'EvaluatedPdfUrl' cannot be null error
                };

                try
                {
                    _context.Markings.Add(marking);
                    await _context.SaveChangesAsync();
                }
                catch (DbUpdateException)
                {
                    // Concurrency safeguard: existing marking inserted simultaneously, fetch and return it
                    _context.ChangeTracker.Clear();
                    var concurrentMarking = await _context.Markings
                        .FirstOrDefaultAsync(m => m.ScriptId == allocation.ScriptId && m.ExaminerId == request.ExaminerId);

                    if (concurrentMarking != null)
                    {
                        return Ok(new MarkingDto
                        {
                            Id = concurrentMarking.Id,
                            ScriptId = concurrentMarking.ScriptId,
                            ExaminerId = concurrentMarking.ExaminerId,
                            AllocationId = concurrentMarking.AllocationId,
                            TotalMarks = concurrentMarking.TotalMarks,
                            Percentage = concurrentMarking.Percentage,
                            Remarks = concurrentMarking.Remarks,
                            Status = concurrentMarking.Status,
                            StartedAt = concurrentMarking.StartedAt,
                            TimePerCopyMinutes = timePerCopy,
                            ActiveSecondsSpent = allocation.TimeTakenSeconds
                        });
                    }
                    throw;
                }

                var markingDto = new MarkingDto
                {
                    Id = marking.Id,
                    ScriptId = marking.ScriptId,
                    ExaminerId = marking.ExaminerId,
                    AllocationId = marking.AllocationId,
                    TotalMarks = marking.TotalMarks,
                    Percentage = marking.Percentage,
                    Remarks = marking.Remarks,
                    Status = marking.Status,
                    StartedAt = marking.StartedAt,
                    TimePerCopyMinutes = timePerCopy,
                    ActiveSecondsSpent = allocation.TimeTakenSeconds
                };

                return CreatedAtAction(nameof(GetMarking), new { id = marking.Id }, markingDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<MarkingDto>> GetMarking(int id)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewMarkingAsync(User, id);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var marking = await _context.Markings
                    .Include(m => m.Script)
                    .Include(m => m.Examiner)
                    .Include(m => m.Allocation)
                    .FirstOrDefaultAsync(m => m.Id == id);

                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                var timePerCopy = await GetTimePerCopyMinutesForScriptAsync(marking.ScriptId);

                var markingDto = new MarkingDto
                {
                    Id = marking.Id,
                    ScriptId = marking.ScriptId,
                    ExaminerId = marking.ExaminerId,
                    AllocationId = marking.AllocationId,
                    TotalMarks = marking.TotalMarks,
                    Percentage = marking.Percentage,
                    Remarks = marking.Remarks,
                    Status = marking.Status,
                    StartedAt = marking.StartedAt,
                    SubmittedAt = marking.SubmittedAt,
                    TimePerCopyMinutes = timePerCopy,
                    ActiveSecondsSpent = marking.Allocation?.TimeTakenSeconds ?? 0
                };

                return Ok(markingDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("{markingId}/active-time")]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<IActionResult> SyncActiveMarkingTime(int markingId, [FromBody] ActiveTimeHeartbeatRequest request)
        {
            try
            {
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int authenticatedExaminerId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var marking = await _context.Markings
                    .AsTracking()
                    .Include(m => m.Allocation)
                    .FirstOrDefaultAsync(m => m.Id == markingId);

                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                if (marking.ExaminerId != authenticatedExaminerId)
                    return StatusCode(403, new { success = false, message = "You can only update time for your own markings." });

                if (marking.Status == MarkingStatus.submitted)
                    return Ok(new { success = true, activeSecondsSpent = marking.Allocation?.TimeTakenSeconds ?? 0 });

                var allocation = marking.Allocation;
                if (allocation == null || !allocation.AssignmentStatus)
                    return StatusCode(403, new { success = false, message = "Allocation is no longer active." });

                var activeSeconds = await SyncAllocationTimeAsync(allocation, request?.ElapsedSeconds ?? 0);

                return Ok(new
                {
                    success = true,
                    activeSecondsSpent = activeSeconds
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("allocation/{allocationId}/active-time")]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<IActionResult> SyncActiveAllocationTime(int allocationId, [FromBody] ActiveTimeHeartbeatRequest request)
        {
            try
            {
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int authenticatedExaminerId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var allocation = await _context.Allocations
                    .AsTracking()
                    .FirstOrDefaultAsync(a => a.AllocationId == allocationId);

                if (allocation == null || !allocation.AssignmentStatus)
                    return StatusCode(403, new { success = false, message = "Allocation is no longer active." });

                if (allocation.ExaminerId != authenticatedExaminerId)
                    return StatusCode(403, new { success = false, message = "You can only update time for your own allocations." });

                var activeSeconds = await SyncAllocationTimeAsync(allocation, request?.ElapsedSeconds ?? 0);

                return Ok(new
                {
                    success = true,
                    activeSecondsSpent = activeSeconds
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        private async Task<int> SyncAllocationTimeAsync(Allocation allocation, int requestedSeconds)
        {
            int serverElapsed = allocation.StartedAt.HasValue
                ? Math.Max(0, (int)Math.Ceiling((DateTime.UtcNow - allocation.StartedAt.Value).TotalSeconds))
                : 0;

            int requestedElapsed = Math.Max(0, requestedSeconds);
            int acceptedDelta = Math.Min(requestedElapsed, serverElapsed + 2);

            if (acceptedDelta > 0)
            {
                allocation.TimeTakenSeconds += acceptedDelta;
            }
            allocation.StartedAt = DateTime.UtcNow;

            await _context.SaveChangesAsync();
            return allocation.TimeTakenSeconds;
        }

        [HttpPut("{id}")]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<IActionResult> UpdateMarking(int id, [FromBody] SubmitMarkingRequest request)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanUpdateMarkingAsync(User, id);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var existingMarking = await _context.Markings
                    .AsTracking()
                    .Include(m => m.Script)
                        .ThenInclude(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .FirstOrDefaultAsync(m => m.Id == id);

                if (existingMarking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                decimal maxMarks = existingMarking.Script?.ProjectPaper?.Paper?.MaxMarks ?? 100;
                if (maxMarks <= 0) maxMarks = 100;

                existingMarking.TotalMarks = Math.Round(request.TotalMarks, 2);
                existingMarking.Percentage = Math.Round((request.TotalMarks / maxMarks) * 100, 2);
                existingMarking.Remarks = request.Remarks;
                existingMarking.EvaluatedPdfUrl = request.EvaluatedPdfUrl ?? "";
                existingMarking.UpdatedAt = DateTime.UtcNow;

                // If previously submitted, allow examiner to re-evaluate/update marks and transition to in_progress
                if (existingMarking.Status == MarkingStatus.submitted)
                {
                    existingMarking.Status = MarkingStatus.in_progress;
                    if (existingMarking.Script != null && existingMarking.Script.Status == ScriptStatus.completed)
                    {
                        existingMarking.Script.Status = ScriptStatus.marking;
                    }
                }

                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Marking updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        private static string GetAnnotationDraftCacheKey(int scriptId, int examinerId) =>
            $"draft_annotations_{scriptId}_{examinerId}";

        private static string GetAnnotationDraftFilePath(int scriptId, int examinerId) =>
            Path.Combine(Directory.GetCurrentDirectory(), "Uploads", "DraftAnnotations", $"{scriptId}_{examinerId}.json");

        private async Task SaveAnnotationsDraftAsync(int scriptId, int examinerId, JsonElement annotationsData)
        {
            if (annotationsData.ValueKind != JsonValueKind.Array)
            {
                return;
            }

            var serialized = JsonSerializer.Serialize(annotationsData);

            try
            {
                var cacheKey = GetAnnotationDraftCacheKey(scriptId, examinerId);
                var options = new DistributedCacheEntryOptions()
                    .SetAbsoluteExpiration(TimeSpan.FromDays(30));
                await _cache.SetStringAsync(cacheKey, serialized, options);
            }
            catch
            {
                // Continue to disk persistence fallback
            }

            try
            {
                var filePath = GetAnnotationDraftFilePath(scriptId, examinerId);
                var dir = Path.GetDirectoryName(filePath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
                {
                    Directory.CreateDirectory(dir);
                }
                await System.IO.File.WriteAllTextAsync(filePath, serialized);
            }
            catch
            {
                // Ignore disk persistence failures if cache write succeeded
            }
        }

        private async Task<JsonElement?> GetAnnotationsDraftAsync(int scriptId, int examinerId)
        {
            string? json = null;
            var cacheKey = GetAnnotationDraftCacheKey(scriptId, examinerId);

            try
            {
                json = await _cache.GetStringAsync(cacheKey);
            }
            catch
            {
            }

            if (string.IsNullOrWhiteSpace(json))
            {
                try
                {
                    var filePath = GetAnnotationDraftFilePath(scriptId, examinerId);
                    if (System.IO.File.Exists(filePath))
                    {
                        json = await System.IO.File.ReadAllTextAsync(filePath);
                        if (!string.IsNullOrWhiteSpace(json))
                        {
                            try
                            {
                                await _cache.SetStringAsync(
                                    cacheKey,
                                    json,
                                    new DistributedCacheEntryOptions().SetAbsoluteExpiration(TimeSpan.FromDays(30)));
                            }
                            catch
                            {
                            }
                        }
                    }
                }
                catch
                {
                }
            }

            if (string.IsNullOrWhiteSpace(json))
            {
                return null;
            }

            try
            {
                var parsed = JsonSerializer.Deserialize<JsonElement>(json);
                return parsed.ValueKind == JsonValueKind.Array ? parsed : (JsonElement?)null;
            }
            catch
            {
                return null;
            }
        }

        [HttpPost("{scriptId}/draft")]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<IActionResult> SaveDraftMarks(int scriptId, [FromBody] DraftMarksRequest request)
        {
            try
            {
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int authenticatedExaminerId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                // Strictly derive examiner from authenticated claims
                int examinerId = authenticatedExaminerId;

                // Verify examiner is allocated to this script or has an existing marking
                var hasAllocation = await _context.Allocations
                    .AnyAsync(a => a.ScriptId == scriptId && a.ExaminerId == examinerId && a.AssignmentStatus);
                var hasMarking = await _context.Markings
                    .AnyAsync(m => m.ScriptId == scriptId && m.ExaminerId == examinerId);

                if (!hasAllocation && !hasMarking)
                {
                    return StatusCode(403, new { success = false, message = "You are not assigned to mark this script." });
                }

                var isSubmitted = await _context.Markings
                    .AnyAsync(m => m.ScriptId == scriptId && m.ExaminerId == examinerId && m.Status == MarkingStatus.submitted);
                if (isSubmitted)
                {
                    return StatusCode(403, new { success = false, message = "This script marking has already been submitted and locked." });
                }

                bool hasDraftData = request?.DraftData.HasValue == true &&
                                    request.DraftData.Value.ValueKind != JsonValueKind.Undefined &&
                                    request.DraftData.Value.ValueKind != JsonValueKind.Null;

                bool hasAnnotationsData = request?.AnnotationsData.HasValue == true &&
                                          request.AnnotationsData.Value.ValueKind == JsonValueKind.Array;

                // 1. Save to Redis/Distributed Cache (for fast in-memory access)
                if (hasDraftData)
                {
                    try
                    {
                        var cacheKey = $"draft_marks_{scriptId}_{examinerId}";
                        var serializedData = JsonSerializer.Serialize(request!.DraftData!.Value);

                        var options = new DistributedCacheEntryOptions()
                            .SetAbsoluteExpiration(TimeSpan.FromDays(7));

                        await _cache.SetStringAsync(cacheKey, serializedData, options);
                    }
                    catch (Exception)
                    {
                        // Ignore cache errors so database persistence continues
                    }
                }

                if (hasAnnotationsData)
                {
                    await SaveAnnotationsDraftAsync(scriptId, examinerId, request!.AnnotationsData!.Value);
                }

                // 2. Persist Draft Question Marks to MySQL Database
                int? savedMarkingId = null;
                try
                {
                    var marking = await _context.Markings
                        .AsTracking()
                        .Include(m => m.QuestionMarks)
                        .Include(m => m.Script)
                            .ThenInclude(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                        .FirstOrDefaultAsync(m => m.ScriptId == scriptId && m.ExaminerId == examinerId);

                    if (marking != null && marking.Status == MarkingStatus.submitted)
                    {
                        return StatusCode(403, new { success = false, message = "This script marking has already been submitted and locked." });
                    }

                    if (marking == null)
                    {
                        var allocation = await _context.Allocations
                            .FirstOrDefaultAsync(a => a.ScriptId == scriptId && a.ExaminerId == examinerId && a.AssignmentStatus);

                        if (allocation != null)
                        {
                            marking = new Marking
                            {
                                ScriptId = scriptId,
                                ExaminerId = examinerId,
                                AllocationId = allocation.AllocationId,
                                ProjectId = allocation.ProjectId,
                                TotalMarks = 0,
                                Percentage = 0,
                                Remarks = "",
                                Status = MarkingStatus.draft,
                                StartedAt = DateTime.UtcNow,
                                EvaluatedPdfUrl = ""
                            };
                            _context.Markings.Add(marking);
                            await _context.SaveChangesAsync();
                        }
                    }

                    savedMarkingId = marking?.Id;

                    if (marking != null && hasDraftData)
                    {
                        var parsedQuestionMarks = new List<(int QuestionId, decimal MarksAwarded, bool IsSkipped, string Remarks, bool IsAttempted)>();
                        var draftElement = request!.DraftData!.Value;

                        if (draftElement.ValueKind == JsonValueKind.Object)
                        {
                            foreach (var prop in draftElement.EnumerateObject())
                            {
                                if (int.TryParse(prop.Name, out int qId))
                                {
                                    var item = prop.Value;
                                    decimal marksAwarded = item.TryGetProperty("marksAwarded", out var mp) && mp.ValueKind == JsonValueKind.Number ? Math.Round(mp.GetDecimal(), 2, MidpointRounding.AwayFromZero) : 0;
                                    bool isSkipped = item.TryGetProperty("isSkipped", out var sp) && (sp.ValueKind == JsonValueKind.True || sp.ValueKind == JsonValueKind.False) && sp.GetBoolean();
                                    string remarks = item.TryGetProperty("remarks", out var rp) && rp.ValueKind == JsonValueKind.String ? rp.GetString() ?? "" : "";
                                    bool isAttempted = item.TryGetProperty("isAttempted", out var ap) && (ap.ValueKind == JsonValueKind.True || ap.ValueKind == JsonValueKind.False) && ap.GetBoolean();

                                    parsedQuestionMarks.Add((qId, marksAwarded, isSkipped, remarks, isAttempted));
                                }
                            }
                        }
                        else if (draftElement.ValueKind == JsonValueKind.Array)
                        {
                            foreach (var item in draftElement.EnumerateArray())
                            {
                                int qId = 0;
                                if (item.TryGetProperty("questionMasterId", out var qmp) && qmp.ValueKind == JsonValueKind.Number)
                                    qId = qmp.GetInt32();
                                else if (item.TryGetProperty("questionId", out var qp) && qp.ValueKind == JsonValueKind.Number)
                                    qId = qp.GetInt32();

                                if (qId > 0)
                                {
                                    decimal marksAwarded = item.TryGetProperty("marksAwarded", out var mp) && mp.ValueKind == JsonValueKind.Number ? Math.Round(mp.GetDecimal(), 2, MidpointRounding.AwayFromZero) : 0;
                                    bool isSkipped = item.TryGetProperty("isSkipped", out var sp) && (sp.ValueKind == JsonValueKind.True || sp.ValueKind == JsonValueKind.False) && sp.GetBoolean();
                                    string remarks = item.TryGetProperty("remarks", out var rp) && rp.ValueKind == JsonValueKind.String ? rp.GetString() ?? "" : "";
                                    bool isAttempted = item.TryGetProperty("isAttempted", out var ap) && (ap.ValueKind == JsonValueKind.True || ap.ValueKind == JsonValueKind.False) && ap.GetBoolean();

                                    parsedQuestionMarks.Add((qId, marksAwarded, isSkipped, remarks, isAttempted));
                                }
                            }
                        }

                        if (parsedQuestionMarks.Any())
                        {
                            var existingMap = marking.QuestionMarks
                                .GroupBy(qm => qm.QuestionMasterId)
                                .ToDictionary(g => g.Key, g => g.First());
                            decimal totalMarks = 0;

                            foreach (var qm in parsedQuestionMarks)
                            {
                                if (existingMap.TryGetValue(qm.QuestionId, out var existingQm))
                                {
                                    existingQm.ScriptId = scriptId;
                                    existingQm.QuestionMasterId = qm.QuestionId;
                                    existingQm.MarksAwarded = Math.Round(qm.MarksAwarded, 2, MidpointRounding.AwayFromZero);
                                    existingQm.IsSkipped = qm.IsSkipped;
                                    existingQm.Remarks = qm.Remarks ?? "";
                                    existingQm.IsAttempted = qm.IsAttempted;
                                    _context.Entry(existingQm).State = EntityState.Modified;
                                }
                                else
                                {
                                    var newQm = new QuestionMark
                                    {
                                        MarkingId = marking.Id,
                                        ScriptId = scriptId,
                                        QuestionMasterId = qm.QuestionId,
                                        MarksAwarded = Math.Round(qm.MarksAwarded, 2, MidpointRounding.AwayFromZero),
                                        IsSkipped = qm.IsSkipped,
                                        Remarks = qm.Remarks ?? "",
                                        IsAttempted = qm.IsAttempted
                                    };
                                    _context.QuestionMarks.Add(newQm);
                                }

                                if (!qm.IsSkipped)
                                {
                                    totalMarks += qm.MarksAwarded;
                                }
                            }

                            decimal maxMarks = marking.Script?.ProjectPaper?.Paper?.MaxMarks ?? 100;
                            if (maxMarks <= 0) maxMarks = 100;

                            marking.TotalMarks = Math.Round(totalMarks, 2);
                            marking.Percentage = Math.Round((totalMarks / maxMarks) * 100, 2);
                            marking.UpdatedAt = DateTime.UtcNow;
                            await _context.SaveChangesAsync();
                        }
                    }
                }
                catch (Exception)
                {
                    // Ignore DB errors in background draft save so response is fast
                }

                return Ok(new { success = true, message = "Draft saved successfully", markingId = savedMarkingId });
            }
            catch (Exception ex)
            {
                // Return success=true to ignore errors
                return Ok(new { success = true, message = "Draft save skipped due to error", error = "Draft save failed" });
            }
        }

        [HttpGet("{scriptId}/draft/{examinerId}")]
        public async Task<IActionResult> GetDraftMarks(int scriptId, int examinerId)
        {
            try
            {
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                var loggedInUserType = User.FindFirst("userType")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int authenticatedUserId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                // Ownership check: Examiners can only access their own draft marks
                if (loggedInUserType == "examiner" && examinerId != authenticatedUserId)
                {
                    return StatusCode(403, new { success = false, message = "You can only view your own draft marks." });
                }

                var annotationsData = await GetAnnotationsDraftAsync(scriptId, examinerId);

                // 1. Try Redis cache first
                var cacheKey = $"draft_marks_{scriptId}_{examinerId}";
                string draftDataStr = null;
                try
                {
                    draftDataStr = await _cache.GetStringAsync(cacheKey);
                }
                catch {}

                if (!string.IsNullOrEmpty(draftDataStr))
                {
                    var draftData = JsonSerializer.Deserialize<JsonElement>(draftDataStr);
                    return Ok(new { success = true, draftData, annotationsData });
                }

                // 2. Fallback to Database QuestionMarks if cache is empty or unavailable
                var marking = await _context.Markings
                    .Include(m => m.QuestionMarks)
                        .ThenInclude(qm => qm.QuestionMaster)
                    .FirstOrDefaultAsync(m => m.ScriptId == scriptId && m.ExaminerId == examinerId);

                if (marking != null && marking.QuestionMarks.Any())
                {
                    var qIds = marking.QuestionMarks.Select(qm => qm.QuestionMasterId).Distinct().ToList();
                    var qMasters = await _context.QuestionMasters
                        .Where(qm => qIds.Contains(qm.Id))
                        .ToDictionaryAsync(qm => qm.Id, qm => new { qm.Marks, qm.Question });

                    var dbDraft = new Dictionary<string, object>();
                    foreach (var qm in marking.QuestionMarks)
                    {
                        var targetQId = qm.QuestionMasterId;
                        dbDraft[targetQId.ToString()] = new
                        {
                            questionMasterId = targetQId,
                            questionId = targetQId,
                            scriptId = qm.ScriptId ?? marking.ScriptId,
                            marksAwarded = qm.MarksAwarded,
                            isSkipped = qm.IsSkipped,
                            remarks = qm.Remarks ?? "",
                            isAttempted = qm.IsAttempted,
                            maxMarks = 0,
                            questionNo = qm.QuestionMaster?.Question ?? ""
                        };
                    }
                    return Ok(new { success = true, draftData = dbDraft, annotationsData });
                }

                return Ok(new { success = true, draftData = (object)null, annotationsData });
            }
            catch (Exception ex)
            {
                return Ok(new { success = true, draftData = (object)null, error = "Failed to load draft" });
            }
        }

        [HttpPut("{id}/submit")]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<IActionResult> SubmitMarking(int id)
        {
            try
            {
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                var loggedInUserType = User.FindFirst("userType")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int authenticatedUserId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var marking = await _context.Markings
                    .AsTracking()
                    .Include(m => m.Allocation)
                    .Include(m => m.Script)
                        .ThenInclude(s => s.ProjectPaper)
                            .ThenInclude(pp => pp.Paper)
                    .Include(m => m.QuestionMarks)
                    .FirstOrDefaultAsync(m => m.Id == id);

                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                if (marking.Script == null)
                    return BadRequest(new { success = false, message = "Script not found for this marking" });

                // Ownership check: Examiners can only submit their own markings
                if (loggedInUserType == "examiner" && marking.ExaminerId != authenticatedUserId)
                {
                    return StatusCode(403, new { success = false, message = "You can only submit your own markings." });
                }

                // Allow re-submission if script status is not completed (means previous submit failed)
                bool isResubmission = marking.Status == MarkingStatus.submitted && marking.Script.Status != ScriptStatus.completed;

                // Enforce minimum required active evaluation time if TimePerCopy is configured
                var timePerCopy = await GetTimePerCopyMinutesForScriptAsync(marking.ScriptId);
                if (timePerCopy.HasValue && timePerCopy.Value > 0 && !isResubmission)
                {
                    int requiredSeconds = timePerCopy.Value * 60;
                    int activeSecondsSpent = marking.Allocation?.TimeTakenSeconds ?? 0;
                    if (activeSecondsSpent < requiredSeconds)
                    {
                        int remainingSeconds = requiredSeconds - activeSecondsSpent;
                        return BadRequest(new { success = false, message = $"Minimum required active evaluation time ({timePerCopy.Value} minutes) has not completed. Please spend {remainingSeconds} more seconds actively evaluating this script before submitting." });
                    }
                }

                if (marking.Allocation != null)
                {
                    marking.Allocation.SubmittedAt = DateTime.UtcNow;
                    marking.Allocation.Status = AllocationStatus.submitted;
                }

                // Recalculate total marks from question marks to ensure accuracy
                decimal totalMarks = marking.QuestionMarks
                    .Where(qm => !qm.IsSkipped)
                    .Sum(qm => qm.MarksAwarded);

                marking.TotalMarks = Math.Round(totalMarks, 2);

                // Recalculate percentage
                decimal maxMarks = marking.Script?.ProjectPaper?.Paper?.MaxMarks ?? 100;
                if (maxMarks <= 0) maxMarks = 100;
                marking.Percentage = Math.Round((totalMarks / maxMarks) * 100, 2);

                marking.Status = MarkingStatus.submitted;
                marking.SubmittedAt = DateTime.UtcNow;
                marking.UpdatedAt = DateTime.UtcNow;

                // Update script status
                marking.Script.Status = ScriptStatus.completed;
                marking.Script.TotalMarks = Math.Round(totalMarks, 2);
                marking.Script.Percentage = Math.Round(marking.Percentage, 2);
                marking.Script.Remarks = marking.Remarks;
                marking.Script.SubmittedAt = DateTime.UtcNow;
                marking.Script.UpdatedAt = DateTime.UtcNow;

                await _context.SaveChangesAsync();

                // Clear the draft from Redis
                var cacheKey = $"draft_marks_{marking.Script.Id}_{marking.ExaminerId}";
                await _cache.RemoveAsync(cacheKey);

                return Ok(new { 
                    success = true, 
                    message = isResubmission ? "Marking re-submitted successfully" : "Marking submitted successfully",
                    totalMarks = marking.TotalMarks,
                    percentage = marking.Percentage,
                    scriptStatus = marking.Script.Status,
                    isResubmission = isResubmission
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { 
                    success = false, 
                    message = "An unexpected error occurred while processing your request.",
                    stackTrace = ex.StackTrace
                });
            }
        }

        [HttpGet("examiner/{examinerId}")]
        public async Task<ActionResult<IEnumerable<MarkingDto>>> GetExaminerMarkings(
            int examinerId,
            [FromQuery] string status = null,
            [FromQuery] int page = 1,
            [FromQuery] int limit = 10)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewExaminerScriptsAsync(User, examinerId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var query = _context.Markings
                    .Where(m => m.ExaminerId == examinerId)
                    .AsQueryable();

                if (!string.IsNullOrEmpty(status) && Enum.TryParse<MarkingStatus>(status.Replace("-", "_"), true, out var parsedStatus))
                    query = query.Where(m => m.Status == parsedStatus);

                var total = await query.CountAsync();
                page = Math.Max(1, page);
                limit = Math.Clamp(limit <= 0 ? 10 : limit, 1, 200);

                var markings = await query
                    .Include(m => m.Script)
                    .Include(m => m.Examiner)
                    .Include(m => m.Allocation)
                    .Skip((page - 1) * limit)
                    .Take(limit)
                    .OrderByDescending(m => m.CreatedAt)
                    .ToListAsync();

                var markingDtos = markings.Select(m => new MarkingDto
                {
                    Id = m.Id,
                    ScriptId = m.ScriptId,
                    ExaminerId = m.ExaminerId,
                    AllocationId = m.AllocationId,
                    TotalMarks = m.TotalMarks,
                    Percentage = m.Percentage,
                    Remarks = m.Remarks,
                    Status = m.Status,
                    StartedAt = m.StartedAt,
                    SubmittedAt = m.SubmittedAt
                }).ToList();

                Response.Headers.Add("X-Total-Count", total.ToString());

                return Ok(markingDtos);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("script/{scriptId}")]
        public async Task<ActionResult<MarkingDto>> GetScriptMarking(int scriptId)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewScriptAsync(User, scriptId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;

                // Build query: prefer submitted marking for this script, filtered by examiner if examiner role
                var query = _context.Markings
                    .Include(m => m.Script)
                    .Include(m => m.Examiner)
                    .Include(m => m.Allocation)
                    .Where(m => m.ScriptId == scriptId);

                if (loggedInUserType == "examiner" && !string.IsNullOrEmpty(loggedInUserIdStr) && int.TryParse(loggedInUserIdStr, out int loggedInExaminerId))
                {
                    // Examiner can only see their own marking for this script
                    query = query.Where(m => m.ExaminerId == loggedInExaminerId);
                }

                // Return submitted marking first (if any), otherwise latest draft
                var marking = await query
                    .OrderByDescending(m => m.Status == MarkingStatus.submitted)
                    .ThenByDescending(m => m.UpdatedAt)
                    .FirstOrDefaultAsync();

                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found for this script" });

                var timePerCopy = await GetTimePerCopyMinutesForScriptAsync(marking.ScriptId);

                var markingDto = new MarkingDto
                {
                    Id = marking.Id,
                    ScriptId = marking.ScriptId,
                    ExaminerId = marking.ExaminerId,
                    AllocationId = marking.AllocationId,
                    TotalMarks = marking.TotalMarks,
                    Percentage = marking.Percentage,
                    Remarks = marking.Remarks,
                    Status = marking.Status,
                    StartedAt = marking.StartedAt,
                    SubmittedAt = marking.SubmittedAt,
                    TimePerCopyMinutes = timePerCopy,
                    ActiveSecondsSpent = marking.Allocation?.TimeTakenSeconds ?? 0
                };

                return Ok(markingDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("script/{scriptId}/session-info")]
        public async Task<ActionResult<object>> GetScriptSessionInfo(int scriptId)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewScriptAsync(User, scriptId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                int? loggedInExaminerId = int.TryParse(loggedInUserIdStr, out int parsedId) ? parsedId : null;

                var timePerCopy = await GetTimePerCopyMinutesForScriptAsync(scriptId);

                var query = _context.Markings
                    .Include(m => m.Allocation)
                    .Where(m => m.ScriptId == scriptId);

                if (loggedInUserType == "examiner" && loggedInExaminerId.HasValue)
                {
                    query = query.Where(m => m.ExaminerId == loggedInExaminerId.Value);
                }

                var marking = await query
                    .OrderByDescending(m => m.Status == MarkingStatus.submitted)
                    .ThenByDescending(m => m.UpdatedAt)
                    .FirstOrDefaultAsync();

                Allocation? activeAllocation = null;
                if (loggedInUserType == "examiner" && loggedInExaminerId.HasValue)
                {
                    activeAllocation = await _context.Allocations
                        .AsTracking()
                        .FirstOrDefaultAsync(a => a.ScriptId == scriptId && a.ExaminerId == loggedInExaminerId.Value && a.AssignmentStatus);

                    if (activeAllocation != null && marking?.Status != MarkingStatus.submitted)
                    {
                        activeAllocation.StartedAt = DateTime.UtcNow;
                        await _context.SaveChangesAsync();
                    }
                }

                int activeSeconds = activeAllocation?.TimeTakenSeconds ?? marking?.Allocation?.TimeTakenSeconds ?? 0;

                if (marking != null)
                {
                    return Ok(new
                    {
                        hasMarking = true,
                        id = marking.Id,
                        scriptId = marking.ScriptId,
                        projectId = marking.ProjectId,
                        examinerId = marking.ExaminerId,
                        allocationId = activeAllocation?.AllocationId ?? marking.AllocationId,
                        totalMarks = marking.TotalMarks,
                        percentage = marking.Percentage,
                        remarks = marking.Remarks,
                        status = marking.Status,
                        startedAt = marking.StartedAt,
                        submittedAt = marking.SubmittedAt,
                        timePerCopyMinutes = timePerCopy,
                        activeSecondsSpent = activeSeconds
                    });
                }

                return Ok(new
                {
                    hasMarking = false,
                    id = (int?)null,
                    scriptId = scriptId,
                    examinerId = loggedInExaminerId,
                    allocationId = activeAllocation?.AllocationId,
                    timePerCopyMinutes = timePerCopy,
                    activeSecondsSpent = activeSeconds
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{markingId}/details")]
        public async Task<ActionResult<object>> GetMarkingDetails(int markingId)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewMarkingAsync(User, markingId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var marking = await _context.Markings
                    .Include(m => m.Script)
                        .ThenInclude(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .Include(m => m.Examiner)
                    .Include(m => m.Allocation)
                    .Include(m => m.QuestionMarks)
                    .FirstOrDefaultAsync(m => m.Id == markingId);

                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                int secBatchId = marking.Script?.BatchId ?? marking.Script?.ProjectPaper?.BatchId ?? 0;
                if (secBatchId <= 0 && marking.Script?.ProjectPaper?.PaperId != null)
                {
                    secBatchId = await _context.ProjectPapers
                        .Where(pp => pp.PaperId == marking.Script.ProjectPaper.PaperId && pp.BatchId != null && pp.BatchId > 0)
                        .Select(pp => pp.BatchId!.Value)
                        .FirstOrDefaultAsync();
                }

                var sectionMasters = secBatchId > 0
                    ? await _context.SectionMasters.Where(sm => sm.BatchId == secBatchId).OrderBy(sm => sm.Id).ToListAsync()
                    : new List<SectionMaster>();

                var questionMasters = secBatchId > 0
                    ? await _context.QuestionMasters
                        .Where(qm => qm.BatchId == secBatchId)
                        .OrderBy(qm => qm.Id)
                        .ToListAsync()
                    : new List<QuestionMaster>();

                // Fallback: If sectionMasters is empty but questionMasters exist, synthesize sections dynamically
                if (sectionMasters.Count == 0 && questionMasters.Count > 0)
                {
                    var groupedBySection = questionMasters
                        .GroupBy(qm => string.IsNullOrWhiteSpace(qm.Section) ? "Section A" : qm.Section)
                        .ToList();

                    int syntheticId = 1;
                    foreach (var group in groupedBySection)
                    {
                        var groupList = group.ToList();
                        var firstQ = groupList.First().Question;
                        var lastQ = groupList.Last().Question;
                        var sumMarks = groupList.Sum(q => q.Marks);
                        int startQ = int.TryParse(firstQ, out int sq) ? sq : 1;
                        int endQ = int.TryParse(lastQ, out int eq) ? eq : (startQ + groupList.Count - 1);

                        sectionMasters.Add(new SectionMaster
                        {
                            Id = syntheticId++,
                            BatchId = secBatchId,
                            Name = group.Key,
                            Description = group.Key,
                            TotalQuestions = groupList.Count,
                            TotalMarks = sumMarks,
                            StartQuestion = startQ,
                            EndQuestion = endQ,
                            MaxQuestionsToAttempt = groupList.Count
                        });
                    }
                }

                decimal paperMaxMarks = marking.Script?.ProjectPaper?.Paper?.MaxMarks ?? 0;
                if (paperMaxMarks <= 0 && questionMasters.Any(q => q.Marks > 0))
                {
                    paperMaxMarks = questionMasters.Sum(q => q.Marks);
                }
                if (paperMaxMarks <= 0)
                {
                    paperMaxMarks = 100;
                }

                var qMarksDict = marking.QuestionMarks.ToDictionary(qm => qm.QuestionMasterId);

                var sections = sectionMasters.Select(sm => new
                {
                    id = sm.Id,
                    name = sm.Name,
                    description = sm.Description,
                    totalQuestions = sm.TotalQuestions,
                    totalMarks = sm.TotalMarks,
                    startQuestion = sm.StartQuestion,
                    endQuestion = sm.EndQuestion,
                    maxQuestionsToAttempt = sm.MaxQuestionsToAttempt,
                    questions = questionMasters
                        .Where(qm => qm.Section == sm.Name)
                        .Select(q => {
                            qMarksDict.TryGetValue(q.Id, out var awarded);
                            bool isStandaloneOpt = !string.IsNullOrWhiteSpace(q.Group) &&
                                (q.Group.Trim().Equals("__OPTIONAL__", StringComparison.OrdinalIgnoreCase) ||
                                 q.Group.Trim().EndsWith("-Optional", StringComparison.OrdinalIgnoreCase));
                            return new
                            {
                                questionMasterId = q.Id,
                                questionId = q.Id,
                                questionNo = q.Question,
                                part = q.Part,
                                marks = q.Marks > 0 ? (decimal?)q.Marks : null,
                                typeId = q.QuestionTypeId,
                                questionTypeId = q.QuestionTypeId,
                                type = q.Type,
                                isOptional = !string.IsNullOrEmpty(q.Group),
                                optionalGroupCode = isStandaloneOpt ? null : q.Group,
                                sectionId = sm.Id,
                                marksAwarded = awarded?.MarksAwarded ?? 0,
                                isSkipped = awarded?.IsSkipped ?? false,
                                remarks = awarded?.Remarks ?? "",
                                isAttempted = awarded?.IsAttempted ?? false
                            };
                        }).ToList()
                }).ToList();

                return Ok(new
                {
                    marking = new
                    {
                        id = marking.Id,
                        scriptId = marking.ScriptId,
                        examinerId = marking.ExaminerId,
                        examinerName = marking.Examiner.Name,
                        allocationId = marking.AllocationId,
                        totalMarks = marking.TotalMarks,
                        percentage = marking.Percentage,
                        remarks = marking.Remarks,
                        status = marking.Status,
                        startedAt = marking.StartedAt,
                        submittedAt = marking.SubmittedAt
                    },
                    script = new
                    {
                        id = marking.Script.Id,
                        paperId = marking.Script.ProjectPaper.PaperId,
                        projectPaperId = marking.Script.ProjectPaperId,
                        cleanPdfUrl = marking.Script.CleanPdfUrl,
                        status = marking.Script.Status,
                        batchId = secBatchId > 0 ? secBatchId : (marking.Script.BatchId ?? marking.Script.ProjectPaper?.BatchId),
                        maxMarks = paperMaxMarks
                    },
                    sections = sections
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("{markingId}/question-marks")]
        [RequirePermission("CREATE_MARKING", "UPDATE_MARKING")]
        public async Task<IActionResult> SaveQuestionMarks(int markingId, [FromBody] List<QuestionMarkDto> questionMarks)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanUpdateMarkingAsync(User, markingId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var marking = await _context.Markings
                    .AsTracking()
                    .Include(m => m.Script)
                        .ThenInclude(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .FirstOrDefaultAsync(m => m.Id == markingId);

                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                // If previously submitted, allow re-evaluation — reset status so marks can be updated
                if (marking.Status == MarkingStatus.submitted)
                {
                    marking.Status = MarkingStatus.in_progress;
                    if (marking.Script != null && marking.Script.Status == ScriptStatus.completed)
                    {
                        marking.Script.Status = ScriptStatus.marking;
                        marking.Script.UpdatedAt = DateTime.UtcNow;
                    }
                    marking.UpdatedAt = DateTime.UtcNow;
                }

                var questionIds = questionMarks.Select(qm => qm.QuestionMasterId.HasValue && qm.QuestionMasterId.Value > 0 ? qm.QuestionMasterId.Value : qm.QuestionId).Distinct().ToList();
                var qMasters = await _context.QuestionMasters
                    .Where(qm => questionIds.Contains(qm.Id))
                    .ToListAsync();

                var batchId = qMasters.FirstOrDefault()?.BatchId ?? 0;
                var sMasters = batchId > 0
                    ? await _context.SectionMasters.Where(sm => sm.BatchId == batchId).ToListAsync()
                    : new List<SectionMaster>();

                // 1. Question-wise validation
                foreach (var qm in questionMarks)
                {
                    if (qm.IsSkipped) continue;

                    var targetQId = qm.QuestionMasterId.HasValue && qm.QuestionMasterId.Value > 0 ? qm.QuestionMasterId.Value : qm.QuestionId;
                    var q = qMasters.FirstOrDefault(x => x.Id == targetQId);
                    if (q == null)
                        return BadRequest(new { success = false, message = $"Question with ID {targetQId} not found" });

                    if (qm.MarksAwarded < 0)
                    {
                        return BadRequest(new { 
                            success = false, 
                            message = $"Marks awarded for Question {q.Question} ({qm.MarksAwarded}) cannot be negative" 
                        });
                    }

                    if (q.Marks > 0 && qm.MarksAwarded > q.Marks)
                    {
                        return BadRequest(new { 
                            success = false, 
                            message = $"Marks awarded for Question {q.Question} ({qm.MarksAwarded}) cannot exceed maximum question marks ({q.Marks})" 
                        });
                    }
                }

                // 2. Section-wise validation
                var marksBySection = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
                foreach (var qm in questionMarks)
                {
                    if (qm.IsSkipped) continue;

                    var targetQId = qm.QuestionMasterId.HasValue && qm.QuestionMasterId.Value > 0 ? qm.QuestionMasterId.Value : qm.QuestionId;
                    var q = qMasters.FirstOrDefault(x => x.Id == targetQId);
                    if (q != null && !string.IsNullOrEmpty(q.Section))
                    {
                        if (!marksBySection.ContainsKey(q.Section))
                            marksBySection[q.Section] = 0;
                        marksBySection[q.Section] += qm.MarksAwarded;
                    }
                }

                foreach (var entry in marksBySection)
                {
                    var sm = sMasters.FirstOrDefault(s => s.Name.Equals(entry.Key, StringComparison.OrdinalIgnoreCase));
                    if (sm != null && sm.TotalMarks > 0 && entry.Value > sm.TotalMarks)
                    {
                        return BadRequest(new { 
                            success = false, 
                            message = $"Total marks in Section '{sm.Name}' ({entry.Value}) cannot exceed the maximum section marks ({sm.TotalMarks})" 
                        });
                    }
                }

                // 3. Max attempted questions validation per section (sub-parts 1a, 1b, 1c count as 1 attempt)
                var attemptedQuestionsBySection = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
                foreach (var qm in questionMarks)
                {
                    if (qm.IsSkipped) continue;

                    var targetQId = qm.QuestionMasterId.HasValue && qm.QuestionMasterId.Value > 0 ? qm.QuestionMasterId.Value : qm.QuestionId;
                    var q = qMasters.FirstOrDefault(x => x.Id == targetQId);
                    if (q != null && !string.IsNullOrEmpty(q.Section))
                    {
                        var isAttempted = qm.IsAttempted || qm.MarksAwarded > 0;
                        if (isAttempted)
                        {
                            if (!attemptedQuestionsBySection.ContainsKey(q.Section))
                            {
                                attemptedQuestionsBySection[q.Section] = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                            }
                            // Add question number so sub-parts of the same question count as 1 attempt
                            attemptedQuestionsBySection[q.Section].Add(q.Question);
                        }
                    }
                }

                foreach (var entry in attemptedQuestionsBySection)
                {
                    var sm = sMasters.FirstOrDefault(s => s.Name.Equals(entry.Key, StringComparison.OrdinalIgnoreCase));
                    var sectionName = sm?.Name ?? entry.Key;
                    var maxAttempts = sm?.MaxQuestionsToAttempt ?? 0;

                    if (maxAttempts > 0 && entry.Value.Count > maxAttempts)
                    {
                        return BadRequest(new { 
                            success = false, 
                            message = $"You have attempted {entry.Value.Count} questions in Section '{sectionName}', which exceeds the maximum allowed attempts of {maxAttempts}." 
                        });
                    }
                }

                // 4. Optional group mutual exclusivity validation (at most 1 distinct question per explicit optional group; sub-parts of same question share that single slot)
                var groupsAttempted = new Dictionary<string, (string QuestionNo, string Label)>(StringComparer.OrdinalIgnoreCase);
                foreach (var qm in questionMarks)
                {
                    if (qm.IsSkipped) continue;

                    var isAttempted = qm.IsAttempted || qm.MarksAwarded > 0;
                    if (!isAttempted) continue;

                    var targetQId = qm.QuestionMasterId.HasValue && qm.QuestionMasterId.Value > 0 ? qm.QuestionMasterId.Value : qm.QuestionId;
                    var q = qMasters.FirstOrDefault(x => x.Id == targetQId);
                    if (q != null && !string.IsNullOrWhiteSpace(q.Group))
                    {
                        var groupCode = q.Group.Trim().ToUpper();
                        if (groupCode == "__OPTIONAL__" || groupCode.EndsWith("-OPTIONAL"))
                            continue;

                        var groupKey = $"{q.Section}_{groupCode}";
                        var qNoNormalized = (q.Question ?? string.Empty).Trim().ToUpperInvariant();
                        var qLabel = !string.IsNullOrWhiteSpace(q.Part) ? $"{q.Question} ({q.Part})" : q.Question;
                        if (groupsAttempted.TryGetValue(groupKey, out var existing))
                        {
                            if (!string.Equals(existing.QuestionNo, qNoNormalized, StringComparison.OrdinalIgnoreCase))
                            {
                                return BadRequest(new { 
                                    success = false, 
                                    message = $"Question {qLabel} and Question {existing.Label} both belong to Optional Group '{groupCode}'. Only one question from this group can be awarded marks." 
                                });
                            }
                        }
                        else
                        {
                            groupsAttempted[groupKey] = (qNoNormalized, qLabel);
                        }
                    }
                }

                // Remove existing question marks
                var existingMarks = await _context.QuestionMarks
                    .Where(qm => qm.MarkingId == markingId || (marking.ScriptId > 0 && qm.ScriptId == marking.ScriptId))
                    .ToListAsync();
                _context.QuestionMarks.RemoveRange(existingMarks);

                // Add new question marks
                decimal totalMarks = 0;
                foreach (var qm in questionMarks)
                {
                    var targetQId = qm.QuestionMasterId.HasValue && qm.QuestionMasterId.Value > 0 ? qm.QuestionMasterId.Value : qm.QuestionId;
                    var q = qMasters.FirstOrDefault(x => x.Id == targetQId);
                    if (q == null)
                        continue;

                    var questionMark = new QuestionMark
                    {
                        MarkingId = markingId,
                        ScriptId = marking.ScriptId,
                        QuestionMasterId = targetQId,
                        MarksAwarded = Math.Round(qm.MarksAwarded, 2, MidpointRounding.AwayFromZero),
                        IsSkipped = qm.IsSkipped,
                        Remarks = qm.Remarks ?? "",
                        IsAttempted = qm.IsAttempted
                    };

                    _context.QuestionMarks.Add(questionMark);
                    if (!qm.IsSkipped)
                        totalMarks += qm.MarksAwarded;
                }

                // Update marking totals
                decimal maxMarks = marking.Script?.ProjectPaper?.Paper?.MaxMarks ?? 100;
                if (maxMarks <= 0) maxMarks = 100;

                marking.TotalMarks = Math.Round(totalMarks, 2, MidpointRounding.AwayFromZero);
                marking.Percentage = Math.Round((totalMarks / maxMarks) * 100, 2, MidpointRounding.AwayFromZero);
                marking.UpdatedAt = DateTime.UtcNow;

                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Question marks saved successfully", totalMarks = totalMarks });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{markingId}/question-marks")]
        public async Task<ActionResult<List<QuestionMarkDto>>> GetQuestionMarks(int markingId)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewMarkingAsync(User, markingId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var marking = await _context.Markings.FindAsync(markingId);
                if (marking == null)
                    return NotFound(new { success = false, message = "Marking not found" });

                var questionMarks = await _context.QuestionMarks
                    .Where(qm => qm.MarkingId == markingId || (marking.ScriptId > 0 && qm.ScriptId == marking.ScriptId))
                    .Include(qm => qm.QuestionMaster)
                    .Select(qm => new QuestionMarkDto
                    {
                        QuestionMasterId = qm.QuestionMasterId,
                        QuestionId = qm.QuestionMasterId,
                        ScriptId = qm.ScriptId ?? marking.ScriptId,
                        QuestionNo = qm.QuestionMaster != null ? qm.QuestionMaster.Question : "",
                        Part = qm.QuestionMaster != null ? qm.QuestionMaster.Part : null,
                        MarksAwarded = Math.Round(qm.MarksAwarded, 2, MidpointRounding.AwayFromZero),
                        IsSkipped = qm.IsSkipped,
                        Remarks = qm.Remarks ?? "",
                        IsAttempted = qm.IsAttempted
                    })
                    .ToListAsync();

                return Ok(questionMarks);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        private async Task<int?> GetTimePerCopyMinutesForScriptAsync(int scriptId)
        {
            try
            {
                var uniInfo = await _context.Scripts
                    .Where(s => s.Id == scriptId)
                    .Select(s => new
                    {
                        PaperUniversityId = s.ProjectPaper != null && s.ProjectPaper.Paper != null ? (int?)s.ProjectPaper.Paper.UniversityId : null,
                        ProjectPaperUniversityId = s.ProjectPaper != null && s.ProjectPaper.Project != null ? (int?)s.ProjectPaper.Project.UniversityId : null,
                        ScriptProjectUniversityId = s.Project != null ? (int?)s.Project.UniversityId : null
                    })
                    .FirstOrDefaultAsync();

                int? universityId = uniInfo?.PaperUniversityId ?? uniInfo?.ProjectPaperUniversityId ?? uniInfo?.ScriptProjectUniversityId;

                AssignmentType? assignmentType = null;
                if (universityId.HasValue)
                {
                    assignmentType = await _context.AssignmentTypes
                        .Where(at => at.UniversityId == universityId.Value)
                        .OrderByDescending(at => at.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                if (assignmentType == null)
                {
                    assignmentType = await _context.AssignmentTypes
                        .Where(at => at.UniversityId == null)
                        .OrderByDescending(at => at.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                if (assignmentType != null && assignmentType.TimePerCopy > 0)
                {
                    return assignmentType.TimePerCopy;
                }
            }
            catch { }

            return null;
        }
    }
}
