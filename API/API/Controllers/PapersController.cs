using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Hosting;
using System.IO;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Services;
using API.Attributes;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class PapersController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IWebHostEnvironment _environment;
        private readonly Microsoft.Extensions.Configuration.IConfiguration _configuration;
        private readonly IDailyAllocationService _dailyAllocationService;
        private readonly ISectionBatchGuardService _sectionBatchGuardService;

        public PapersController(
            ApplicationDbContext context, 
            IWebHostEnvironment environment, 
            Microsoft.Extensions.Configuration.IConfiguration configuration,
            IDailyAllocationService dailyAllocationService,
            ISectionBatchGuardService sectionBatchGuardService)
        {
            _context = context;
            _environment = environment;
            _configuration = configuration;
            _dailyAllocationService = dailyAllocationService;
            _sectionBatchGuardService = sectionBatchGuardService;
        }

        [HttpGet("dashboard-stats")]
        public async Task<IActionResult> GetProjectDashboardPapers(
            [FromQuery] int projectId,
            [FromQuery] int? universityId = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string search = "",
            [FromQuery] bool? isActive = null,
            [FromQuery] string sortField = "",
            [FromQuery] string sortOrder = "",
            [FromQuery] string statusFilter = "",
            [FromQuery] int? subjectId = null,
            [FromQuery] string? subjectName = null,
            [FromQuery] string? paperCode = null,
            [FromQuery] string? paperName = null,
            [FromQuery] string? catchNo = null,
            [FromQuery] bool? forAllocation = null,
            [FromQuery] string? qpStatus = null,
            [FromQuery] string? examinerFilter = null)
        {
            try
            {
                // Ensure pageSize is within reasonable bounds
                if (pageSize <= 0) pageSize = 10;
                if (pageSize > 100) pageSize = 100;
                if (page <= 0) page = 1;

                // Resolve logged-in user's UniversityId
                int? targetUniversityId = universityId;
                if (!targetUniversityId.HasValue || targetUniversityId.Value <= 0)
                {
                    var loggedInUserIdStr = User.FindFirst("id")?.Value;
                    if (int.TryParse(loggedInUserIdStr, out int userId))
                    {
                        var userRecord = await _context.Users
                            .Where(u => u.Id == userId)
                            .Select(u => new { u.UniversityId })
                            .FirstOrDefaultAsync();

                        if (userRecord?.UniversityId != null && userRecord.UniversityId > 0)
                        {
                            targetUniversityId = userRecord.UniversityId;
                        }
                    }
                }

                var query = _context.Papers.AsQueryable();

                if (projectId > 0)
                {
                    query = query.Where(p => p.ProjectPapers.Any(pp => pp.ProjectId == projectId));
                }
                else if (targetUniversityId.HasValue && targetUniversityId.Value > 0)
                {
                    query = query.Where(p => p.UniversityId == targetUniversityId.Value || p.ProjectPapers.Any(pp => pp.Project.UniversityId == targetUniversityId.Value));
                }

                if (subjectId.HasValue)
                {
                    query = query.Where(p => p.SubjectPapers.Any(sp => sp.SubjectId == subjectId.Value));
                }

                if (!string.IsNullOrWhiteSpace(subjectName))
                {
                    query = query.Where(p => 
                        p.SubjectPapers.Any(sp => sp.Subject.SubName.Contains(subjectName)) ||
                        p.ProjectPapers.Any(pp => pp.CatchNo.Contains(subjectName))
                    );
                }

                if (!string.IsNullOrWhiteSpace(paperCode))
                {
                    query = query.Where(p => p.PaperCode.Contains(paperCode));
                }

                if (!string.IsNullOrWhiteSpace(paperName))
                {
                    query = query.Where(p => p.PaperName.Contains(paperName));
                }

                if (!string.IsNullOrWhiteSpace(catchNo))
                {
                    query = query.Where(p => p.ProjectPapers.Any(pp => pp.CatchNo != null && pp.CatchNo.Contains(catchNo)));
                }

                if (isActive.HasValue)
                {
                    query = query.Where(p => p.IsActive == isActive.Value);
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    query = query.Where(p => p.PaperName.Contains(search) || p.PaperCode.Contains(search) || p.ProjectPapers.Select(pp => pp.CatchNo).FirstOrDefault().Contains(search));
                }

                // Filter by card status
                if (!string.IsNullOrWhiteSpace(statusFilter))
                {
                    switch (statusFilter.ToLower())
                    {
                        case "pending":
                            query = query.Where(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (s.Status == ScriptStatus.pending || (s.Status != ScriptStatus.completed && !s.Allocations.Any()))) > 0);
                            break;
                        case "marking":
                            query = query.Where(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (s.Status == ScriptStatus.allocated || s.Status == ScriptStatus.marking)) > 0);
                            break;
                        case "completed":
                            query = query.Where(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && s.Status == ScriptStatus.completed) > 0);
                            break;
                        case "unconfigured":
                            query = query.Where(p => 
                                !p.ProjectPapers.Any(pp => (projectId <= 0 || pp.ProjectId == projectId) && (pp.IsSectionConfigured || (pp.BatchId.HasValue && pp.BatchId.Value > 0))));
                            break;
                        case "sections_missing":
                            query = query.Where(p => 
                                !p.ProjectPapers.Any(pp => (projectId <= 0 || pp.ProjectId == projectId) && (pp.IsSectionConfigured || (pp.BatchId.HasValue && pp.BatchId.Value > 0))));
                            break;
                        case "pdf_missing":
                            query = query.Where(p => !p.ProjectPapers.Any(pp => pp.ProjectId == projectId && !string.IsNullOrEmpty(pp.QuestionPaperPdfUrl)));
                            break;
                        case "not_assigned":
                            query = query.Where(p => !_context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId)));
                            break;
                        case "ready_for_allocation":
                            query = query.Where(p => 
                                _context.Scripts.Any(s => s.ProjectPaper.PaperId == p.PaperId && 
                                                          (projectId <= 0 || s.ProjectPaper.ProjectId == projectId) && 
                                                          !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus))
                            );
                            break;
                    }
                }

                if (forAllocation == true)
                {
                    query = query.Where(p => 
                        p.ProjectPapers.Any(pp => 
                            (projectId <= 0 || pp.ProjectId == projectId) &&
                            pp.QuestionPaperPdfUrl != null && pp.QuestionPaperPdfUrl != "" &&
                            (pp.IsSectionConfigured || (pp.BatchId.HasValue && pp.BatchId.Value > 0))
                        ) &&
                        _context.PaperExaminers.Any(pe => 
                            pe.ProjectPaper != null && 
                            pe.ProjectPaper.PaperId == p.PaperId && 
                            (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && 
                            pe.IsActive
                        )
                    );
                }

                if (!string.IsNullOrWhiteSpace(qpStatus))
                {
                    var qp = qpStatus.Trim().ToLower();
                    if (qp == "uploaded")
                    {
                        query = query.Where(p => p.ProjectPapers.Any(pp => (projectId <= 0 || pp.ProjectId == projectId) && pp.QuestionPaperPdfUrl != null && pp.QuestionPaperPdfUrl != ""));
                    }
                    else if (qp == "missing" || qp == "not_uploaded")
                    {
                        query = query.Where(p => !p.ProjectPapers.Any(pp => (projectId <= 0 || pp.ProjectId == projectId) && pp.QuestionPaperPdfUrl != null && pp.QuestionPaperPdfUrl != ""));
                    }
                }

                if (!string.IsNullOrWhiteSpace(examinerFilter))
                {
                    var ef = examinerFilter.Trim();
                    if (ef.Equals("allotted", StringComparison.OrdinalIgnoreCase) || ef.Equals("assigned", StringComparison.OrdinalIgnoreCase))
                    {
                        query = query.Where(p => _context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive));
                    }
                    else if (ef.Equals("not_allotted", StringComparison.OrdinalIgnoreCase) || ef.Equals("unassigned", StringComparison.OrdinalIgnoreCase))
                    {
                        query = query.Where(p => !_context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive));
                    }
                    else if (int.TryParse(ef, out int examinerId))
                    {
                        query = query.Where(p => _context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive && pe.ExaminerId == examinerId));
                    }
                    else
                    {
                        query = query.Where(p => _context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive && 
                            (pe.Examiner.Name.Contains(ef) || (pe.Examiner.Email != null && pe.Examiner.Email.Contains(ef)))));
                    }
                }

                // Sorting
                if (!string.IsNullOrWhiteSpace(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    switch (sortField.ToLower())
                    {
                        case "papercode":
                            query = isDesc ? query.OrderByDescending(p => p.PaperCode) : query.OrderBy(p => p.PaperCode);
                            break;
                        case "papername":
                            query = isDesc ? query.OrderByDescending(p => p.PaperName) : query.OrderBy(p => p.PaperName);
                            break;
                        case "batchid":
                            query = isDesc 
                                ? query.OrderByDescending(p => p.BatchId ?? p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.BatchId).FirstOrDefault()) 
                                : query.OrderBy(p => p.BatchId ?? p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.BatchId).FirstOrDefault());
                            break;
                        case "catchno":
                            query = isDesc ? query.OrderByDescending(p => p.ProjectPapers.Select(pp => pp.CatchNo).FirstOrDefault()) : query.OrderBy(p => p.ProjectPapers.Select(pp => pp.CatchNo).FirstOrDefault());
                            break;
                        case "papernumber":
                            query = isDesc ? query.OrderByDescending(p => p.PaperNumber) : query.OrderBy(p => p.PaperNumber);
                            break;
                        case "maxmarks":
                            query = isDesc ? query.OrderByDescending(p => p.MaxMarks) : query.OrderBy(p => p.MaxMarks);
                            break;
                        case "totalquestions":
                            query = isDesc ? query.OrderByDescending(p => p.TotalQuestions) : query.OrderBy(p => p.TotalQuestions);
                            break;
                        case "subjectname":
                            query = isDesc 
                                ? query.OrderByDescending(p => p.SubjectPapers.Select(sp => sp.Subject.SubName).FirstOrDefault()) 
                                : query.OrderBy(p => p.SubjectPapers.Select(sp => sp.Subject.SubName).FirstOrDefault());
                            break;
                        case "totalscripts":
                            query = isDesc 
                                ? query.OrderByDescending(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId)) 
                                : query.OrderBy(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId));
                            break;
                        case "pendingscripts":
                            query = isDesc 
                                ? query.OrderByDescending(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus))) 
                                : query.OrderBy(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus)));
                            break;
                        case "allocatedscripts":
                            query = isDesc 
                                ? query.OrderByDescending(p => _context.Allocations.Count(a => a.Script.ProjectPaper.PaperId == p.PaperId && a.AssignmentStatus)) 
                                : query.OrderBy(p => _context.Allocations.Count(a => a.Script.ProjectPaper.PaperId == p.PaperId && a.AssignmentStatus));
                            break;
                        case "completedscripts":
                            query = isDesc 
                                ? query.OrderByDescending(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && s.Status == ScriptStatus.completed)) 
                                : query.OrderBy(p => _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && s.Status == ScriptStatus.completed));
                            break;
                        case "qpstatus":
                        case "questionpaper":
                            query = isDesc 
                                ? query.OrderByDescending(p => p.ProjectPapers.Where(pp => projectId <= 0 || pp.ProjectId == projectId).Select(pp => pp.QuestionPaperPdfUrl).FirstOrDefault() != null && p.ProjectPapers.Where(pp => projectId <= 0 || pp.ProjectId == projectId).Select(pp => pp.QuestionPaperPdfUrl).FirstOrDefault() != "") 
                                : query.OrderBy(p => p.ProjectPapers.Where(pp => projectId <= 0 || pp.ProjectId == projectId).Select(pp => pp.QuestionPaperPdfUrl).FirstOrDefault() != null && p.ProjectPapers.Where(pp => projectId <= 0 || pp.ProjectId == projectId).Select(pp => pp.QuestionPaperPdfUrl).FirstOrDefault() != "");
                            break;
                        case "examinerfilter":
                        case "assignedexaminers":
                        case "examiner":
                        case "examiners":
                            query = isDesc 
                                ? query.OrderByDescending(p => _context.PaperExaminers.Count(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive)) 
                                : query.OrderBy(p => _context.PaperExaminers.Count(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive));
                            break;
                        default:
                            query = isDesc ? query.OrderByDescending(p => p.PaperNumber) : query.OrderBy(p => p.PaperNumber);
                            break;
                    }
                }
                else
                {
                    query = query.OrderBy(p => p.PaperNumber);
                }

                var totalCount = await query.CountAsync();

                var rawItems = await query
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .Select(p => new
                    {
                        paperId = p.PaperId,
                        projectPaperId = p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.Id).FirstOrDefault(),
                        batchId = (projectId > 0 ? p.ProjectPapers.Where(pp => pp.ProjectId == projectId && pp.IsSectionConfigured).Select(pp => pp.BatchId).FirstOrDefault() : p.BatchId),
                        universityId = p.UniversityId,
                        paperCode = p.PaperCode,
                        paperName = p.PaperName,
                        paperNumber = p.PaperNumber,
                        description = p.Description ?? "",
                        catchNo = p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.CatchNo).FirstOrDefault() ?? "",
                        questionPaperPdfUrl = p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.QuestionPaperPdfUrl).FirstOrDefault() ?? "",
                        projectId = projectId,
                        maxMarks = p.MaxMarks,
                        totalQuestions = p.TotalQuestions,
                        isActive = p.IsActive,
                        subjectName = p.SubjectPapers.Select(sp => sp.Subject.SubName).FirstOrDefault(),
                        subjectId = p.SubjectPapers.Select(sp => sp.SubjectId).FirstOrDefault(),
                        subjectNames = p.SubjectPapers.Select(sp => sp.Subject.SubName).ToList(),
                        subjectIds = p.SubjectPapers.Select(sp => sp.SubjectId).ToList(),
                        totalScripts = _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || s.ProjectPaper.ProjectId == projectId)),
                        completedScripts = _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || s.ProjectPaper.ProjectId == projectId) && s.Status == ScriptStatus.completed),
                        evaluatedCopiesCount = _context.Markings.Count(m => m.Script != null && m.Script.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || m.Script.ProjectPaper.ProjectId == projectId) && m.Status == MarkingStatus.submitted),
                        allocatedScripts = _context.Allocations.Count(a => a.Script.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || a.Script.ProjectPaper.ProjectId == projectId) && a.AssignmentStatus),
                        pendingScripts = _context.Scripts.Count(s => s.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || s.ProjectPaper.ProjectId == projectId) && !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus)),
                        isSectionConfiguredFlag = p.ProjectPapers.Any(pp => (projectId <= 0 || pp.ProjectId == projectId) && pp.IsSectionConfigured),
                        isExaminerAssigned = p.ProjectPapers.Any(pp => (projectId <= 0 || pp.ProjectId == projectId) && pp.IsExaminerAssigned) 
                            || _context.PaperExaminers.Any(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive),
                        expertsCount = _context.PaperExaminers.Count(pe => pe.ProjectPaper != null && pe.ProjectPaper.PaperId == p.PaperId && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId))
                    })
                    .ToListAsync();

                var paperIdsOnPage = rawItems.Select(r => r.paperId).ToList();
                
                // Only fetch examiners if there are papers on this page
                var examinersGrouped = new Dictionary<int, List<object>>();
                if (paperIdsOnPage.Count > 0)
                {
                    var examinersList = await _context.PaperExaminers
                        .Where(pe => pe.ProjectPaper != null && paperIdsOnPage.Contains(pe.ProjectPaper.PaperId) && (projectId <= 0 || pe.ProjectPaper.ProjectId == projectId) && pe.IsActive)
                        .Select(pe => new
                        {
                            paperId = pe.ProjectPaper.PaperId,
                            id = pe.ExaminerId,
                            name = pe.Examiner != null ? pe.Examiner.Name : ("Examiner #" + pe.ExaminerId),
                            email = pe.Examiner != null ? pe.Examiner.Email : ""
                        })
                        .ToListAsync();

                    examinersGrouped = examinersList
                        .GroupBy(e => e.paperId)
                        .ToDictionary(
                            g => g.Key, 
                            g => g.GroupBy(e => e.id)
                                  .Select(eg => eg.First())
                                  .Select(e => (object)new { id = e.id, name = e.name, email = e.email })
                                  .ToList()
                        );
                }

                var items = rawItems.Select(p =>
                {
                    // Simplified: Only use IsSectionConfigured flag from ProjectPapers table
                    bool isConfigured = p.isSectionConfiguredFlag;

                    return new
                    {
                        p.paperId,
                        p.projectPaperId,
                        p.batchId,
                        p.universityId,
                        p.paperCode,
                        p.paperName,
                        p.paperNumber,
                        p.description,
                        p.catchNo,
                        p.questionPaperPdfUrl,
                        p.projectId,
                        p.maxMarks,
                        p.totalQuestions,
                        p.isActive,
                        p.subjectName,
                        p.subjectId,
                        p.subjectNames,
                        p.subjectIds,
                        p.totalScripts,
                        p.completedScripts,
                        p.evaluatedCopiesCount,
                        p.allocatedScripts,
                        p.pendingScripts,
                        isSectionsConfigured = isConfigured,
                        isSectionConfigured = isConfigured,
                        p.isExaminerAssigned,
                        p.expertsCount,
                        assignedExaminers = examinersGrouped.TryGetValue(p.paperId, out var exList) ? exList : new List<object>()
                    };
                }).ToList();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = items,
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

        [HttpGet("options")]
        public async Task<IActionResult> GetPaperOptions([FromQuery] int projectId)
        {
            try
            {
                if (projectId <= 0) return BadRequest(new { success = false, message = "Valid Project ID is required" });

                var options = await _context.ProjectPapers
                    .Where(pp => pp.ProjectId == projectId)
                    .Select(pp => new
                    {
                        paperId = pp.Paper.PaperId,
                        paperCode = pp.Paper.PaperCode,
                        paperName = pp.Paper.PaperName
                    })
                    .OrderBy(p => p.paperCode)
                    .ToListAsync();

                return Ok(options);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("allotted-examiners")]
        public async Task<IActionResult> GetAllottedExaminers([FromQuery] int projectId)
        {
            try
            {
                if (projectId <= 0) return BadRequest(new { success = false, message = "Valid Project ID is required" });

                var examiners = await _context.PaperExaminers
                    .Where(pe => pe.ProjectPaper != null && pe.ProjectPaper.ProjectId == projectId && pe.IsActive && pe.Examiner != null)
                    .Select(pe => new
                    {
                        id = pe.ExaminerId,
                        name = pe.Examiner.Name,
                        email = pe.Examiner.Email ?? ""
                    })
                    .Distinct()
                    .OrderBy(e => e.name)
                    .ToListAsync();

                return Ok(examiners);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet]
        public async Task<ActionResult> GetPapers(
            [FromQuery] int? subjectId = null, 
            [FromQuery] int? projectId = null, 
            [FromQuery] int? universityId = null,
            [FromQuery] int? excludeProjectId = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string sortField = "",
            [FromQuery] string sortOrder = "asc",
            [FromQuery] bool isMaster = false,
            [FromQuery] string search = "")
        {
            try
            {
                // Validate pagination parameters
                if (pageSize <= 0) pageSize = 10;
                if (pageSize > 100) pageSize = 100;
                if (page <= 0) page = 1;

                var query = _context.Papers
                    .Include(p => p.SubjectPapers)
                        .ThenInclude(sp => sp.Subject)
                    .Include(p => p.ProjectPapers)
                        .ThenInclude(pp => pp.Project)
                    .Include(p => p.ProjectPapers)
                        .ThenInclude(pp => pp.PaperExaminers)
                            .ThenInclude(pe => pe.Examiner)
                    .AsQueryable();

                if (subjectId.HasValue)
                {
                    query = query.Where(p =>
                        p.SubjectPapers.Any(sp => sp.SubjectId == subjectId.Value));
                }
                
                if (projectId.HasValue)
                    query = query.Where(p => p.ProjectPapers.Any(pp => pp.ProjectId == projectId.Value));

                if (excludeProjectId.HasValue && excludeProjectId.Value > 0)
                    query = query.Where(p => !p.ProjectPapers.Any(pp => pp.ProjectId == excludeProjectId.Value));

                // Filter by isMaster status vs university/project papers
                if (isMaster)
                {
                    // Master papers belong directly to a university
                    if (universityId.HasValue)
                    {
                        query = query.Where(p => p.UniversityId == universityId.Value);
                    }
                    else
                    {
                        query = query.Where(p => p.UniversityId.HasValue);
                    }
                }
                else if (universityId.HasValue && !projectId.HasValue)
                {
                    // Papers associated with this university or its projects
                    query = query.Where(p => p.UniversityId == universityId.Value || p.ProjectPapers.Any(pp => pp.Project.UniversityId == universityId.Value));
                }

                // Search filter
                if (!string.IsNullOrWhiteSpace(search))
                {
                    query = query.Where(p => p.PaperName.Contains(search) || p.PaperCode.Contains(search));
                }

                // Apply sorting
                if (!string.IsNullOrWhiteSpace(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    switch (sortField.ToLower())
                    {
                        case "papercode":
                            query = isDesc ? query.OrderByDescending(p => p.PaperCode) : query.OrderBy(p => p.PaperCode);
                            break;
                        case "papername":
                            query = isDesc ? query.OrderByDescending(p => p.PaperName) : query.OrderBy(p => p.PaperName);
                            break;
                        case "batchid":
                            query = isDesc 
                                ? query.OrderByDescending(p => p.BatchId ?? p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.BatchId).FirstOrDefault()) 
                                : query.OrderBy(p => p.BatchId ?? p.ProjectPapers.Where(pp => pp.ProjectId == projectId).Select(pp => pp.BatchId).FirstOrDefault());
                            break;
                        default:
                            query = isDesc ? query.OrderByDescending(p => p.PaperNumber) : query.OrderBy(p => p.PaperNumber);
                            break;
                    }
                }
                else
                {
                    query = query.OrderBy(p => p.PaperNumber);
                }

                // Get total count before pagination
                var totalCount = await query.CountAsync();

                // Apply pagination
                var paginatedPapers = await query
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var paperBatchIds = paginatedPapers
                    .SelectMany(p => p.ProjectPapers)
                    .Where(pp => pp.BatchId.HasValue && pp.BatchId.Value > 0)
                    .Select(pp => pp.BatchId!.Value)
                    .Distinct()
                    .ToList();

                var smList = paperBatchIds.Any()
                    ? await _context.SectionMasters.Where(sm => paperBatchIds.Contains(sm.BatchId)).ToListAsync()
                    : new List<SectionMaster>();

                var qmList = paperBatchIds.Any()
                    ? await _context.QuestionMasters.Where(qm => paperBatchIds.Contains(qm.BatchId)).ToListAsync()
                    : new List<QuestionMaster>();

                var relevantPpIds = paginatedPapers
                    .Select(p => projectId.HasValue
                        ? p.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value)?.Id
                        : p.ProjectPapers.FirstOrDefault()?.Id)
                    .Where(id => id.HasValue)
                    .Select(id => id!.Value)
                    .Distinct()
                    .ToList();

                var evalCountByPpId = relevantPpIds.Any()
                    ? await _context.Markings
                        .Where(m => m.Script != null && relevantPpIds.Contains(m.Script.ProjectPaperId) && m.Status == MarkingStatus.submitted)
                        .GroupBy(m => m.Script!.ProjectPaperId)
                        .Select(g => new { PpId = g.Key, Count = g.Count() })
                        .ToDictionaryAsync(x => x.PpId, x => x.Count)
                    : new Dictionary<int, int>();

                // Map to DTOs
                var paperDtos = paginatedPapers.Select(p =>
                {
                    var relevantPp = projectId.HasValue 
                        ? p.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value)
                        : p.ProjectPapers.FirstOrDefault();

                    int bId = relevantPp?.BatchId ?? 0;
                    var bSections = bId > 0 ? smList.Where(sm => sm.BatchId == bId).ToList() : new List<SectionMaster>();
                    var bQuestions = bId > 0 ? qmList.Where(qm => qm.BatchId == bId).ToList() : new List<QuestionMaster>();

                    int secCount = bSections.Count > 0 
                        ? bSections.Count 
                        : bQuestions.Select(q => q.Section).Where(s => !string.IsNullOrEmpty(s)).Distinct().Count();

                    var activeExaminers = relevantPp?.PaperExaminers?
                        .Where(pe => pe.IsActive && pe.Examiner != null)
                        .ToList() ?? new List<PaperExaminer>();

                    int examCount = activeExaminers.Count;
                    var examNames = activeExaminers.Select(pe => pe.Examiner.Name).Distinct().ToList();
                    int evalCount = (relevantPp != null && evalCountByPpId.TryGetValue(relevantPp.Id, out var c)) ? c : 0;

                    return new PaperDto
                    {
                        PaperId = p.PaperId,
                        PaperCode = p.PaperCode,
                        PaperName = p.PaperName,
                        PaperNumber = p.PaperNumber,
                        MaxMarks = p.MaxMarks,
                        TotalQuestions = p.TotalQuestions,
                        Description = p.Description,
                        IsActive = p.IsActive,
                        UniversityId = p.UniversityId,
                        ProjectId = projectId ?? p.ProjectPapers.Select(pp => (int?)pp.ProjectId).FirstOrDefault(),
                        ProjectPaperId = relevantPp?.Id,
                        BatchId = p.BatchId ?? relevantPp?.BatchId,
                        CatchNo = relevantPp?.CatchNo ?? "",
                        QuestionPaperPdfUrl = relevantPp?.QuestionPaperPdfUrl ?? "",
                        EvaluatedCopiesCount = evalCount,
                        SubjectIds = p.SubjectPapers
                            .Select(sp => sp.SubjectId)
                            .ToList(),
                        SubjectNames = p.SubjectPapers
                            .Select(sp => sp.Subject.SubName)
                            .ToList(),
                        MasterSectionIds = bSections.Select(sm => sm.Id).ToList(),
                        MasterSectionNames = bSections.Select(sm => sm.Name).Distinct().ToList(),
                        SectionsCount = secCount,
                        ExaminersCount = examCount,
                        ExaminerNames = examNames
                    };
                }).ToList();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = paperDtos,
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
        public async Task<ActionResult<PaperDto>> GetPaper(int id, [FromQuery] int? projectId = null)
        {
            try
            {
                var paper = await _context.Papers
                    .Include(p => p.Sections)
                    .Include(p => p.SubjectPapers)
                        .ThenInclude(sp => sp.Subject)
                    .Include(p => p.ProjectPapers)
                    .FirstOrDefaultAsync(p => p.PaperId == id);

                if (paper == null)
                    return NotFound(new { success = false, message = "Paper not found" });

                var targetProjectPaper = (projectId.HasValue && projectId.Value > 0)
                    ? paper.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value)
                    : paper.ProjectPapers.FirstOrDefault();

                int evaluatedCopiesCount = targetProjectPaper != null
                    ? await _context.Markings.CountAsync(m => m.Script != null && m.Script.ProjectPaperId == targetProjectPaper.Id && m.Status == MarkingStatus.submitted)
                    : await _context.Markings.CountAsync(m => m.Script != null && m.Script.ProjectPaper != null && m.Script.ProjectPaper.PaperId == paper.PaperId && m.Status == MarkingStatus.submitted);

                var paperDto = new PaperDto
                {
                    PaperId = paper.PaperId,
                    PaperCode = paper.PaperCode,
                    PaperName = paper.PaperName,
                    PaperNumber = paper.PaperNumber,
                    MaxMarks = paper.MaxMarks,
                    TotalQuestions = paper.TotalQuestions,
                    Description = paper.Description,
                    CatchNo = targetProjectPaper?.CatchNo ?? "",
                    QuestionPaperPdfUrl = targetProjectPaper?.QuestionPaperPdfUrl ?? "",
                    IsActive = paper.IsActive,
                    UniversityId = paper.UniversityId,
                    ProjectId = targetProjectPaper?.ProjectId ?? (projectId.HasValue && projectId.Value > 0 ? projectId.Value : null),
                    ProjectPaperId = targetProjectPaper?.Id,
                    BatchId = (projectId.HasValue && projectId.Value > 0)
                        ? (targetProjectPaper != null && targetProjectPaper.IsSectionConfigured ? targetProjectPaper.BatchId : null)
                        : (targetProjectPaper?.BatchId ?? paper.BatchId),
                    IsSectionsConfigured = targetProjectPaper?.IsSectionConfigured ?? false,
                    IsSectionConfigured = targetProjectPaper?.IsSectionConfigured ?? false,
                    EvaluatedCopiesCount = evaluatedCopiesCount,
                    SubjectIds = paper.SubjectPapers
                        .Select(sp => sp.SubjectId)
                        .ToList(),

                    SubjectNames = paper.SubjectPapers
                        .Select(sp => sp.Subject.SubName)
                        .ToList()
                };

                return Ok(paperDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}/subjects")]
        public async Task<IActionResult> GetPaperSubjects(int id)
        {
            var paperExists = await _context.Papers.AnyAsync(p => p.PaperId == id);
            if (!paperExists)
                return NotFound(new { success = false, message = "Paper not found" });

            var subjects = await _context.SubjectPapers
                .Where(sp => sp.PaperId == id)
                .Select(sp => new
                {
                    subjectId = sp.SubjectId,
                    subName = sp.Subject.SubName,
                    subCode = sp.Subject.SubCode
                })
                .ToListAsync();

            return Ok(subjects);
        }

        private async Task<(string? ErrorMessage, int? ResolvedBatchId)> ValidatePaperBatchMatchAsync(
            int totalQuestions,
            decimal maxMarks,
            List<int>? masterSectionIds,
            int? batchId)
        {
            bool hasMasterIds = masterSectionIds != null && masterSectionIds.Any();
            bool hasBatchId = batchId.HasValue && batchId.Value > 0;
            if (!hasMasterIds && !hasBatchId)
                return (null, null);

            List<SectionMaster> mappedSections = hasMasterIds
                ? await _context.SectionMasters.Where(sm => masterSectionIds!.Contains(sm.Id)).ToListAsync()
                : await _context.SectionMasters.Where(sm => sm.BatchId == batchId!.Value).ToListAsync();

            if (!mappedSections.Any())
                return (null, hasBatchId ? batchId : null);

            if (mappedSections.Select(sm => sm.BatchId).Distinct().Count() > 1)
                return ("Selected master sections must belong to the same batch.", null);

            int resolvedBatchId = mappedSections[0].BatchId;
            int sumQuestions = mappedSections.Sum(sm => sm.TotalQuestions > 0 ? sm.TotalQuestions : Math.Max(1, sm.EndQuestion - sm.StartQuestion + 1));
            decimal sumMarks = mappedSections.Sum(sm => sm.TotalMarks);

            if (totalQuestions > 0 && sumQuestions != totalQuestions)
                return ($"Selected batch has {sumQuestions} questions, but paper requires {totalQuestions} questions.", resolvedBatchId);

            if (maxMarks > 0 && Math.Abs(sumMarks - maxMarks) > 0.01m)
                return ($"Selected batch has {sumMarks} marks, but paper requires {maxMarks} max marks.", resolvedBatchId);

            return (null, resolvedBatchId);
        }

        [HttpPost]
        [RequirePermission("CREATE_PAPER")]
        public async Task<ActionResult<PaperDto>> CreatePaper(
            [FromBody] PaperDto paperDto)
        {
            try
            {
                Project? project = null;
                int? resolvedUniversityId = paperDto.UniversityId;

                // If ProjectId is provided, validate project exists and determine university
                if (paperDto.ProjectId.HasValue && paperDto.ProjectId.Value > 0)
                {
                    project = await _context.Projects.FindAsync(paperDto.ProjectId.Value);

                    if (project == null)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = "Project not found"
                        });
                    }

                    if (!project.IsActive)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = "Cannot add papers to an inactive project. Please activate the project first."
                        });
                    }

                    if (!resolvedUniversityId.HasValue || resolvedUniversityId.Value <= 0)
                    {
                        resolvedUniversityId = project.UniversityId;
                    }
                }
                else
                {
                    // Academic / Master paper without a project requires UniversityId
                    if (!resolvedUniversityId.HasValue || resolvedUniversityId.Value <= 0)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = "University ID is required for master paper"
                        });
                    }

                    var uniExists = await _context.Universities.AnyAsync(u => u.UniversityId == resolvedUniversityId.Value);
                    if (!uniExists)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = "University not found"
                        });
                    }
                }

                // Validate subjects exist
                if (paperDto.SubjectIds == null || !paperDto.SubjectIds.Any())
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "At least one subject is required"
                    });
                }

                if (paperDto.TotalQuestions <= 0)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Total Questions must be greater than 0"
                    });
                }

                var distinctSubjectIds = paperDto.SubjectIds.Distinct().ToList();
                var subjects = await _context.Subjects
                    .Where(s => distinctSubjectIds.Contains(s.SubjectId))
                    .ToListAsync();

                if (subjects.Count != distinctSubjectIds.Count)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "One or more subjects not found"
                    });
                }

                if (string.IsNullOrWhiteSpace(paperDto.PaperCode) || string.IsNullOrWhiteSpace(paperDto.PaperName))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Paper code and paper name are required"
                    });
                }

                var trimmedCode = paperDto.PaperCode.Trim();
                var trimmedName = paperDto.PaperName.Trim();

                // Check duplicate paper code globally
                if (await _context.Papers
                    .AnyAsync(p => p.PaperCode.ToLower() == trimmedCode.ToLower()))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = $"Paper code '{trimmedCode}' already exists"
                    });
                }

                paperDto.PaperCode = trimmedCode;
                paperDto.PaperName = trimmedName;

                // Validate that selected master sections / batch match paper TotalQuestions and MaxMarks
                var (batchMatchErr, _) = await ValidatePaperBatchMatchAsync(
                    paperDto.TotalQuestions,
                    paperDto.MaxMarks,
                    paperDto.MasterSectionIds,
                    paperDto.BatchId);
                if (batchMatchErr != null)
                {
                    return BadRequest(new { success = false, message = batchMatchErr });
                }

                var paper = new Paper
                {
                    PaperCode = paperDto.PaperCode,
                    PaperName = paperDto.PaperName,
                    PaperNumber = paperDto.PaperNumber,
                    MaxMarks = Math.Round(paperDto.MaxMarks, 2, MidpointRounding.AwayFromZero),
                    TotalQuestions = paperDto.TotalQuestions,
                    Description = paperDto.Description,
                    UniversityId = resolvedUniversityId,
                    BatchId = paperDto.BatchId,
                    IsActive = paperDto.IsActive,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };

                _context.Papers.Add(paper);
                await _context.SaveChangesAsync();

                // Create SubjectPaper mappings
                foreach (var subjectId in distinctSubjectIds)
                {
                    _context.SubjectPapers.Add(new SubjectPaper
                    {
                        SubjectId = subjectId,
                        PaperId = paper.PaperId
                    });
                }

                // If university has PaperCodeCatch enabled, CatchNo always matches PaperCode
                var uniPaperCodeCatch = await _context.Universities
                    .Where(u => u.UniversityId == paper.UniversityId)
                    .Select(u => u.PaperCodeCatch)
                    .FirstOrDefaultAsync();
                if (uniPaperCodeCatch)
                {
                    paperDto.CatchNo = paper.PaperCode ?? "";
                }

                // Create ProjectPaper mapping if ProjectId is provided
                if (paperDto.ProjectId.HasValue && paperDto.ProjectId.Value > 0)
                {
                    _context.ProjectPapers.Add(new ProjectPaper
                    {
                        ProjectId = paperDto.ProjectId.Value,
                        PaperId = paper.PaperId,
                        CatchNo = paperDto.CatchNo ?? "",
                        QuestionPaperPdfUrl = paperDto.QuestionPaperPdfUrl ?? "",
                        IsActive = true,
                        IsSectionConfigured = _context.Sections.Any(s => s.PaperId == paper.PaperId),
                        IsExaminerAssigned = false,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    });
                }

                await _context.SaveChangesAsync();

                paperDto.PaperId = paper.PaperId;
                paperDto.UniversityId = resolvedUniversityId;

                return CreatedAtAction(
                    nameof(GetPaper),
                    new { id = paper.PaperId },
                    paperDto);
            }
            catch (DbUpdateException)
            {
                return BadRequest(new
                {
                    success = false,
                    message = "Paper code already exists."
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new
                {
                    success = false,
                    message = "An unexpected error occurred while processing your request."
                });
            }
        }

        [HttpPost("import")]
        [RequirePermission("IMPORT_PAPERS", "CREATE_PAPER")]
        public async Task<IActionResult> ImportPapers([FromBody] ImportPapersRequest request)
        {
            try
            {
                if (request == null || request.TargetProjectId <= 0 || request.SourcePaperIds == null || !request.SourcePaperIds.Any())
                {
                    return BadRequest(new { success = false, message = "Invalid import request parameters" });
                }

                var project = await _context.Projects.FindAsync(request.TargetProjectId);
                if (project == null)
                {
                    return NotFound(new { success = false, message = "Target project not found" });
                }

                if (!project.IsActive)
                {
                    return BadRequest(new { success = false, message = "Cannot import papers to an inactive project. Please activate the project first." });
                }

                int importedCount = 0;
                int sectionsConfiguredCount = 0;
                int examinersAssignedCount = 0;

                // Load explicit master sections if provided
                List<SectionMaster> explicitMasterSections = new List<SectionMaster>();
                if (request.MasterSectionIds != null && request.MasterSectionIds.Any())
                {
                    explicitMasterSections = await _context.SectionMasters
                        .Where(m => request.MasterSectionIds.Contains(m.Id))
                        .ToListAsync();

                    if (request.ImportSections && !explicitMasterSections.Any())
                    {
                        return BadRequest(new { success = false, message = "Selected master sections not found." });
                    }
                }

                var distinctPaperIds = request.SourcePaperIds.Distinct().ToList();

                // Pre-validate batch total-question / max-marks parity & guard rules before mutating any paper records
                if (request.ImportSections)
                {
                    var papersMap = await _context.Papers
                        .Where(p => distinctPaperIds.Contains(p.PaperId))
                        .ToDictionaryAsync(p => p.PaperId);

                    var existingTargetPpMap = await _context.ProjectPapers
                        .Where(pp => pp.ProjectId == request.TargetProjectId && distinctPaperIds.Contains(pp.PaperId))
                        .ToDictionaryAsync(pp => pp.PaperId);

                    foreach (var paperId in distinctPaperIds)
                    {
                        if (!papersMap.TryGetValue(paperId, out var paper)) continue;

                        ProjectPaper? previewSourcePp = null;
                        if (request.SourceProjectId.HasValue && request.SourceProjectId.Value > 0)
                        {
                            previewSourcePp = await _context.ProjectPapers
                                .FirstOrDefaultAsync(pp => pp.PaperId == paperId && pp.ProjectId == request.SourceProjectId.Value);
                        }
                        if (previewSourcePp == null)
                        {
                            previewSourcePp = await _context.ProjectPapers
                                .Where(pp => pp.PaperId == paperId)
                                .OrderByDescending(pp => pp.UpdatedAt)
                                .FirstOrDefaultAsync();
                        }

                        bool usesSourceBatch = previewSourcePp != null && previewSourcePp.BatchId.HasValue && previewSourcePp.BatchId.Value > 0;
                        bool usesExplicitBatch = !usesSourceBatch && request.MasterSectionIds != null && request.MasterSectionIds.Any();

                        if (usesSourceBatch || usesExplicitBatch)
                        {
                            var (batchErr, resolvedBatchId) = await ValidatePaperBatchMatchAsync(
                                paper.TotalQuestions,
                                paper.MaxMarks,
                                usesExplicitBatch ? request.MasterSectionIds : null,
                                usesSourceBatch ? previewSourcePp!.BatchId : null);

                            if (!string.IsNullOrEmpty(batchErr))
                            {
                                return BadRequest(new
                                {
                                    success = false,
                                    message = $"Paper '{paper.PaperCode}': {batchErr}"
                                });
                            }

                            if (existingTargetPpMap.TryGetValue(paperId, out var existingTargetPp) &&
                                resolvedBatchId.HasValue &&
                                existingTargetPp.BatchId != resolvedBatchId.Value)
                            {
                                var (guardAllowed, guardError) = await _sectionBatchGuardService
                                    .ValidateAndCleanupDraftMarkingsAsync(new[] { existingTargetPp.Id });
                                if (!guardAllowed)
                                {
                                    return BadRequest(new { success = false, message = guardError });
                                }
                            }
                        }
                    }
                }

                foreach (var paperId in distinctPaperIds)
                {
                    var paper = await _context.Papers.FindAsync(paperId);
                    if (paper == null) continue;

                    // Locate source ProjectPaper if available (matching SourceProjectId or latest)
                    ProjectPaper? sourcePp = null;
                    if (request.SourceProjectId.HasValue && request.SourceProjectId.Value > 0)
                    {
                        sourcePp = await _context.ProjectPapers
                            .Include(pp => pp.PaperExaminers)
                            .FirstOrDefaultAsync(pp => pp.PaperId == paperId && pp.ProjectId == request.SourceProjectId.Value);
                    }

                    if (sourcePp == null)
                    {
                        sourcePp = await _context.ProjectPapers
                            .Include(pp => pp.PaperExaminers)
                            .Where(pp => pp.PaperId == paperId)
                            .OrderByDescending(pp => pp.UpdatedAt)
                            .FirstOrDefaultAsync();
                    }

                    var targetPp = await _context.ProjectPapers
                        .Include(pp => pp.PaperExaminers)
                        .FirstOrDefaultAsync(pp => pp.ProjectId == request.TargetProjectId && pp.PaperId == paperId);

                    string targetCatchNo = request.ImportCatchNo ? (sourcePp?.CatchNo ?? "") : "";

                    if (targetPp == null)
                    {
                        targetPp = new ProjectPaper
                        {
                            ProjectId = request.TargetProjectId,
                            PaperId = paperId,
                            CatchNo = targetCatchNo,
                            QuestionPaperPdfUrl = "",
                            IsActive = true,
                            IsSectionConfigured = false,
                            IsExaminerAssigned = false,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        };
                        _context.ProjectPapers.Add(targetPp);
                        await _context.SaveChangesAsync();
                        importedCount++;
                    }
                    else
                    {
                        if (request.ImportCatchNo && string.IsNullOrEmpty(targetPp.CatchNo) && !string.IsNullOrEmpty(targetCatchNo))
                        {
                            targetPp.CatchNo = targetCatchNo;
                            targetPp.UpdatedAt = DateTime.UtcNow;
                        }
                    }

                    // 1. Configurable Sections Import
                    if (request.ImportSections)
                    {
                        if (sourcePp != null && sourcePp.BatchId.HasValue && sourcePp.BatchId.Value > 0)
                        {
                            targetPp.BatchId = sourcePp.BatchId;
                            targetPp.IsSectionConfigured = true;
                            targetPp.UpdatedAt = DateTime.UtcNow;
                            _context.ProjectPapers.Update(targetPp);
                            await _context.SaveChangesAsync();
                            await SyncScriptsBatchIdAsync(targetPp.Id, targetPp.BatchId);
                            sectionsConfiguredCount++;
                        }
                        else if (explicitMasterSections.Any())
                        {
                            targetPp.BatchId = explicitMasterSections.First().BatchId;
                            targetPp.IsSectionConfigured = true;
                            targetPp.UpdatedAt = DateTime.UtcNow;
                            _context.ProjectPapers.Update(targetPp);
                            await _context.SaveChangesAsync();
                            await SyncScriptsBatchIdAsync(targetPp.Id, targetPp.BatchId);
                            sectionsConfiguredCount++;
                        }
                    }

                    // 2. Configurable Examiner Import
                    if (request.ImportExaminers)
                    {
                        var sourceExaminers = new List<PaperExaminer>();
                        if (sourcePp != null && sourcePp.PaperExaminers != null && sourcePp.PaperExaminers.Any())
                        {
                            sourceExaminers = sourcePp.PaperExaminers.Where(pe => pe.IsActive).ToList();
                        }
                        else if (request.SourceProjectId.HasValue && request.SourceProjectId.Value > 0)
                        {
                            sourceExaminers = await _context.PaperExaminers
                                .Where(pe => pe.ProjectId == request.SourceProjectId.Value && pe.ProjectPaper.PaperId == paperId && pe.IsActive)
                                .ToListAsync();
                        }
                        else
                        {
                            sourceExaminers = await _context.PaperExaminers
                                .Where(pe => pe.ProjectPaper.PaperId == paperId && pe.IsActive)
                                .ToListAsync();
                        }

                        var existingTargetExaminerIds = await _context.PaperExaminers
                            .Where(pe => pe.ProjectPaperId == targetPp.Id && pe.IsActive)
                            .Select(pe => pe.ExaminerId)
                            .ToListAsync();

                        int newExamsForPaper = 0;
                        foreach (var se in sourceExaminers)
                        {
                            if (!existingTargetExaminerIds.Contains(se.ExaminerId))
                            {
                                _context.PaperExaminers.Add(new PaperExaminer
                                {
                                    ProjectPaperId = targetPp.Id,
                                    ProjectId = request.TargetProjectId,
                                    ExaminerId = se.ExaminerId,
                                    IsActive = true,
                                    AssignedAt = DateTime.UtcNow
                                });
                                existingTargetExaminerIds.Add(se.ExaminerId);
                                newExamsForPaper++;
                            }
                        }

                        if (existingTargetExaminerIds.Any())
                        {
                            targetPp.IsExaminerAssigned = true;
                        }
                        examinersAssignedCount += newExamsForPaper;
                    }
                }

                await _context.SaveChangesAsync();

                var details = new List<string>();
                if (request.ImportCatchNo) details.Add("Catch No");
                if (request.ImportSections) details.Add($"Sections: {sectionsConfiguredCount}");
                if (request.ImportExaminers) details.Add($"Examiners: {examinersAssignedCount}");

                string configInfo = details.Any() ? $" (Configured: {string.Join(", ", details)})" : "";
                string responseMsg = $"{importedCount} paper(s) imported successfully{configInfo}.";

                return Ok(new { 
                    success = true, 
                    message = responseMsg,
                    data = new {
                        importedCount,
                        sectionsConfiguredCount,
                        examinersAssignedCount
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_PAPER")]
        public async Task<IActionResult> UpdatePaper(int id, [FromBody] PaperDto paperDto)
        {
            try
            {
                var paper = await _context.Papers
                    .Include(p => p.SubjectPapers)
                    .Include(p => p.ProjectPapers)
                    .FirstOrDefaultAsync(p => p.PaperId == id);
                if (paper == null)
                    return NotFound(new { success = false, message = "Paper not found" });

                if (paperDto.TotalQuestions <= 0)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Total Questions must be greater than 0"
                    });
                }

                int? resolvedNewBatchId = (paperDto.BatchId.HasValue && paperDto.BatchId.Value > 0)
                    ? paperDto.BatchId.Value
                    : (int?)null;

                // Validate if TotalQuestions or MaxMarks conflicts with mapped master sections or resolved batch
                if ((paperDto.MasterSectionIds != null && paperDto.MasterSectionIds.Any()) || (resolvedNewBatchId.HasValue && !paperDto.ClearSections))
                {
                    var (batchMatchErr, matchedBatchId) = await ValidatePaperBatchMatchAsync(
                        paperDto.TotalQuestions,
                        paperDto.MaxMarks,
                        paperDto.MasterSectionIds,
                        paperDto.ClearSections ? null : resolvedNewBatchId);
                    if (batchMatchErr != null)
                    {
                        return BadRequest(new { success = false, message = batchMatchErr });
                    }
                    if (!resolvedNewBatchId.HasValue && matchedBatchId.HasValue && matchedBatchId.Value > 0)
                    {
                        resolvedNewBatchId = matchedBatchId.Value;
                    }
                }

                // Guard section batch / configuration / status updates against evaluated & draft markings BEFORE mutating entities
                if (paperDto.ProjectId.HasValue && paperDto.ProjectId.Value > 0)
                {
                    var proj = await _context.Projects.FindAsync(paperDto.ProjectId.Value);
                    if (proj != null && !proj.IsActive)
                    {
                        return BadRequest(new { success = false, message = "Cannot update paper for an inactive project. Please activate the project first." });
                    }

                    var existingPp = paper.ProjectPapers.FirstOrDefault(x => x.ProjectId == paperDto.ProjectId.Value);
                    if (existingPp != null)
                    {
                        bool isClearingSections = paperDto.ClearSections && (existingPp.IsSectionConfigured || existingPp.BatchId.HasValue);
                        bool isChangingBatch = resolvedNewBatchId.HasValue && existingPp.BatchId != resolvedNewBatchId.Value;
                        bool isUpdatingStatus = paperDto.IsActive != paper.IsActive || paperDto.IsActive != existingPp.IsActive;

                        if (isClearingSections || isChangingBatch || isUpdatingStatus)
                        {
                            var (allowed, guardError) = await _sectionBatchGuardService.ValidateAndCleanupDraftMarkingsAsync(new[] { existingPp.Id });
                            if (!allowed)
                            {
                                return BadRequest(new { success = false, message = guardError });
                            }
                        }
                    }
                }
                else
                {
                    bool isChangingBatch = resolvedNewBatchId.HasValue && paper.BatchId != resolvedNewBatchId.Value;
                    bool isUpdatingStatus = paperDto.IsActive != paper.IsActive;
                    if (isChangingBatch || isUpdatingStatus || paperDto.ClearSections)
                    {
                        var ppIds = paper.ProjectPapers.Select(x => x.Id).ToList();
                        var (allowed, guardError) = await _sectionBatchGuardService.ValidateAndCleanupDraftMarkingsAsync(ppIds);
                        if (!allowed)
                        {
                            return BadRequest(new { success = false, message = guardError });
                        }
                    }
                }

                if (string.IsNullOrWhiteSpace(paperDto.PaperName))
                {
                    return BadRequest(new { success = false, message = "Paper name is required" });
                }

                var trimmedName = paperDto.PaperName.Trim();

                if (!string.IsNullOrWhiteSpace(paperDto.PaperCode))
                {
                    var trimmedCode = paperDto.PaperCode.Trim();
                    if (await _context.Papers.AnyAsync(p => p.PaperId != id && p.PaperCode.ToLower() == trimmedCode.ToLower()))
                    {
                        return BadRequest(new { success = false, message = $"Paper code '{trimmedCode}' already exists" });
                    }
                    paper.PaperCode = trimmedCode;
                }
                paper.PaperName = trimmedName;
                paper.PaperNumber = paperDto.PaperNumber;
                paper.MaxMarks = Math.Round(paperDto.MaxMarks, 2, MidpointRounding.AwayFromZero);
                paper.TotalQuestions = paperDto.TotalQuestions;
                paper.Description = paperDto.Description;
                if (paperDto.ClearSections)
                {
                    paper.BatchId = null;
                }
                else if (resolvedNewBatchId.HasValue)
                {
                    paper.BatchId = resolvedNewBatchId.Value;
                }
                paper.IsActive = paperDto.IsActive;
                if (paperDto.UniversityId.HasValue && paperDto.UniversityId.Value > 0)
                {
                    paper.UniversityId = paperDto.UniversityId.Value;
                }
                paper.UpdatedAt = DateTime.UtcNow;

                // If university has PaperCodeCatch enabled, CatchNo always matches PaperCode
                var uniPaperCodeCatch = await _context.Universities
                    .Where(u => u.UniversityId == paper.UniversityId)
                    .Select(u => u.PaperCodeCatch)
                    .FirstOrDefaultAsync();
                if (uniPaperCodeCatch)
                {
                    paperDto.CatchNo = paper.PaperCode ?? "";
                }

                // Update ProjectPaper details if projectId is provided
                (int ppId, int? batchId)? updatedPpBatchToSync = null;
                if (paperDto.ProjectId.HasValue && paperDto.ProjectId.Value > 0)
                {
                    var pp = await _context.ProjectPapers.FirstOrDefaultAsync(x => x.PaperId == paper.PaperId && x.ProjectId == paperDto.ProjectId.Value);
                    if (pp != null)
                    {
                        if (paperDto.CatchNo != null) pp.CatchNo = paperDto.CatchNo.Trim();
                        if (paperDto.QuestionPaperPdfUrl != null) pp.QuestionPaperPdfUrl = paperDto.QuestionPaperPdfUrl;
                        if (paperDto.ClearSections)
                        {
                            pp.BatchId = null;
                            pp.IsSectionConfigured = false;
                            updatedPpBatchToSync = (pp.Id, null);
                            var existingSecs = await _context.Sections.Where(s => s.PaperId == paper.PaperId).ToListAsync();
                            if (existingSecs.Any())
                            {
                                _context.Sections.RemoveRange(existingSecs);
                            }
                        }
                        else if (resolvedNewBatchId.HasValue)
                        {
                            pp.BatchId = resolvedNewBatchId.Value;
                            pp.IsSectionConfigured = true;
                            updatedPpBatchToSync = (pp.Id, resolvedNewBatchId.Value);
                        }
                        pp.IsActive = paperDto.IsActive;
                        pp.UpdatedAt = DateTime.UtcNow;
                        _context.ProjectPapers.Update(pp);
                    }
                    else
                    {
                        _context.ProjectPapers.Add(new ProjectPaper
                        {
                            ProjectId = paperDto.ProjectId.Value,
                            PaperId = paper.PaperId,
                            CatchNo = paperDto.CatchNo?.Trim() ?? "",
                            QuestionPaperPdfUrl = paperDto.QuestionPaperPdfUrl ?? "",
                            BatchId = resolvedNewBatchId,
                            IsActive = paperDto.IsActive,
                            IsSectionConfigured = !paperDto.ClearSections && (_context.Sections.Any(s => s.PaperId == paper.PaperId) || resolvedNewBatchId.HasValue),
                            IsExaminerAssigned = false,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        });
                    }
                }
                else if (paperDto.CatchNo != null)
                {
                    var pps = await _context.ProjectPapers.Where(x => x.PaperId == paper.PaperId).ToListAsync();
                    foreach (var pp in pps)
                    {
                        pp.CatchNo = paperDto.CatchNo.Trim();
                        pp.UpdatedAt = DateTime.UtcNow;
                        _context.ProjectPapers.Update(pp);
                    }
                }

                // Update subjects mapping if provided and distinct
                if (paperDto.SubjectIds != null && paperDto.SubjectIds.Any())
                {
                    var existingSubIds = paper.SubjectPapers.Select(sp => sp.SubjectId).ToList();
                    var newSubIds = paperDto.SubjectIds.Distinct().ToList();
                    if (!existingSubIds.OrderBy(x => x).SequenceEqual(newSubIds.OrderBy(x => x)))
                    {
                        _context.SubjectPapers.RemoveRange(paper.SubjectPapers);
                        foreach (var sId in newSubIds)
                        {
                            _context.SubjectPapers.Add(new SubjectPaper
                            {
                                PaperId = paper.PaperId,
                                SubjectId = sId
                            });
                        }
                    }
                }

                // Detach collections to prevent navigation graph conflicts in NoTracking context
                paper.SubjectPapers = new List<SubjectPaper>();
                paper.ProjectPapers = new List<ProjectPaper>();
                _context.Papers.Update(paper);

                await _context.SaveChangesAsync();

                if (updatedPpBatchToSync.HasValue)
                {
                    await SyncScriptsBatchIdAsync(updatedPpBatchToSync.Value.ppId, updatedPpBatchToSync.Value.batchId);
                }

                int? triggerUniId = paper.UniversityId ?? paperDto.UniversityId;
                if ((!triggerUniId.HasValue || triggerUniId.Value <= 0) && paperDto.ProjectId.HasValue && paperDto.ProjectId.Value > 0)
                {
                    triggerUniId = await _context.Projects
                        .Where(p => p.ProjectId == paperDto.ProjectId.Value)
                        .Select(p => (int?)p.UniversityId)
                        .FirstOrDefaultAsync();
                }
                if (triggerUniId.HasValue && triggerUniId.Value > 0)
                {
                    _dailyAllocationService.TriggerAutoAllocationBackground(triggerUniId.Value);
                }

                return Ok(new { success = true, message = "Paper updated successfully" });
            }
            catch (DbUpdateException)
            {
                return BadRequest(new { success = false, message = "Paper code already exists." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = $"Failed to update paper: {ex.Message}{(ex.InnerException != null ? " | " + ex.InnerException.Message : "")}" });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("DELETE_PAPER")]
        public async Task<IActionResult> DeletePaper(int id)
        {
            try
            {
                var paper = await _context.Papers.FirstOrDefaultAsync(p => p.PaperId == id);
                if (paper == null)
                    return NotFound(new { success = false, message = "Paper not found" });

                _context.Papers.Remove(paper);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Paper deleted successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}/sections")]
        public async Task<ActionResult<IEnumerable<object>>> GetPaperSections(int id)
        {
            try
            {
                var batchId = await _context.ProjectPapers
                    .Where(pp => pp.PaperId == id && pp.BatchId.HasValue && pp.BatchId.Value > 0)
                    .Select(pp => pp.BatchId!.Value)
                    .FirstOrDefaultAsync();

                if (batchId > 0)
                {
                    var masters = await _context.SectionMasters
                        .Where(sm => sm.BatchId == batchId)
                        .OrderBy(sm => sm.Id)
                        .ToListAsync();
                    return Ok(masters);
                }

                return Ok(new List<object>());
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("{id}/question-paper")]
        [RequirePermission("UPDATE_PAPER", "CREATE_PAPER")]
        public async Task<IActionResult> UploadQuestionPaper(int id, [FromQuery] int? projectId, IFormFile file)
        {
            try
            {
                if (file == null || file.Length == 0)
                    return BadRequest(new { success = false, message = "No file uploaded" });

                if (projectId.HasValue && projectId.Value > 0)
                {
                    var proj = await _context.Projects.FindAsync(projectId.Value);
                    if (proj != null && !proj.IsActive)
                    {
                        return BadRequest(new { success = false, message = "Cannot upload question paper for an inactive project. Please activate the project first." });
                    }
                }

                var paper = await _context.Papers
                    .Include(p => p.ProjectPapers)
                    .FirstOrDefaultAsync(p => p.PaperId == id);

                if (paper == null)
                    return NotFound(new { success = false, message = "Paper not found" });

                var projFolder = (projectId.HasValue && projectId.Value > 0) ? projectId.Value.ToString() : "master";
                var baseOsmPath = _configuration["StorageSettings:BaseOsmPath"];
                var basePath = _configuration["StorageSettings:BasePath"];
                var osmRoot = !string.IsNullOrWhiteSpace(baseOsmPath)
                    ? baseOsmPath
                    : !string.IsNullOrWhiteSpace(basePath)
                    ? Path.Combine(basePath, "OSM")
                    : Path.Combine(Directory.GetCurrentDirectory(), "wwwroot", "storage", "OSM");
                var targetFolder = Path.Combine(osmRoot, projFolder, paper.PaperId.ToString(), "questionpaperpdf");
                if (!Directory.Exists(targetFolder))
                {
                    Directory.CreateDirectory(targetFolder);
                }

                var safeCode = string.Join("_", (paper.PaperCode ?? "QP").Split(Path.GetInvalidFileNameChars()));
                var uniqueFileName = $"QP_{safeCode}_{Guid.NewGuid():N}.pdf";
                var filePath = Path.Combine(targetFolder, uniqueFileName);

                using (var fileStream = new FileStream(filePath, FileMode.Create))
                {
                    await file.CopyToAsync(fileStream);
                }

                var fileUrl = $"/OSM/{projFolder}/{paper.PaperId}/questionpaperpdf/{uniqueFileName}";

                if (projectId.HasValue && projectId.Value > 0)
                {
                    var projectPaper = paper.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value);
                    if (projectPaper != null)
                    {
                        projectPaper.QuestionPaperPdfUrl = fileUrl;
                        projectPaper.UpdatedAt = DateTime.UtcNow;
                        _context.ProjectPapers.Update(projectPaper);
                    }
                    else
                    {
                        _context.ProjectPapers.Add(new ProjectPaper
                        {
                            ProjectId = projectId.Value,
                            PaperId = paper.PaperId,
                            QuestionPaperPdfUrl = fileUrl,
                            IsActive = true,
                            IsSectionConfigured = _context.Sections.Any(s => s.PaperId == paper.PaperId),
                            IsExaminerAssigned = false,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        });
                    }
                }
                else
                {
                    if (paper.ProjectPapers.Any())
                    {
                        foreach (var pp in paper.ProjectPapers)
                        {
                            pp.QuestionPaperPdfUrl = fileUrl;
                            pp.UpdatedAt = DateTime.UtcNow;
                            _context.ProjectPapers.Update(pp);
                        }
                    }
                }

                await _context.SaveChangesAsync();

                int? targetUniId = paper.UniversityId;
                if (projectId.HasValue && projectId.Value > 0)
                {
                    var pp = paper.ProjectPapers.FirstOrDefault(p => p.ProjectId == projectId.Value);
                    if (pp?.Project != null && pp.Project.UniversityId > 0)
                    {
                        targetUniId = pp.Project.UniversityId;
                    }
                }
                _dailyAllocationService.TriggerAutoAllocationBackground(targetUniId);

                return Ok(new { success = true, url = fileUrl, message = "Question paper PDF uploaded successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{id}/question-paper")]
        [RequirePermission("UPDATE_PAPER", "DELETE_PAPER")]
        public async Task<IActionResult> RemoveQuestionPaper(int id, [FromQuery] int? projectId)
        {
            try
            {
                if (projectId.HasValue && projectId.Value > 0)
                {
                    var proj = await _context.Projects.FindAsync(projectId.Value);
                    if (proj != null && !proj.IsActive)
                    {
                        return BadRequest(new { success = false, message = "Cannot remove question paper from an inactive project. Please activate the project first." });
                    }
                }
                var paper = await _context.Papers
                    .Include(p => p.ProjectPapers)
                    .FirstOrDefaultAsync(p => p.PaperId == id);

                if (paper == null)
                    return NotFound(new { success = false, message = "Paper not found" });

                if (projectId.HasValue && projectId.Value > 0)
                {
                    var projectPaper = paper.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value);
                    if (projectPaper != null)
                    {
                        projectPaper.QuestionPaperPdfUrl = null;
                        projectPaper.UpdatedAt = DateTime.UtcNow;
                        _context.ProjectPapers.Update(projectPaper);
                    }
                }
                else
                {
                    foreach (var pp in paper.ProjectPapers)
                    {
                        pp.QuestionPaperPdfUrl = null;
                        pp.UpdatedAt = DateTime.UtcNow;
                        _context.ProjectPapers.Update(pp);
                    }
                }

                await _context.SaveChangesAsync();
                return Ok(new { success = true, message = "Question paper removed successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-upload-question-papers")]
        [RequirePermission("IMPORT_PAPERS", "CREATE_PAPER", "UPDATE_PAPER")]
        public async Task<IActionResult> BulkUploadQuestionPapers([FromQuery] int? projectId, List<IFormFile> files)
        {
            try
            {
                if (files == null || !files.Any())
                {
                    return BadRequest(new { success = false, message = "No files uploaded" });
                }

                if (projectId.HasValue && projectId.Value > 0)
                {
                    var proj = await _context.Projects.FindAsync(projectId.Value);
                    if (proj != null && !proj.IsActive)
                    {
                        return BadRequest(new { success = false, message = "Cannot upload question papers for an inactive project. Please activate the project first." });
                    }
                }

                var papersQuery = _context.Papers
                    .Include(p => p.ProjectPapers)
                    .AsQueryable();

                if (projectId.HasValue && projectId.Value > 0)
                {
                    papersQuery = papersQuery.Where(p => p.ProjectPapers.Any(pp => pp.ProjectId == projectId.Value));
                }

                var allPapers = await papersQuery.ToListAsync();

                var basePath = _configuration["StorageSettings:BasePath"] 
                    ?? _configuration["StorageSettings:BaseOsmPath"] 
                    ?? Path.Combine(_environment.WebRootPath ?? Path.Combine(Directory.GetCurrentDirectory(), "wwwroot"), "storage");

                var projFolder = (projectId.HasValue && projectId.Value > 0) ? projectId.Value.ToString() : "master";

                var results = new List<object>();
                int matchedCount = 0;
                int unmatchedCount = 0;

                foreach (var file in files)
                {
                    if (file == null || file.Length == 0) continue;

                    var originalFileName = Path.GetFileName(file.FileName);
                    var fileNameWithoutExt = Path.GetFileNameWithoutExtension(originalFileName)?.Trim() ?? "";

                    string cleanFileName = fileNameWithoutExt;
                    if (cleanFileName.StartsWith("QP_", StringComparison.OrdinalIgnoreCase))
                        cleanFileName = cleanFileName.Substring(3);
                    else if (cleanFileName.StartsWith("QP-", StringComparison.OrdinalIgnoreCase))
                        cleanFileName = cleanFileName.Substring(3);
                    else if (cleanFileName.StartsWith("CATCH_", StringComparison.OrdinalIgnoreCase))
                        cleanFileName = cleanFileName.Substring(6);
                    else if (cleanFileName.StartsWith("CATCH-", StringComparison.OrdinalIgnoreCase))
                        cleanFileName = cleanFileName.Substring(6);
                    else if (cleanFileName.StartsWith("CATCH", StringComparison.OrdinalIgnoreCase))
                        cleanFileName = cleanFileName.Substring(5);

                    cleanFileName = cleanFileName.Trim('_', '-', ' ');

                    Paper? matchedPaper = null;
                    ProjectPaper? matchedProjectPaper = null;

                    if (projectId.HasValue && projectId.Value > 0)
                    {
                        matchedPaper = allPapers.FirstOrDefault(p =>
                            p.ProjectPapers.Any(pp => pp.ProjectId == projectId.Value &&
                                !string.IsNullOrEmpty(pp.CatchNo) &&
                                (pp.CatchNo.Trim().Equals(fileNameWithoutExt, StringComparison.OrdinalIgnoreCase) ||
                                 pp.CatchNo.Trim().Equals(cleanFileName, StringComparison.OrdinalIgnoreCase))
                            )
                        );

                        if (matchedPaper != null)
                        {
                            matchedProjectPaper = matchedPaper.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value);
                        }
                    }

                    if (matchedPaper == null)
                    {
                        matchedPaper = allPapers.FirstOrDefault(p =>
                            p.ProjectPapers.Any(pp =>
                                !string.IsNullOrEmpty(pp.CatchNo) &&
                                (pp.CatchNo.Trim().Equals(fileNameWithoutExt, StringComparison.OrdinalIgnoreCase) ||
                                 pp.CatchNo.Trim().Equals(cleanFileName, StringComparison.OrdinalIgnoreCase))
                            )
                        );
                    }

                    if (matchedPaper == null)
                    {
                        matchedPaper = allPapers.FirstOrDefault(p =>
                            !string.IsNullOrEmpty(p.PaperCode) &&
                            (p.PaperCode.Trim().Equals(fileNameWithoutExt, StringComparison.OrdinalIgnoreCase) ||
                             p.PaperCode.Trim().Equals(cleanFileName, StringComparison.OrdinalIgnoreCase))
                        );
                    }

                    if (matchedPaper != null)
                    {
                        var targetFolder = Path.Combine(basePath, "osm", projFolder, matchedPaper.PaperId.ToString(), "questionpaperpdf");
                        if (!Directory.Exists(targetFolder))
                        {
                            Directory.CreateDirectory(targetFolder);
                        }

                        var safeCode = string.Join("_", (matchedPaper.PaperCode ?? "QP").Split(Path.GetInvalidFileNameChars()));
                        var uniqueFileName = $"QP_{safeCode}_{Guid.NewGuid():N}.pdf";
                        var filePath = Path.Combine(targetFolder, uniqueFileName);

                        using (var stream = new FileStream(filePath, FileMode.Create))
                        {
                            await file.CopyToAsync(stream);
                        }

                        var fileUrl = $"/osm/{projFolder}/{matchedPaper.PaperId}/questionpaperpdf/{uniqueFileName}";

                        if (projectId.HasValue && projectId.Value > 0)
                        {
                            if (matchedProjectPaper == null)
                            {
                                matchedProjectPaper = matchedPaper.ProjectPapers.FirstOrDefault(pp => pp.ProjectId == projectId.Value);
                            }

                            if (matchedProjectPaper != null)
                            {
                                matchedProjectPaper.QuestionPaperPdfUrl = fileUrl;
                                matchedProjectPaper.UpdatedAt = DateTime.UtcNow;
                                _context.ProjectPapers.Update(matchedProjectPaper);
                            }
                            else
                            {
                                matchedProjectPaper = new ProjectPaper
                                {
                                    ProjectId = projectId.Value,
                                    PaperId = matchedPaper.PaperId,
                                    QuestionPaperPdfUrl = fileUrl,
                                    IsActive = true,
                                    IsSectionConfigured = _context.Sections.Any(s => s.PaperId == matchedPaper.PaperId),
                                    IsExaminerAssigned = false,
                                    CreatedAt = DateTime.UtcNow,
                                    UpdatedAt = DateTime.UtcNow
                                };
                                _context.ProjectPapers.Add(matchedProjectPaper);
                            }
                        }
                        else
                        {
                            foreach (var pp in matchedPaper.ProjectPapers)
                            {
                                pp.QuestionPaperPdfUrl = fileUrl;
                                pp.UpdatedAt = DateTime.UtcNow;
                                _context.ProjectPapers.Update(pp);
                            }
                        }

                        matchedCount++;
                        var matchedCatch = matchedProjectPaper?.CatchNo ?? matchedPaper.ProjectPapers.Select(pp => pp.CatchNo).FirstOrDefault() ?? "";

                        results.Add(new
                        {
                            fileName = originalFileName,
                            status = "Success",
                            message = $"Matched to Paper '{matchedPaper.PaperCode}' ({matchedPaper.PaperName})",
                            paperId = matchedPaper.PaperId,
                            paperCode = matchedPaper.PaperCode,
                            paperName = matchedPaper.PaperName,
                            catchNo = matchedCatch,
                            fileUrl = fileUrl
                        });
                    }
                    else
                    {
                        unmatchedCount++;
                        results.Add(new
                        {
                            fileName = originalFileName,
                            status = "Unmatched",
                            message = $"No paper found matching Catch No / Code '{fileNameWithoutExt}'",
                            paperId = (int?)null,
                            paperCode = "",
                            paperName = "",
                            catchNo = fileNameWithoutExt,
                            fileUrl = ""
                        });
                    }
                }

                await _context.SaveChangesAsync();

                if (projectId.HasValue && projectId.Value > 0)
                {
                    var proj = await _context.Projects.FindAsync(projectId.Value);
                    if (proj != null && proj.UniversityId > 0)
                    {
                        _dailyAllocationService.TriggerAutoAllocationBackground(proj.UniversityId);
                    }
                }

                return Ok(new
                {
                    success = true,
                    totalFiles = files.Count,
                    matchedCount = matchedCount,
                    unmatchedCount = unmatchedCount,
                    message = $"Processed {files.Count} files: {matchedCount} allocated to papers, {unmatchedCount} unmatched.",
                    results = results
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_PAPER")]
        public async Task<IActionResult> BulkImportPapers([FromBody] PaperBulkImportDto dto)
        {
            try
            {
                if (dto == null || !dto.UniversityId.HasValue || dto.UniversityId.Value <= 0)
                    return BadRequest(new { success = false, message = "University ID is required." });

                if (dto.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                int universityId = dto.UniversityId.Value;
                // PaperCode must be unique globally across the database
                var existingCodes = (await _context.Papers
                    .Select(p => p.PaperCode)
                    .ToListAsync())
                    .Select(c => c.Trim().ToLower())
                    .ToHashSet();

                var subjects = await _context.Subjects
                    .Where(s => s.UniversityId == universityId || s.DepartmentSubjects.Any(ds => ds.Department.UniversityId == universityId))
                    .ToListAsync();

                var sectionMasters = await _context.SectionMasters.ToListAsync();

                var batchCodes = new HashSet<string>();
                var pending = new List<(Paper Paper, List<int> SubjectIds, int? BatchId)>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var code = item.PaperCode?.Trim() ?? "";
                    var name = item.PaperName?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(name))
                    {
                        errors.Add($"Row {rowNo}: PaperCode and PaperName are required.");
                        continue;
                    }

                    decimal maxMarks = item.MaxMarks ?? 0;
                    int totalQ = item.TotalQuestions ?? 0;
                    if (maxMarks <= 0 || totalQ <= 0)
                    {
                        errors.Add($"Row {rowNo}: MaxMarks and TotalQuestions must be greater than 0.");
                        continue;
                    }

                    var codeKey = code.ToLower();
                    if (existingCodes.Contains(codeKey) || batchCodes.Contains(codeKey))
                    {
                        errors.Add($"Row {rowNo}: PaperCode '{code}' already exists.");
                        continue;
                    }

                    var subIds = new List<int>();
                    if (!string.IsNullOrWhiteSpace(item.SubjectCodes))
                    {
                        var tokens = item.SubjectCodes.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
                        foreach (var tok in tokens)
                        {
                            var sub = subjects.FirstOrDefault(s =>
                                s.SubCode.Equals(tok, StringComparison.OrdinalIgnoreCase) ||
                                s.SubName.Equals(tok, StringComparison.OrdinalIgnoreCase));
                            if (sub != null && !subIds.Contains(sub.SubjectId))
                                subIds.Add(sub.SubjectId);
                        }
                    }

                    if (subIds.Count == 0)
                    {
                        errors.Add($"Row {rowNo}: At least one valid Subject code/name from this university is required in SubjectCodes.");
                        continue;
                    }

                    int? batchId = (item.SectionBatchId.HasValue && item.SectionBatchId.Value > 0)
                        ? item.SectionBatchId.Value
                        : null;
                    if (batchId.HasValue)
                    {
                        var batchSecs = sectionMasters.Where(sm => sm.BatchId == batchId.Value).ToList();
                        if (!batchSecs.Any())
                        {
                            errors.Add($"Row {rowNo}: SectionBatchId '{batchId.Value}' not found.");
                            continue;
                        }
                        int sumQ = batchSecs.Sum(sm => sm.TotalQuestions);
                        decimal sumM = batchSecs.Sum(sm => sm.TotalMarks);
                        if (sumQ != totalQ)
                        {
                            errors.Add($"Row {rowNo}: TotalQuestions ({totalQ}) must match Batch {batchId.Value} total questions ({sumQ}).");
                            continue;
                        }
                        if (Math.Abs(sumM - maxMarks) > 0.01m)
                        {
                            errors.Add($"Row {rowNo}: MaxMarks ({maxMarks}) must match Batch {batchId.Value} total marks ({sumM}).");
                            continue;
                        }
                    }

                    batchCodes.Add(codeKey);
                    var paper = new Paper
                    {
                        PaperCode = code,
                        PaperName = name,
                        PaperNumber = item.PaperNumber.HasValue && item.PaperNumber.Value > 0 ? item.PaperNumber.Value : 1,
                        MaxMarks = Math.Round(maxMarks, 2, MidpointRounding.AwayFromZero),
                        TotalQuestions = totalQ,
                        Description = item.Description?.Trim(),
                        UniversityId = universityId,
                        BatchId = batchId,
                        IsActive = item.IsActive ?? true,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };
                    _context.Papers.Add(paper);
                    pending.Add((paper, subIds, batchId));
                }

                if (pending.Count > 0)
                {
                    await _context.SaveChangesAsync();
                    foreach (var entry in pending)
                    {
                        foreach (var sid in entry.SubjectIds)
                        {
                            _context.SubjectPapers.Add(new SubjectPaper
                            {
                                PaperId = entry.Paper.PaperId,
                                SubjectId = sid
                            });
                        }
                        if (entry.BatchId.HasValue)
                        {
                            _context.PaperSectionMasters.Add(new PaperSectionMaster
                            {
                                PaperId = entry.Paper.PaperId,
                                BatchId = entry.BatchId.Value,
                                CreatedAt = DateTime.UtcNow
                            });
                        }
                    }
                    await _context.SaveChangesAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = pending.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {pending.Count} papers. Failed rows: {errors.Count}"
                });
            }
            catch (DbUpdateException)
            {
                return BadRequest(new { success = false, message = "One or more paper codes already exist." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing papers." });
            }
        }

        private Task<int> SyncScriptsBatchIdAsync(int projectPaperId, int? batchId)
        {
            return _context.Scripts
                .Where(s => s.ProjectPaperId == projectPaperId)
                .ExecuteUpdateAsync(setter => setter
                    .SetProperty(s => s.BatchId, batchId)
                    .SetProperty(s => s.UpdatedAt, DateTime.UtcNow));
        }
    }
}

