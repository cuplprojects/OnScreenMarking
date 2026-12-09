using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Services;
using API.Attributes;
using System.IO;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class ScriptsController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IConfiguration _configuration;
        private readonly IDailyAllocationService _dailyAllocationService;
        private readonly IWebHostEnvironment _environment;
        private readonly IScriptSecurityService _scriptSecurityService;

        public ScriptsController(
            ApplicationDbContext context, 
            IConfiguration configuration,
            IDailyAllocationService dailyAllocationService,
            IWebHostEnvironment environment,
            IScriptSecurityService scriptSecurityService)
        {
            _context = context;
            _configuration = configuration;
            _dailyAllocationService = dailyAllocationService;
            _environment = environment;
            _scriptSecurityService = scriptSecurityService;
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<ScriptDto>>> GetScripts(
            [FromQuery] string status = null,
            [FromQuery] int? paperId = null,
            [FromQuery] int page = 1,
            [FromQuery] int limit = 10)
        {
            try
            {
                var (userId, userType) = _scriptSecurityService.GetUserInfo(User);
                if (!userId.HasValue)
                {
                    return Unauthorized(new { success = false, message = "Authentication required." });
                }

                var query = _context.Scripts.AsQueryable();

                if (userType == "examiner")
                {
                    // Examiners can strictly ONLY view their actively allocated scripts
                    var allocatedScriptIds = await _context.Allocations
                        .Where(a => a.ExaminerId == userId.Value && a.AssignmentStatus)
                        .Select(a => a.ScriptId)
                        .ToListAsync();
                    query = query.Where(s => allocatedScriptIds.Contains(s.Id));
                }
                else if (userType == "coordinator")
                {
                    // Coordinators can strictly ONLY view scripts belonging to their allocated university
                    var coordUniId = await _scriptSecurityService.GetUserUniversityIdAsync(User);
                    if (!coordUniId.HasValue || coordUniId.Value <= 0)
                    {
                        return StatusCode(403, new { success = false, message = "Access denied. Coordinator has no assigned university." });
                    }
                    query = query.Where(s => (s.ProjectPaper != null && s.ProjectPaper.Paper != null && s.ProjectPaper.Paper.UniversityId == coordUniId.Value) ||
                                             (s.Project != null && s.Project.UniversityId == coordUniId.Value));
                }

                if (!string.IsNullOrEmpty(status) && Enum.TryParse<ScriptStatus>(status.Replace("-", "_"), true, out var parsedStatus))
                    query = query.Where(s => s.Status == parsedStatus);

                if (paperId.HasValue)
                    query = query.Where(s => s.ProjectPaper.PaperId == paperId.Value);

                var total = await query.CountAsync();
                page = Math.Max(1, page);
                limit = Math.Clamp(limit <= 0 ? 10 : limit, 1, 200);

                var scripts = await query
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                        .ThenInclude(p => p.SubjectPapers)
                            .ThenInclude(sp => sp.Subject)
                    .Skip((page - 1) * limit)
                    .Take(limit)
                    .OrderByDescending(s => s.CreatedAt)
                    .ToListAsync();

                var scriptDtos = scripts.Select(s => {
                    var subjectPaper = s.ProjectPaper?.Paper?.SubjectPapers?.FirstOrDefault();
                    return new ScriptDto
                    {
                        Id = s.Id,
                        GeneratedBarcode = s.GeneratedBarcode,
                        InBuiltBarCode = s.InBuiltBarcode,
                        PaperId = s.ProjectPaper.PaperId,
                        ProjectPaperId = s.ProjectPaperId,
                        ProjectId = s.ProjectId ?? s.ProjectPaper?.ProjectId,
                        BatchId = s.BatchId ?? s.ProjectPaper?.BatchId,
                        MaxMarks = s.ProjectPaper?.Paper?.MaxMarks ?? 100,
                        CleanPdfUrl = s.CleanPdfUrl,
                        Status = s.Status,
                        IsReEvaluationRequested = s.IsReEvaluationRequested,
                        RollNumber = s.RollNumber,
                        TotalMarks = s.TotalMarks,
                        Percentage = s.Percentage,
                        Remarks = s.Remarks,
                        SubmittedAt = s.SubmittedAt,
                        PaperName = s.ProjectPaper?.Paper?.PaperName,
                        PaperCode = s.ProjectPaper?.Paper?.PaperCode,
                        SubjectId = subjectPaper?.SubjectId,
                        SubjectName = subjectPaper?.Subject?.SubName,
                        QuestionPaperPdfUrl = s.ProjectPaper?.QuestionPaperPdfUrl
                    };
                }).ToList();

                Response.Headers.Add("X-Total-Count", total.ToString());
                Response.Headers.Add("X-Page", page.ToString());
                Response.Headers.Add("X-Limit", limit.ToString());

                return Ok(scriptDtos);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id:int}")]
        public async Task<ActionResult<ScriptDto>> GetScript(int id)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewScriptAsync(User, id);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var script = await _context.Scripts
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                        .ThenInclude(p => p.SubjectPapers)
                            .ThenInclude(sp => sp.Subject)
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Project)
                    .FirstOrDefaultAsync(s => s.Id == id);

                if (script == null)
                    return NotFound(new { success = false, message = "Script not found" });

                var alloc = await _context.Allocations.FirstOrDefaultAsync(a => a.ScriptId == id && a.AssignmentStatus);
                var subjectPaper = script.ProjectPaper?.Paper?.SubjectPapers?.FirstOrDefault();

                int? scriptBatchId = script.BatchId ?? script.ProjectPaper?.BatchId;
                if (!scriptBatchId.HasValue || scriptBatchId.Value <= 0)
                {
                    if (script.ProjectPaper != null)
                    {
                        scriptBatchId = await _context.ProjectPapers
                            .Where(pp => pp.PaperId == script.ProjectPaper.PaperId && pp.BatchId != null && pp.BatchId > 0)
                            .Select(pp => pp.BatchId)
                            .FirstOrDefaultAsync();
                    }
                }

                decimal maxMarks = script.ProjectPaper?.Paper?.MaxMarks ?? 0;
                if (maxMarks <= 0 && scriptBatchId.HasValue && scriptBatchId.Value > 0)
                {
                    maxMarks = await _context.QuestionMasters
                        .Where(qm => qm.BatchId == scriptBatchId.Value)
                        .SumAsync(qm => qm.Marks);
                }

                int? universityId = script.ProjectPaper?.Paper?.UniversityId
                    ?? script.ProjectPaper?.Project?.UniversityId;
                bool isFaceDetectionEnabled = false;
                if (universityId.HasValue && universityId.Value > 0)
                {
                    isFaceDetectionEnabled = await _context.Universities
                        .Where(u => u.UniversityId == universityId.Value)
                        .Select(u => u.IsFaceDetectionEnabled)
                        .FirstOrDefaultAsync();
                }

                var scriptDto = new ScriptDto
                {
                    Id = script.Id,
                    GeneratedBarcode = script.GeneratedBarcode,
                    InBuiltBarCode = script.InBuiltBarcode,
                    PaperId = script.ProjectPaper.PaperId,
                    ProjectPaperId = script.ProjectPaperId,
                    ProjectId = script.ProjectId ?? script.ProjectPaper?.ProjectId,
                    BatchId = scriptBatchId,
                    MaxMarks = maxMarks > 0 ? maxMarks : 100,
                    CleanPdfUrl = script.CleanPdfUrl,
                    Status = script.Status,
                    IsReEvaluationRequested = script.IsReEvaluationRequested,
                    RollNumber = script.RollNumber,
                    TotalMarks = script.TotalMarks,
                    Percentage = script.Percentage,
                    Remarks = script.Remarks,
                    SubmittedAt = script.SubmittedAt,
                    AllocationId = alloc?.AllocationId,
                    PaperName = script.ProjectPaper?.Paper?.PaperName,
                    PaperCode = script.ProjectPaper?.Paper?.PaperCode,
                    SubjectId = subjectPaper?.SubjectId,
                    SubjectName = subjectPaper?.Subject?.SubName,
                    QuestionPaperPdfUrl = script.ProjectPaper?.QuestionPaperPdfUrl,
                    IsFaceDetectionEnabled = isFaceDetectionEnabled
                };

                return Ok(scriptDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id:int}/pdf")]
        [Authorize]
        public async Task<IActionResult> GetScriptPdf(int id)
        {
            try
            {
                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int loggedInUserId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var currentUser = await _context.Users.FindAsync(loggedInUserId);
                if (currentUser == null)
                {
                    return Unauthorized(new { success = false, message = "User not found" });
                }

                var script = await _context.Scripts
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Project)
                    .FirstOrDefaultAsync(s => s.Id == id);

                if (script == null || string.IsNullOrEmpty(script.CleanPdfUrl))
                    return NotFound(new { success = false, message = "Script or PDF path not found" });

                // Ownership / Authorization check
                if (loggedInUserType == "admin")
                {
                    // Full access
                }
                else if (loggedInUserType == "coordinator")
                {
                    // Coordinators can only access scripts for their own university
                    int? scriptUnivId = script.ProjectPaper?.Paper?.UniversityId 
                                     ?? script.ProjectPaper?.Project?.UniversityId;
                    if (scriptUnivId.HasValue && scriptUnivId != currentUser.UniversityId)
                    {
                        return StatusCode(403, new { success = false, message = "You do not have permission to view scripts outside your university." });
                    }
                }
                else if (loggedInUserType == "examiner")
                {
                    // Examiners can only access scripts actively allocated to them or that they have marked
                    var isAllocated = await _context.Allocations
                        .AnyAsync(a => a.ScriptId == id && a.ExaminerId == loggedInUserId && a.AssignmentStatus);
                    var hasMarked = await _context.Markings
                        .AnyAsync(m => m.ScriptId == id && m.ExaminerId == loggedInUserId);

                    if (!isAllocated && !hasMarked)
                    {
                        return StatusCode(403, new { success = false, message = "You do not have permission to access this script PDF." });
                    }
                }
                else
                {
                    return StatusCode(403, new { success = false, message = "Unauthorized access to script PDF." });
                }

                var basePath = _configuration["StorageSettings:BasePath"] ?? "";
                var fullPath = script.CleanPdfUrl;
                
                if (!string.IsNullOrEmpty(basePath) && !Path.IsPathRooted(script.CleanPdfUrl))
                {
                    fullPath = Path.Combine(basePath, script.CleanPdfUrl);
                }

                // Check if file exists
                if (!System.IO.File.Exists(fullPath))
                {
                    return NotFound(new { success = false, message = $"PDF file not found on disk at: {fullPath} (Stored as: {script.CleanPdfUrl})" });
                }

                // Use PhysicalFile with enableRangeProcessing: true for direct kernel streaming and HTTP Range support
                return PhysicalFile(fullPath, "application/pdf", enableRangeProcessing: true);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("paper-counts")]
        public async Task<IActionResult> GetPaperScriptCounts([FromQuery] int paperId, [FromQuery] int? projectId = null)
        {
            try
            {
                var scriptsQuery = _context.Scripts
                    .Where(s => s.ProjectPaper != null && s.ProjectPaper.PaperId == paperId);

                if (projectId.HasValue && projectId.Value > 0)
                {
                    scriptsQuery = scriptsQuery.Where(s => s.ProjectId == projectId.Value || (s.ProjectPaper != null && s.ProjectPaper.ProjectId == projectId.Value));
                }

                var totalScripts = await scriptsQuery.CountAsync();
                var allocatedScripts = await scriptsQuery.CountAsync(s => s.Status == ScriptStatus.allocated);
                var completedScripts = await scriptsQuery.CountAsync(s => s.Status == ScriptStatus.completed);
                var pendingScripts = await scriptsQuery.CountAsync(s => s.Status == ScriptStatus.pending || (s.Status != ScriptStatus.completed && !s.Allocations.Any(a => a.AssignmentStatus)));

                var expertsQuery = _context.PaperExaminers
                    .Where(pe => pe.IsActive && pe.ProjectPaper != null && pe.ProjectPaper.PaperId == paperId);

                if (projectId.HasValue && projectId.Value > 0)
                {
                    expertsQuery = expertsQuery.Where(pe => pe.ProjectId == projectId.Value || (pe.ProjectPaper != null && pe.ProjectPaper.ProjectId == projectId.Value));
                }

                var expertsCount = await expertsQuery.CountAsync();

                return Ok(new
                {
                    success = true,
                    paperId,
                    projectId,
                    totalScripts,
                    pendingScripts,
                    allocatedScripts,
                    completedScripts,
                    expertsCount
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("CREATE_SCRIPT")]
        public async Task<ActionResult<ScriptDto>> CreateScript([FromBody] ScriptDto scriptDto)
        {
            try
            {
                // Resolve ProjectPaper
                ProjectPaper? projectPaper = null;
                if (scriptDto.ProjectPaperId.HasValue && scriptDto.ProjectPaperId.Value > 0)
                {
                    projectPaper = await _context.ProjectPapers
                        .Include(pp => pp.Paper)
                        .Include(pp => pp.Project)
                        .FirstOrDefaultAsync(pp => pp.Id == scriptDto.ProjectPaperId.Value);
                }

                if (projectPaper == null && scriptDto.PaperId > 0)
                {
                    // Check if scriptDto.PaperId was passed as ProjectPaper.Id
                    projectPaper = await _context.ProjectPapers
                        .Include(pp => pp.Paper)
                        .Include(pp => pp.Project)
                        .FirstOrDefaultAsync(pp => pp.Id == scriptDto.PaperId);

                    // If not, check if scriptDto.PaperId is Paper.PaperId
                    if (projectPaper == null)
                    {
                        projectPaper = await _context.ProjectPapers
                            .Include(pp => pp.Paper)
                            .Include(pp => pp.Project)
                            .FirstOrDefaultAsync(pp => pp.PaperId == scriptDto.PaperId);
                    }
                }

                if (projectPaper == null)
                {
                    var paper = await _context.Papers.FindAsync(scriptDto.PaperId);
                    if (paper == null)
                    {
                        return BadRequest(new { success = false, message = "Paper or ProjectPaper not found." });
                    }

                    projectPaper = await _context.ProjectPapers
                        .Include(pp => pp.Paper)
                        .Include(pp => pp.Project)
                        .FirstOrDefaultAsync(pp => pp.PaperId == paper.PaperId);

                    if (projectPaper == null)
                    {
                        return BadRequest(new { success = false, message = $"No active ProjectPaper found for paper '{paper.PaperName}' (ID {paper.PaperId}). Please link paper to a project first." });
                    }
                }

                if (projectPaper.Project != null && !projectPaper.Project.IsActive)
                {
                    return BadRequest(new { success = false, message = "Cannot add scripts to an inactive project." });
                }

                var barcode = !string.IsNullOrWhiteSpace(scriptDto.GeneratedBarcode)
                    ? scriptDto.GeneratedBarcode
                    : (!string.IsNullOrWhiteSpace(scriptDto.InBuiltBarCode) ? scriptDto.InBuiltBarCode : $"SC-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid():N}".Substring(0, 24).ToUpper());

                var script = new Script
                {
                    ProjectPaperId = projectPaper.Id,
                    ProjectId = projectPaper.ProjectId,
                    BatchId = projectPaper.BatchId,
                    InBuiltBarcode = scriptDto.InBuiltBarCode,
                    GeneratedBarcode = barcode,
                    CleanPdfUrl = scriptDto.CleanPdfUrl ?? "",
                    RollNumber = scriptDto.RollNumber ?? barcode,
                    Status = ScriptStatus.pending,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };

                _context.Scripts.Add(script);
                await _context.SaveChangesAsync();

                scriptDto.Id = script.Id;
                scriptDto.ProjectPaperId = projectPaper.Id;
                scriptDto.ProjectId = projectPaper.ProjectId;
                scriptDto.PaperId = projectPaper.PaperId;
                scriptDto.GeneratedBarcode = barcode;

                // As soon as scripts get uploaded/created, trigger auto-allocation if every paper for that project is assigned
                int? targetUniId = projectPaper.Paper?.UniversityId ?? projectPaper.Project?.UniversityId;
                if (targetUniId.HasValue && targetUniId.Value > 0)
                {
                    _dailyAllocationService.TriggerAutoAllocationBackground(targetUniId.Value);
                }

                return CreatedAtAction(nameof(GetScript), new { id = script.Id }, scriptDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk")]
        [HttpPost("bulk-create")]
        [RequirePermission("CREATE_SCRIPT")]
        public async Task<IActionResult> BulkCreateScripts([FromBody] List<ScriptDto> scriptDtos)
        {
            try
            {
                if (scriptDtos == null || !scriptDtos.Any())
                {
                    return BadRequest(new { success = false, message = "No scripts provided." });
                }

                var allProjectPapers = await _context.ProjectPapers
                    .Include(pp => pp.Paper)
                    .Include(pp => pp.Project)
                    .ToListAsync();

                var createdScripts = new List<Script>();
                var targetUniIds = new HashSet<int>();

                foreach (var dto in scriptDtos)
                {
                    ProjectPaper? pp = null;
                    if (dto.ProjectPaperId.HasValue && dto.ProjectPaperId.Value > 0)
                    {
                        pp = allProjectPapers.FirstOrDefault(p => p.Id == dto.ProjectPaperId.Value);
                    }
                    if (pp == null && dto.PaperId > 0)
                    {
                        pp = allProjectPapers.FirstOrDefault(p => p.Id == dto.PaperId) 
                             ?? allProjectPapers.FirstOrDefault(p => p.PaperId == dto.PaperId);
                    }

                    if (pp == null) continue;
                    if (pp.Project != null && !pp.Project.IsActive) continue;

                    var barcode = !string.IsNullOrWhiteSpace(dto.GeneratedBarcode)
                        ? dto.GeneratedBarcode
                        : (!string.IsNullOrWhiteSpace(dto.InBuiltBarCode) ? dto.InBuiltBarCode : $"SC-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid():N}".Substring(0, 24).ToUpper());

                    var script = new Script
                    {
                        ProjectPaperId = pp.Id,
                        ProjectId = pp.ProjectId,
                        BatchId = pp.BatchId,
                        InBuiltBarcode = dto.InBuiltBarCode,
                        GeneratedBarcode = barcode,
                        CleanPdfUrl = dto.CleanPdfUrl ?? "",
                        RollNumber = dto.RollNumber ?? barcode,
                        Status = ScriptStatus.pending,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };

                    createdScripts.Add(script);

                    int? uniId = pp.Paper?.UniversityId ?? pp.Project?.UniversityId;
                    if (uniId.HasValue && uniId.Value > 0)
                    {
                        targetUniIds.Add(uniId.Value);
                    }
                }

                if (!createdScripts.Any())
                {
                    return BadRequest(new { success = false, message = "No valid scripts could be mapped to existing project papers." });
                }

                await _context.Scripts.AddRangeAsync(createdScripts);
                await _context.SaveChangesAsync();

                // Trigger auto allocation for all affected universities as soon as scripts are uploaded
                foreach (var uniId in targetUniIds)
                {
                    _dailyAllocationService.TriggerAutoAllocationBackground(uniId);
                }

                return Ok(new
                {
                    success = true,
                    count = createdScripts.Count,
                    message = $"Successfully uploaded {createdScripts.Count} scripts and triggered auto-allocation for eligible projects."
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("upload")]
        [HttpPost("bulk-upload")]
        [RequirePermission("CREATE_SCRIPT")]
        public async Task<IActionResult> UploadScripts(
            [FromQuery] int? projectId,
            [FromQuery] int? paperId,
            [FromQuery] int? projectPaperId,
            List<IFormFile> files)
        {
            try
            {
                if (files == null || !files.Any())
                {
                    return BadRequest(new { success = false, message = "No files uploaded." });
                }

                ProjectPaper? targetProjectPaper = null;
                if (projectPaperId.HasValue && projectPaperId.Value > 0)
                {
                    targetProjectPaper = await _context.ProjectPapers
                        .Include(pp => pp.Paper)
                        .Include(pp => pp.Project)
                        .FirstOrDefaultAsync(pp => pp.Id == projectPaperId.Value);
                }
                else if (paperId.HasValue && paperId.Value > 0)
                {
                    var ppQuery = _context.ProjectPapers
                        .Include(pp => pp.Paper)
                        .Include(pp => pp.Project)
                        .Where(pp => pp.PaperId == paperId.Value || pp.Id == paperId.Value);

                    if (projectId.HasValue && projectId.Value > 0)
                    {
                        ppQuery = ppQuery.Where(pp => pp.ProjectId == projectId.Value);
                    }

                    targetProjectPaper = await ppQuery.FirstOrDefaultAsync();
                }

                if (projectId.HasValue && projectId.Value > 0)
                {
                    var proj = await _context.Projects.FindAsync(projectId.Value);
                    if (proj != null && !proj.IsActive)
                    {
                        return BadRequest(new { success = false, message = "Cannot upload scripts for an inactive project." });
                    }
                }

                if (targetProjectPaper?.Project != null && !targetProjectPaper.Project.IsActive)
                {
                    return BadRequest(new { success = false, message = "Cannot upload scripts for an inactive project." });
                }

                var basePath = _configuration["StorageSettings:BasePath"] 
                    ?? _configuration["StorageSettings:BaseOsmPath"] 
                    ?? Path.Combine(_environment.WebRootPath ?? Path.Combine(Directory.GetCurrentDirectory(), "wwwroot"), "storage");

                var uploadedScripts = new List<Script>();
                var targetUniIds = new HashSet<int>();

                var candidateProjectPapers = targetProjectPaper != null 
                    ? new List<ProjectPaper> { targetProjectPaper } 
                    : await _context.ProjectPapers
                        .Include(pp => pp.Paper)
                        .Include(pp => pp.Project)
                        .Where(p => !projectId.HasValue || p.ProjectId == projectId.Value)
                        .ToListAsync();

                foreach (var file in files)
                {
                    if (file == null || file.Length == 0) continue;

                    var fileExt = Path.GetExtension(file.FileName).ToLowerInvariant();
                    if (fileExt != ".pdf") continue; // Enforce only PDF answer scripts

                    var originalFileName = Path.GetFileName(file.FileName);
                    var fileNameWithoutExt = Path.GetFileNameWithoutExtension(originalFileName)?.Trim() ?? "";

                    var pp = targetProjectPaper;
                    if (pp == null)
                    {
                        var tokens = fileNameWithoutExt.Split(new[] { '_', '-', ' ', '.' }, StringSplitOptions.RemoveEmptyEntries);

                        // Exact tokenized or exact name match to prevent substring misattachment (M9.1)
                        pp = candidateProjectPapers.FirstOrDefault(p =>
                            (p.CatchNo != null && tokens.Any(t => string.Equals(t, p.CatchNo, StringComparison.OrdinalIgnoreCase))) ||
                            (p.Paper != null && !string.IsNullOrEmpty(p.Paper.PaperCode) && tokens.Any(t => string.Equals(t, p.Paper.PaperCode, StringComparison.OrdinalIgnoreCase))) ||
                            (p.CatchNo != null && string.Equals(fileNameWithoutExt, p.CatchNo, StringComparison.OrdinalIgnoreCase)) ||
                            (p.Paper != null && !string.IsNullOrEmpty(p.Paper.PaperCode) && string.Equals(fileNameWithoutExt, p.Paper.PaperCode, StringComparison.OrdinalIgnoreCase)));
                    }

                    if (pp == null) continue;
                    if (pp.Project != null && !pp.Project.IsActive) continue;

                    var pId = pp.ProjectId;
                    var papId = pp.PaperId;
                    var targetFolder = Path.Combine(basePath, "osm", pId.ToString(), papId.ToString(), "cleancopies");
                    if (!Directory.Exists(targetFolder))
                    {
                        Directory.CreateDirectory(targetFolder);
                    }

                    var uniqueFileName = $"{Guid.NewGuid():N}_{originalFileName}";
                    var filePath = Path.Combine(targetFolder, uniqueFileName);
                    var fileUrl = $"/osm/{pId}/{papId}/cleancopies/{uniqueFileName}";

                    using (var fileStream = new FileStream(filePath, FileMode.Create))
                    {
                        await file.CopyToAsync(fileStream);
                    }

                    var barcode = fileNameWithoutExt.Length >= 6 
                        ? fileNameWithoutExt 
                        : $"SC-{DateTime.UtcNow:yyyyMMddHHmmss}-{Guid.NewGuid():N}".Substring(0, 24).ToUpper();

                    var script = new Script
                    {
                        ProjectPaperId = pp.Id,
                        ProjectId = pp.ProjectId,
                        BatchId = pp.BatchId,
                        InBuiltBarcode = barcode,
                        GeneratedBarcode = barcode,
                        CleanPdfUrl = fileUrl,
                        RollNumber = barcode,
                        Status = ScriptStatus.pending,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };

                    uploadedScripts.Add(script);

                    int? uniId = pp.Paper?.UniversityId ?? pp.Project?.UniversityId;
                    if (uniId.HasValue && uniId.Value > 0)
                    {
                        targetUniIds.Add(uniId.Value);
                    }
                }

                if (!uploadedScripts.Any())
                {
                    return BadRequest(new { success = false, message = "Could not map uploaded files to any project paper. Please specify projectPaperId or paperId." });
                }

                await _context.Scripts.AddRangeAsync(uploadedScripts);
                await _context.SaveChangesAsync();

                // Trigger auto allocation for all affected universities as soon as scripts are uploaded
                foreach (var uniId in targetUniIds)
                {
                    _dailyAllocationService.TriggerAutoAllocationBackground(uniId);
                }

                return Ok(new
                {
                    success = true,
                    count = uploadedScripts.Count,
                    message = $"Uploaded {uploadedScripts.Count} scripts and triggered auto-allocation for eligible projects."
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id:int}")]
        [RequirePermission("UPDATE_SCRIPT")]
        public async Task<IActionResult> UpdateScript(int id, [FromBody] ScriptStatusUpdateRequest request)
        {
            try
            {
                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int loggedInUserId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var currentUser = await _context.Users.FindAsync(loggedInUserId);
                if (currentUser == null)
                {
                    return Unauthorized(new { success = false, message = "User not found" });
                }

                var existingScript = await _context.Scripts
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Project)
                    .FirstOrDefaultAsync(s => s.Id == id);

                if (existingScript == null)
                    return NotFound(new { success = false, message = "Script not found" });

                if (loggedInUserType == "coordinator")
                {
                    int? scriptUnivId = existingScript.ProjectPaper?.Paper?.UniversityId 
                                     ?? existingScript.ProjectPaper?.Project?.UniversityId;
                    if (scriptUnivId.HasValue && scriptUnivId != currentUser.UniversityId)
                    {
                        return StatusCode(403, new { success = false, message = "Coordinators can only update scripts for their own university." });
                    }
                }

                // Enforce state machine transitions
                if (existingScript.Status == ScriptStatus.completed && request.Status != ScriptStatus.completed)
                {
                    if (existingScript.IsReEvaluationRequested != true && loggedInUserType != "admin")
                    {
                        return BadRequest(new { success = false, message = "Completed scripts cannot be reverted unless re-evaluation is requested." });
                    }
                    existingScript.SubmittedAt = null;
                }
                else if (request.Status == ScriptStatus.completed)
                {
                    existingScript.SubmittedAt = DateTime.UtcNow;
                }

                existingScript.Status = request.Status;
                existingScript.Remarks = request.Remarks;
                existingScript.UpdatedAt = DateTime.UtcNow;

                _context.Scripts.Update(existingScript);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Script updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id:int}/assign")]
        [RequirePermission("CREATE_ALLOCATION", "UPDATE_ALLOCATION")]
        public async Task<IActionResult> AssignScript(int id, [FromBody] AssignScriptRequest request)
        {
            try
            {
                var (userId, userType) = _scriptSecurityService.GetUserInfo(User);
                if (userType == "coordinator")
                {
                    var coordUniId = await _scriptSecurityService.GetUserUniversityIdAsync(User);
                    var scriptUniId = await _context.Scripts
                        .Where(s => s.Id == id)
                        .Select(s => (int?)(s.ProjectPaper != null && s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.UniversityId : (s.Project != null ? s.Project.UniversityId : null)))
                        .FirstOrDefaultAsync();

                    if (!coordUniId.HasValue || !scriptUniId.HasValue || coordUniId.Value != scriptUniId.Value)
                    {
                        return StatusCode(403, new { success = false, message = "Access denied. You can only assign scripts belonging to your university." });
                    }
                }

                var script = await _context.Scripts
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .FirstOrDefaultAsync(s => s.Id == id);
                
                if (script == null)
                    return NotFound(new { success = false, message = "Script not found" });

                // Verify examiner exists
                var examiner = await _context.Users.FindAsync(request.ExaminerId);
                if (examiner == null)
                    return BadRequest(new { success = false, message = "Examiner not found" });

                // Create allocation
                var allocation = new Allocation
                {
                    ScriptId = id,
                    ExaminerId = request.ExaminerId,
                    ProjectId = script.ProjectId ?? script.ProjectPaper?.ProjectId,
                    AllocatedAt = DateTime.UtcNow,
                    Status = AllocationStatus.allocated,
                    AssignmentStatus = true
                };

                _context.Allocations.Add(allocation);
                script.Status = ScriptStatus.allocated;
                script.UpdatedAt = DateTime.UtcNow;

                _context.Scripts.Update(script);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Script assigned successfully", allocationId = allocation.AllocationId });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("examiner/{examinerId}")]
        public async Task<ActionResult<object>> GetExaminerScripts(
            int examinerId,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string search = "",
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] string? statusFilter = null,
            [FromQuery] int? subjectFilter = null,
            [FromQuery] bool summaryOnly = false)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewExaminerScriptsAsync(User, examinerId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }
                var allocations = await _context.Allocations
                    .AsNoTracking()
                    .Where(a => a.ExaminerId == examinerId)
                    .ToListAsync();

                var scriptIds = allocations.Select(a => a.ScriptId).ToList();

                var query = _context.Scripts
                    .AsNoTracking()
                    .Where(s => scriptIds.Contains(s.Id));

                if (!string.IsNullOrEmpty(statusFilter) && !string.Equals(statusFilter, "all", StringComparison.OrdinalIgnoreCase))
                {
                    var normalizedStatus = statusFilter.Trim().Replace("-", "_").Replace(" ", "_").ToLowerInvariant();
                    if (normalizedStatus == "pending" || normalizedStatus == "allocated")
                    {
                        query = query.Where(s =>
                            (s.Status == ScriptStatus.pending || s.Status == ScriptStatus.allocated) &&
                            !_context.Markings.Any(m =>
                                m.ScriptId == s.Id &&
                                m.ExaminerId == examinerId &&
                                (m.Status == MarkingStatus.draft || m.Status == MarkingStatus.in_progress || m.Status == MarkingStatus.submitted)));
                    }
                    else if (normalizedStatus == "marking" || normalizedStatus == "in_progress" || normalizedStatus == "draft")
                    {
                        query = query.Where(s =>
                            s.Status != ScriptStatus.completed &&
                            (s.Status == ScriptStatus.marking ||
                             s.Status == ScriptStatus.in_progress ||
                             _context.Markings.Any(m =>
                                 m.ScriptId == s.Id &&
                                 m.ExaminerId == examinerId &&
                                 (m.Status == MarkingStatus.draft || m.Status == MarkingStatus.in_progress))));
                    }
                    else if (normalizedStatus == "completed" || normalizedStatus == "submitted")
                    {
                        query = query.Where(s =>
                            s.Status == ScriptStatus.completed ||
                            _context.Markings.Any(m =>
                                m.ScriptId == s.Id &&
                                m.ExaminerId == examinerId &&
                                m.Status == MarkingStatus.submitted));
                    }
                    else if (Enum.TryParse<ScriptStatus>(normalizedStatus, true, out var parsedFilter))
                    {
                        query = query.Where(s => s.Status == parsedFilter);
                    }
                }

                if (subjectFilter.HasValue)
                {
                    query = query.Where(s => s.ProjectPaper.Paper != null && (s.ProjectPaper.Paper.SubjectPapers.Any(sp => sp.SubjectId == subjectFilter.Value)));
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var s = search.ToLower();
                    query = query.Where(sc => 
                        (sc.RollNumber != null && sc.RollNumber.ToLower().Contains(s)) ||
                        (sc.GeneratedBarcode != null && sc.GeneratedBarcode.ToLower().Contains(s))
                    );
                }

                var totalCount = await query.CountAsync();

                // Lightweight dashboard summary mode: return only the fields used on Examiner Dashboard
                if (summaryOnly || pageSize >= 500)
                {
                    var summaryQuery = query.Select(s => new
                    {
                        id = s.Id,
                        status = _context.Markings.Any(m => m.ScriptId == s.Id && m.ExaminerId == examinerId && m.Status == MarkingStatus.submitted)
                            ? ScriptStatus.completed
                            : (s.Status != ScriptStatus.completed && (s.Status == ScriptStatus.marking || s.Status == ScriptStatus.in_progress || _context.Markings.Any(m => m.ScriptId == s.Id && m.ExaminerId == examinerId && (m.Status == MarkingStatus.draft || m.Status == MarkingStatus.in_progress))))
                                ? ScriptStatus.in_progress
                                : s.Status,
                        totalMarks = s.TotalMarks,
                        paperId = s.ProjectPaper != null ? (int?)s.ProjectPaper.PaperId : null,
                        paperName = s.ProjectPaper != null && s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.PaperName : null,
                        paperCode = s.ProjectPaper != null && s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.PaperCode : null,
                        subjectId = s.ProjectPaper != null && s.ProjectPaper.Paper != null 
                            ? s.ProjectPaper.Paper.SubjectPapers.Select(sp => (int?)sp.SubjectId).FirstOrDefault() 
                            : null
                    });

                    page = Math.Max(1, page);
                    int clampedPageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);
                    var summaryItems = await summaryQuery.Skip((page - 1) * clampedPageSize).Take(clampedPageSize).ToListAsync();

                    return Ok(new
                    {
                        items = summaryItems,
                        totalCount = totalCount,
                        page = page,
                        pageSize = clampedPageSize,
                        totalPages = (int)Math.Ceiling((double)totalCount / clampedPageSize)
                    });
                }

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                // Full DTO query with entity relations for detailed paginated list (e.g. Scripts table)
                IQueryable<Script> detailedQuery = query
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                        .ThenInclude(p => p.SubjectPapers)
                            .ThenInclude(sp => sp.Subject);

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("rollNumber", StringComparison.OrdinalIgnoreCase))
                        detailedQuery = isDesc ? detailedQuery.OrderByDescending(s => s.RollNumber) : detailedQuery.OrderBy(s => s.RollNumber);
                    else if (sortField.Equals("barcode", StringComparison.OrdinalIgnoreCase))
                        detailedQuery = isDesc ? detailedQuery.OrderByDescending(s => s.GeneratedBarcode) : detailedQuery.OrderBy(s => s.GeneratedBarcode);
                    else if (sortField.Equals("paperName", StringComparison.OrdinalIgnoreCase))
                        detailedQuery = isDesc ? detailedQuery.OrderByDescending(s => s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.PaperName : "") : detailedQuery.OrderBy(s => s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.PaperName : "");
                    else if (sortField.Equals("status", StringComparison.OrdinalIgnoreCase))
                    {
                        detailedQuery = isDesc
                            ? detailedQuery.OrderByDescending(s =>
                                _context.Markings.Any(m => m.ScriptId == s.Id && m.ExaminerId == examinerId && m.Status == MarkingStatus.submitted)
                                    ? 2
                                    : (s.Status != ScriptStatus.completed && (s.Status == ScriptStatus.marking || s.Status == ScriptStatus.in_progress || _context.Markings.Any(m => m.ScriptId == s.Id && m.ExaminerId == examinerId && (m.Status == MarkingStatus.draft || m.Status == MarkingStatus.in_progress))))
                                        ? 1
                                        : 0)
                            : detailedQuery.OrderBy(s =>
                                _context.Markings.Any(m => m.ScriptId == s.Id && m.ExaminerId == examinerId && m.Status == MarkingStatus.submitted)
                                    ? 2
                                    : (s.Status != ScriptStatus.completed && (s.Status == ScriptStatus.marking || s.Status == ScriptStatus.in_progress || _context.Markings.Any(m => m.ScriptId == s.Id && m.ExaminerId == examinerId && (m.Status == MarkingStatus.draft || m.Status == MarkingStatus.in_progress))))
                                        ? 1
                                        : 0);
                    }
                    else if (sortField.Equals("submittedAt", StringComparison.OrdinalIgnoreCase))
                        detailedQuery = isDesc ? detailedQuery.OrderByDescending(s => s.SubmittedAt ?? s.CreatedAt) : detailedQuery.OrderBy(s => s.SubmittedAt ?? s.CreatedAt);
                    else if (sortField.Equals("totalMarks", StringComparison.OrdinalIgnoreCase))
                        detailedQuery = isDesc ? detailedQuery.OrderByDescending(s => s.TotalMarks) : detailedQuery.OrderBy(s => s.TotalMarks);
                    else
                        detailedQuery = detailedQuery.OrderByDescending(s => s.CreatedAt);
                }
                else
                {
                    detailedQuery = detailedQuery.OrderByDescending(s => s.CreatedAt);
                }

                var scripts = await detailedQuery
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var pageScriptIds = scripts.Select(s => s.Id).ToList();
                var examinerMarkings = await _context.Markings
                    .AsNoTracking()
                    .Where(m => m.ExaminerId == examinerId && pageScriptIds.Contains(m.ScriptId))
                    .OrderByDescending(m => m.Status == MarkingStatus.submitted)
                    .ThenByDescending(m => m.UpdatedAt)
                    .ToListAsync();

                var scriptDtos = scripts.Select(s => {
                    var alloc = allocations.FirstOrDefault(a => a.ScriptId == s.Id);
                    var marking = examinerMarkings.FirstOrDefault(m => m.ScriptId == s.Id);
                    var effectiveStatus = marking?.Status == MarkingStatus.submitted
                        ? ScriptStatus.completed
                        : (s.Status != ScriptStatus.completed &&
                           (s.Status == ScriptStatus.marking ||
                            s.Status == ScriptStatus.in_progress ||
                            marking?.Status == MarkingStatus.draft ||
                            marking?.Status == MarkingStatus.in_progress))
                            ? ScriptStatus.in_progress
                            : s.Status;
                    var subjectPaper = s.ProjectPaper?.Paper?.SubjectPapers?.FirstOrDefault();
                    return new ScriptDto
                    {
                        Id = s.Id,
                        GeneratedBarcode = s.GeneratedBarcode,
                        InBuiltBarCode = s.InBuiltBarcode,
                        PaperId = s.ProjectPaper.PaperId,
                        ProjectPaperId = s.ProjectPaperId,
                        ProjectId = s.ProjectId ?? s.ProjectPaper?.ProjectId,
                        BatchId = s.BatchId ?? s.ProjectPaper?.BatchId,
                        MaxMarks = s.ProjectPaper?.Paper?.MaxMarks ?? 100,
                        CleanPdfUrl = s.CleanPdfUrl,
                        Status = effectiveStatus,
                        IsReEvaluationRequested = s.IsReEvaluationRequested,
                        RollNumber = s.RollNumber,
                        TotalMarks = s.TotalMarks,
                        Percentage = s.Percentage,
                        Remarks = s.Remarks,
                        SubmittedAt = s.SubmittedAt,
                        AllocationId = alloc?.AllocationId,
                        PaperName = s.ProjectPaper?.Paper?.PaperName,
                        PaperCode = s.ProjectPaper?.Paper?.PaperCode,
                        SubjectId = subjectPaper?.SubjectId,
                        SubjectName = subjectPaper?.Subject?.SubName,
                        QuestionPaperPdfUrl = s.ProjectPaper?.QuestionPaperPdfUrl
                    };
                }).ToList();

                var totalPages = pageSize > 0 ? (int)Math.Ceiling((double)totalCount / pageSize) : 1;

                return Ok(new
                {
                    items = scriptDtos,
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

        [HttpGet("paper/{paperId}")]
        public async Task<ActionResult<IEnumerable<ScriptDto>>> GetPaperScripts(int paperId)
        {
            try
            {
                var (allowed, reason, statusCode) = await _scriptSecurityService.CanViewPaperScriptsAsync(User, paperId);
                if (!allowed)
                {
                    return StatusCode(statusCode, new { success = false, message = reason });
                }

                var (userId, userType) = _scriptSecurityService.GetUserInfo(User);
                var query = _context.Scripts
                    .Where(s => s.ProjectPaper.PaperId == paperId);

                if (userType == "examiner" && userId.HasValue)
                {
                    var allocatedScriptIds = await _context.Allocations
                        .Where(a => a.ExaminerId == userId.Value && a.AssignmentStatus)
                        .Select(a => a.ScriptId)
                        .ToListAsync();
                    query = query.Where(s => allocatedScriptIds.Contains(s.Id));
                }

                var scripts = await query
                    .Include(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                    .OrderByDescending(s => s.CreatedAt)
                    .ToListAsync();

                var scriptDtos = scripts.Select(s => new ScriptDto
                {
                    Id = s.Id,
                    GeneratedBarcode = s.GeneratedBarcode,
                    CleanPdfUrl = s.CleanPdfUrl,
                    PaperId = s.ProjectPaper.PaperId,
                    ProjectPaperId = s.ProjectPaperId,
                    ProjectId = s.ProjectId ?? s.ProjectPaper?.ProjectId,
                    InBuiltBarCode = s.InBuiltBarcode,
                    Status = s.Status,
                    IsReEvaluationRequested = s.IsReEvaluationRequested,
                    RollNumber = s.RollNumber,
                    TotalMarks = s.TotalMarks,
                    Percentage = s.Percentage,
                    Remarks = s.Remarks,
                    SubmittedAt = s.SubmittedAt,
                    QuestionPaperPdfUrl = s.ProjectPaper?.QuestionPaperPdfUrl
                }).ToList();

                return Ok(scriptDtos);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// GET /api/scripts/pending (also supports /api/scripts/unallocated)
        /// Retrieves pending scripts university-wise:
        /// Script -> ProjectPaper -> Paper -> UniversityId.
        /// Resolves logged-in user's UniversityId from Users table,
        /// and identifies scripts that are pending allocation.
        /// </summary>
        [HttpGet("pending")]
        [HttpGet("unallocated")]
        [RequirePermission("READ_SCRIPT", "READ_ALLOCATION")]
        public async Task<IActionResult> GetPendingScripts(
            [FromQuery] int? projectId = null,
            [FromQuery] int? paperId = null,
            [FromQuery] int? universityId = null,
            [FromQuery] string search = "",
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 50)
        {
            try
            {
                if (pageSize <= 0) pageSize = 50;
                if (pageSize > 500) pageSize = 500;
                if (page <= 0) page = 1;

                var (currentUserId, currentUserType) = _scriptSecurityService.GetUserInfo(User);

                // 1. Get logged-in user's UniversityId
                int? targetUniversityId = universityId;
                if (currentUserType == "coordinator")
                {
                    var coordUniId = await _scriptSecurityService.GetUserUniversityIdAsync(User);
                    if (!coordUniId.HasValue || coordUniId.Value <= 0)
                    {
                        return StatusCode(403, new { success = false, message = "Access denied. Coordinator has no assigned university." });
                    }
                    targetUniversityId = coordUniId.Value;
                }
                else if (!targetUniversityId.HasValue || targetUniversityId.Value <= 0)
                {
                    targetUniversityId = await _scriptSecurityService.GetUserUniversityIdAsync(User);
                }

                // 2. Base query: Scripts -> ProjectPaper -> Paper
                var query = _context.Scripts
                    .Include(s => s.ProjectPaper)
                        .ThenInclude(pp => pp.Paper)
                    .Include(s => s.ProjectPaper)
                        .ThenInclude(pp => pp.Project)
                    .AsQueryable();

                // 3. Filter by UniversityId on Paper
                if (targetUniversityId.HasValue && targetUniversityId.Value > 0)
                {
                    query = query.Where(s => s.ProjectPaper != null && 
                                             s.ProjectPaper.Paper != null && 
                                             s.ProjectPaper.Paper.UniversityId == targetUniversityId.Value);
                }

                // 4. Filter by ProjectId if provided
                if (projectId.HasValue && projectId.Value > 0)
                {
                    query = query.Where(s => s.ProjectPaper != null && s.ProjectPaper.ProjectId == projectId.Value);
                }

                // 5. Filter by PaperId if provided
                if (paperId.HasValue && paperId.Value > 0)
                {
                    query = query.Where(s => s.ProjectPaper != null && s.ProjectPaper.PaperId == paperId.Value);
                }

                // 6. Check in Allocations: which scripts are assigned, and the ones NOT assigned are unallocated
                query = query.Where(s => !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus) 
                                      && s.Status != ScriptStatus.completed);

                // Optional Search by barcode, paper code, roll number, or catch no
                if (!string.IsNullOrWhiteSpace(search))
                {
                    var sLower = search.ToLower();
                    query = query.Where(s => 
                        (s.GeneratedBarcode != null && s.GeneratedBarcode.ToLower().Contains(sLower)) ||
                        (s.InBuiltBarcode != null && s.InBuiltBarcode.ToLower().Contains(sLower)) ||
                        (s.RollNumber != null && s.RollNumber.ToLower().Contains(sLower)) ||
                        (s.ProjectPaper != null && s.ProjectPaper.Paper != null && 
                            (s.ProjectPaper.Paper.PaperCode.ToLower().Contains(sLower) || 
                             s.ProjectPaper.Paper.PaperName.ToLower().Contains(sLower))) ||
                        (s.ProjectPaper != null && s.ProjectPaper.CatchNo != null && s.ProjectPaper.CatchNo.ToLower().Contains(sLower))
                    );
                }

                var totalCount = await query.CountAsync();

                // Paginated scripts list
                var scripts = await query
                    .OrderByDescending(s => s.CreatedAt)
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .Select(s => new
                    {
                        id = s.Id,
                        generatedBarcode = s.GeneratedBarcode,
                        inBuiltBarcode = s.InBuiltBarcode,
                        rollNumber = s.RollNumber,
                        cleanPdfUrl = s.CleanPdfUrl,
                        status = s.Status.ToString(),
                        projectPaperId = s.ProjectPaperId,
                        paperId = s.ProjectPaper != null ? s.ProjectPaper.PaperId : 0,
                        paperCode = s.ProjectPaper != null && s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.PaperCode : "",
                        paperName = s.ProjectPaper != null && s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.PaperName : "",
                        catchNo = s.ProjectPaper != null ? s.ProjectPaper.CatchNo : "",
                        projectId = s.ProjectPaper != null ? s.ProjectPaper.ProjectId : 0,
                        projectName = s.ProjectPaper != null && s.ProjectPaper.Project != null ? s.ProjectPaper.Project.ProjectName : "",
                        universityId = s.ProjectPaper != null && s.ProjectPaper.Paper != null ? s.ProjectPaper.Paper.UniversityId : null,
                        createdAt = s.CreatedAt
                    })
                    .ToListAsync();

                // Grouped summary by paper (for convenient rendering in Script Allocation UI table):
                // Include all active project papers for this project (or all papers that have scripts)
                // so that the allocation table remains visible with full counts even when all scripts are allocated.
                List<int> paperIds;
                if (paperId.HasValue && paperId.Value > 0)
                {
                    paperIds = new List<int> { paperId.Value };
                }
                else if (projectId.HasValue && projectId.Value > 0)
                {
                    paperIds = await _context.ProjectPapers
                        .Where(pp => pp.ProjectId == projectId.Value && pp.IsActive)
                        .Select(pp => pp.PaperId)
                        .Distinct()
                        .ToListAsync();
                }
                else
                {
                    var allScriptsPaperQuery = _context.Scripts
                        .Include(s => s.ProjectPaper)
                            .ThenInclude(pp => pp.Paper)
                        .AsQueryable();

                    if (targetUniversityId.HasValue && targetUniversityId.Value > 0)
                    {
                        allScriptsPaperQuery = allScriptsPaperQuery.Where(s => s.ProjectPaper != null && 
                                                                               s.ProjectPaper.Paper != null && 
                                                                               s.ProjectPaper.Paper.UniversityId == targetUniversityId.Value);
                    }

                    paperIds = await allScriptsPaperQuery
                        .Where(s => s.ProjectPaper != null)
                        .Select(s => s.ProjectPaper.PaperId)
                        .Distinct()
                        .ToListAsync();
                }

                var papersSummary = new List<object>();
                if (paperIds.Count > 0)
                {
                    var papersQuery = _context.Papers
                        .Where(p => paperIds.Contains(p.PaperId))
                        .Where(p => p.ProjectPapers.Any(pp => (!projectId.HasValue || pp.ProjectId == projectId.Value) &&
                                                              pp.QuestionPaperPdfUrl != null && pp.QuestionPaperPdfUrl != "" &&
                                                              pp.CatchNo != null && pp.CatchNo != "" &&
                                                              (pp.IsSectionConfigured || (pp.BatchId.HasValue && pp.BatchId.Value > 0)))
                                 && _context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (!projectId.HasValue || pe.ProjectPaper.ProjectId == projectId.Value) && pe.IsActive));

                    if (!string.IsNullOrWhiteSpace(search))
                    {
                        var sLower = search.ToLower();
                        papersQuery = papersQuery.Where(p => 
                            p.PaperCode.ToLower().Contains(sLower) || 
                            p.PaperName.ToLower().Contains(sLower) ||
                            p.ProjectPapers.Any(pp => (!projectId.HasValue || pp.ProjectId == projectId.Value) && pp.CatchNo != null && pp.CatchNo.ToLower().Contains(sLower)));
                    }

                    papersSummary = await papersQuery
                        .Select(p => new
                        {
                            paperId = p.PaperId,
                            projectPaperId = p.ProjectPapers.Where(pp => !projectId.HasValue || pp.ProjectId == projectId.Value).Select(pp => pp.Id).FirstOrDefault(),
                            paperCode = p.PaperCode,
                            paperName = p.PaperName,
                            catchNo = p.ProjectPapers.Where(pp => !projectId.HasValue || pp.ProjectId == projectId.Value).Select(pp => pp.CatchNo).FirstOrDefault() ?? "",
                            questionPaperPdfUrl = p.ProjectPapers.Where(pp => !projectId.HasValue || pp.ProjectId == projectId.Value).Select(pp => pp.QuestionPaperPdfUrl).FirstOrDefault() ?? "",
                            projectId = projectId ?? p.ProjectPapers.Select(pp => pp.ProjectId).FirstOrDefault(),
                            universityId = p.UniversityId,
                            maxMarks = p.MaxMarks,
                            totalScripts = _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (!projectId.HasValue || s.ProjectPaper.ProjectId == projectId.Value)),
                            allocatedScripts = _context.Allocations.Count(a => a.Script.ProjectPaper.PaperId == p.PaperId && a.AssignmentStatus && (!projectId.HasValue || a.Script.ProjectPaper.ProjectId == projectId.Value)),
                            pendingScripts = _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (!projectId.HasValue || s.ProjectPaper.ProjectId == projectId.Value) && !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus)),
                            isSectionsConfigured = p.ProjectPapers.Any(pp => (!projectId.HasValue || pp.ProjectId == projectId.Value) && (pp.IsSectionConfigured || (pp.BatchId.HasValue && pp.BatchId.Value > 0))),
                            expertsCount = _context.PaperExaminers.Count(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (!projectId.HasValue || pe.ProjectPaper.ProjectId == projectId.Value))
                        })
                        .ToListAsync<object>();
                }

                // University Name
                string universityName = "";
                if (targetUniversityId.HasValue)
                {
                    universityName = await _context.Universities
                        .Where(u => u.UniversityId == targetUniversityId.Value)
                        .Select(u => u.UniversityName)
                        .FirstOrDefaultAsync() ?? "";
                }

                var totalPages = pageSize > 0 ? (int)Math.Ceiling((double)totalCount / pageSize) : 1;

                return Ok(new
                {
                    success = true,
                    universityId = targetUniversityId,
                    universityName = universityName,
                    totalCount = totalCount,
                    totalPendingScripts = totalCount,
                    totalUnallocatedScripts = totalCount,
                    page = page,
                    pageSize = pageSize,
                    totalPages = totalPages,
                    items = scripts,
                    papers = papersSummary
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }
}
