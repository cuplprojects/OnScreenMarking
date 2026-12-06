using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Attributes;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    [RequirePermission("VIEW_REPORTS")]
    public class ReportsController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public ReportsController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet("dashboard")]
        public async Task<IActionResult> GetDashboardStats()
        {
            try
            {
                var totalScripts = await _context.Scripts.CountAsync();
                var evaluatedScripts = await _context.Scripts.CountAsync(s => s.Status == ScriptStatus.completed);
                var pendingScripts = await _context.Scripts.CountAsync(s => s.Status == ScriptStatus.pending);
                var inProgressScripts = await _context.Scripts.CountAsync(s => s.Status == ScriptStatus.in_progress || s.Status == ScriptStatus.marking);

                var completedMarkingsQuery = _context.Markings.Where(m => m.Status == MarkingStatus.submitted);
                var completedCount = await completedMarkingsQuery.CountAsync();
                decimal totalMarks = completedCount > 0 ? await completedMarkingsQuery.SumAsync(m => m.TotalMarks) : 0m;
                decimal averageScore = completedCount > 0 ? totalMarks / completedCount : 0m;

                return Ok(new
                {
                    success = true,
                    data = new
                    {
                        totalScripts,
                        evaluatedScripts,
                        pendingScripts,
                        inProgressScripts,
                        averageScore = Math.Round(averageScore, 2),
                        completionRate = totalScripts > 0 ? Math.Round((evaluatedScripts / (decimal)totalScripts) * 100, 2) : 0
                    }
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "An error occurred while generating dashboard stats." });
            }
        }

        [HttpGet("department-wise")]
        public async Task<IActionResult> GetDepartmentWiseStats()
        {
            try
            {
                var departments = await _context.Departments
                    .AsNoTracking()
                    .Where(d => d.IsActive)
                    .ToListAsync();

                var deptIds = departments.Select(d => d.DepartmentId).ToList();

                // Batch fetch all DepartmentSubjects and SubjectPapers in bulk (eliminating N+1 query loop)
                var allDeptSubjects = await _context.DepartmentSubjects
                    .AsNoTracking()
                    .Where(ds => deptIds.Contains(ds.DepartmentId))
                    .ToListAsync();

                var allSubjectIds = allDeptSubjects.Select(ds => ds.SubjectId).Distinct().ToList();

                var allSubjectPapers = await _context.SubjectPapers
                    .AsNoTracking()
                    .Where(sp => allSubjectIds.Contains(sp.SubjectId))
                    .ToListAsync();

                var allPaperIds = allSubjectPapers.Select(sp => sp.PaperId).Distinct().ToList();

                // Aggregate scripts count by PaperId directly in SQL
                var paperScriptCounts = await _context.Scripts
                    .AsNoTracking()
                    .Where(s => s.ProjectPaper != null && allPaperIds.Contains(s.ProjectPaper.PaperId))
                    .GroupBy(s => s.ProjectPaper.PaperId)
                    .Select(g => new { PaperId = g.Key, Count = g.Count() })
                    .ToDictionaryAsync(g => g.PaperId, g => g.Count);

                // Aggregate markings count and sum by PaperId directly in SQL
                var paperMarkingStats = await _context.Markings
                    .AsNoTracking()
                    .Where(m => m.Status == MarkingStatus.submitted && m.Script != null && m.Script.ProjectPaper != null && allPaperIds.Contains(m.Script.ProjectPaper.PaperId))
                    .GroupBy(m => m.Script.ProjectPaper.PaperId)
                    .Select(g => new
                    {
                        PaperId = g.Key,
                        Count = g.Count(),
                        TotalMarks = g.Sum(m => m.TotalMarks)
                    })
                    .ToDictionaryAsync(g => g.PaperId, g => g);

                var deptSubjectsMap = allDeptSubjects
                    .GroupBy(ds => ds.DepartmentId)
                    .ToDictionary(g => g.Key, g => g.Select(ds => ds.SubjectId).ToHashSet());

                var subjectPapersMap = allSubjectPapers
                    .GroupBy(sp => sp.SubjectId)
                    .ToDictionary(g => g.Key, g => g.Select(sp => sp.PaperId).ToList());

                var departmentStats = new List<object>();

                foreach (var department in departments)
                {
                    var subIds = deptSubjectsMap.TryGetValue(department.DepartmentId, out var sIds) ? sIds : new HashSet<int>();
                    var pIds = subIds
                        .SelectMany(sId => subjectPapersMap.TryGetValue(sId, out var pList) ? pList : Enumerable.Empty<int>())
                        .Distinct()
                        .ToList();

                    int totalScriptsCount = pIds.Sum(pId => paperScriptCounts.GetValueOrDefault(pId, 0));
                    int evaluatedCount = pIds.Sum(pId => paperMarkingStats.TryGetValue(pId, out var st) ? st.Count : 0);
                    decimal totalMarks = pIds.Sum(pId => paperMarkingStats.TryGetValue(pId, out var st) ? st.TotalMarks : 0m);
                    decimal avgScore = evaluatedCount > 0 ? totalMarks / evaluatedCount : 0m;

                    departmentStats.Add(new
                    {
                        department = department.Name,
                        total = totalScriptsCount,
                        evaluated = evaluatedCount,
                        pending = Math.Max(0, totalScriptsCount - evaluatedCount),
                        avgScore = Math.Round(avgScore, 2),
                        progress = totalScriptsCount > 0
                            ? Math.Round((evaluatedCount / (decimal)totalScriptsCount) * 100, 2)
                            : 0
                    });
                }

                return Ok(new
                {
                    success = true,
                    data = departmentStats
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new
                {
                    success = false,
                    message = "An error occurred while generating department stats."
                });
            }
        }

        [HttpGet("examiner-performance")]
        public async Task<IActionResult> GetExaminerPerformance(
            [FromQuery] int? universityId = null,
            [FromQuery] int? projectId = null,
            [FromQuery] int? subjectId = null)
        {
            try
            {
                int? targetUniversityId = universityId;
                if (!targetUniversityId.HasValue || targetUniversityId.Value <= 0)
                {
                    var userTypeClaim = User.FindFirst("userType")?.Value
                        ?? User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value;
                    if (!string.Equals(userTypeClaim, "admin", StringComparison.OrdinalIgnoreCase))
                    {
                        var loggedInUserIdStr = User.FindFirst("id")?.Value;
                        if (int.TryParse(loggedInUserIdStr, out int userId))
                        {
                            var userUnivId = await _context.Users
                                .AsNoTracking()
                                .Where(u => u.Id == userId)
                                .Select(u => u.UniversityId)
                                .FirstOrDefaultAsync();
                            if (userUnivId.HasValue && userUnivId.Value > 0)
                            {
                                targetUniversityId = userUnivId.Value;
                            }
                        }
                    }
                }

                var examinersQuery = _context.Users
                    .AsNoTracking()
                    .Where(u => u.UserType == "examiner" && u.IsActive);

                if (targetUniversityId.HasValue && targetUniversityId.Value > 0)
                {
                    examinersQuery = examinersQuery.Where(u => u.UniversityId == targetUniversityId.Value);
                }

                var examiners = await examinersQuery
                    .OrderBy(u => u.Name)
                    .Select(u => new { u.Id, u.Name, u.Email })
                    .ToListAsync();

                var examinerMap = examiners.ToDictionary(e => e.Id);
                var examinerIds = examiners.Select(e => e.Id).ToList();

                // Load matching active ProjectPapers scoped by university, project, and subject
                var ppQuery = _context.ProjectPapers
                    .AsNoTracking()
                    .Where(pp => pp.IsActive && pp.Paper != null && pp.Project != null);

                if (targetUniversityId.HasValue && targetUniversityId.Value > 0)
                {
                    ppQuery = ppQuery.Where(pp =>
                        pp.Project.UniversityId == targetUniversityId.Value ||
                        pp.Paper.UniversityId == targetUniversityId.Value);
                }

                if (projectId.HasValue && projectId.Value > 0)
                {
                    ppQuery = ppQuery.Where(pp => pp.ProjectId == projectId.Value);
                }

                if (subjectId.HasValue && subjectId.Value > 0)
                {
                    ppQuery = ppQuery.Where(pp => pp.Paper.SubjectPapers.Any(sp => sp.SubjectId == subjectId.Value));
                }

                var projectPapers = await ppQuery
                    .Select(pp => new
                    {
                        pp.Id,
                        pp.ProjectId,
                        pp.PaperId,
                        PaperCode = pp.Paper.PaperCode,
                        PaperName = pp.Paper.PaperName
                    })
                    .ToListAsync();

                var ppMap = projectPapers.ToDictionary(pp => pp.Id);
                var projectPaperIds = projectPapers.Select(pp => pp.Id).ToList();

                // Fetch paper-examiner assignments, active allocations, and submitted markings in bulk
                var assignedPairs = (examinerIds.Any() && projectPaperIds.Any())
                    ? await _context.PaperExaminers
                        .AsNoTracking()
                        .Where(pe => pe.IsActive &&
                                     examinerIds.Contains(pe.ExaminerId) &&
                                     projectPaperIds.Contains(pe.ProjectPaperId))
                        .Select(pe => new { pe.ExaminerId, pe.ProjectPaperId })
                        .Distinct()
                        .ToListAsync()
                    : new();

                var activeAllocations = (examinerIds.Any() && projectPaperIds.Any())
                    ? await _context.Allocations
                        .AsNoTracking()
                        .Where(a => a.AssignmentStatus &&
                                    a.Script != null &&
                                    examinerIds.Contains(a.ExaminerId) &&
                                    projectPaperIds.Contains(a.Script.ProjectPaperId))
                        .Select(a => new
                        {
                            a.ExaminerId,
                            ProjectPaperId = a.Script.ProjectPaperId,
                            a.AllocationId,
                            a.ScriptId,
                            a.Status
                        })
                        .ToListAsync()
                    : new();

                var submittedMarkings = (examinerIds.Any() && projectPaperIds.Any())
                    ? await _context.Markings
                        .AsNoTracking()
                        .Where(m => m.Status == MarkingStatus.submitted &&
                                    m.Script != null &&
                                    examinerIds.Contains(m.ExaminerId) &&
                                    projectPaperIds.Contains(m.Script.ProjectPaperId))
                        .Select(m => new
                        {
                            m.ExaminerId,
                            ProjectPaperId = m.Script.ProjectPaperId,
                            m.AllocationId,
                            m.ScriptId,
                            m.TotalMarks,
                            IsContested = m.Script.IsReEvaluationRequested == true
                        })
                        .ToListAsync()
                    : new();

                var pairKeys = new HashSet<(int ExaminerId, int ProjectPaperId)>();
                foreach (var p in assignedPairs) pairKeys.Add((p.ExaminerId, p.ProjectPaperId));
                foreach (var a in activeAllocations) pairKeys.Add((a.ExaminerId, a.ProjectPaperId));
                foreach (var m in submittedMarkings) pairKeys.Add((m.ExaminerId, m.ProjectPaperId));

                var allocsByPair = activeAllocations
                    .GroupBy(a => (a.ExaminerId, a.ProjectPaperId))
                    .ToDictionary(g => g.Key, g => g.ToList());

                var markingsByPair = submittedMarkings
                    .GroupBy(m => (m.ExaminerId, m.ProjectPaperId))
                    .ToDictionary(g => g.Key, g => g.ToList());

                var performanceData = new List<object>();
                var examinersWithRows = new HashSet<int>();

                foreach (var (exId, ppId) in pairKeys)
                {
                    if (!examinerMap.TryGetValue(exId, out var examiner) || !ppMap.TryGetValue(ppId, out var pp))
                        continue;

                    examinersWithRows.Add(exId);

                    var pairAllocs = allocsByPair.GetValueOrDefault((exId, ppId));
                    var pairMarkings = markingsByPair.GetValueOrDefault((exId, ppId));

                    int evaluated = pairMarkings?.Count ?? 0;
                    var submittedAllocIds = pairMarkings != null
                        ? pairMarkings.Select(m => m.AllocationId).ToHashSet()
                        : new HashSet<int>();
                    var submittedScriptIds = pairMarkings != null
                        ? pairMarkings.Select(m => m.ScriptId).ToHashSet()
                        : new HashSet<int>();

                    int notEvaluated = pairAllocs != null
                        ? pairAllocs.Count(a =>
                            a.Status != AllocationStatus.submitted &&
                            !submittedAllocIds.Contains(a.AllocationId) &&
                            !submittedScriptIds.Contains(a.ScriptId))
                        : 0;

                    int allocated = evaluated + notEvaluated;
                    decimal avgMarks = evaluated > 0
                        ? Math.Round(pairMarkings!.Sum(m => m.TotalMarks) / evaluated, 2)
                        : 0m;
                    int contestedCount = pairMarkings?.Count(m => m.IsContested) ?? 0;
                    string accuracy = evaluated > 0
                        ? $"{Math.Round(((decimal)(evaluated - contestedCount) / evaluated) * 100m, 1)}%"
                        : "N/A";

                    string status = allocated == 0
                        ? "No Scripts"
                        : notEvaluated == 0
                            ? "Completed"
                            : evaluated > 0
                                ? "In Progress"
                                : "Pending";

                    performanceData.Add(new
                    {
                        examinerId = examiner.Id,
                        examiner = examiner.Name,
                        email = examiner.Email,
                        projectId = pp.ProjectId,
                        projectPaperId = pp.Id,
                        paperId = pp.PaperId,
                        paperCode = pp.PaperCode ?? "-",
                        paperName = pp.PaperName ?? "-",
                        allocated,
                        evaluated,
                        scriptsEvaluated = evaluated,
                        notEvaluated,
                        status,
                        avgMarks,
                        accuracy
                    });
                }

                // When unfiltered by project/subject, keep examiners who have no assigned papers yet visible
                if ((!projectId.HasValue || projectId.Value <= 0) && (!subjectId.HasValue || subjectId.Value <= 0))
                {
                    foreach (var examiner in examiners.Where(e => !examinersWithRows.Contains(e.Id)))
                    {
                        performanceData.Add(new
                        {
                            examinerId = examiner.Id,
                            examiner = examiner.Name,
                            email = examiner.Email,
                            projectId = (int?)null,
                            projectPaperId = (int?)null,
                            paperId = (int?)null,
                            paperCode = "-",
                            paperName = "-",
                            allocated = 0,
                            evaluated = 0,
                            scriptsEvaluated = 0,
                            notEvaluated = 0,
                            status = "Unassigned",
                            avgMarks = 0m,
                            accuracy = "N/A"
                        });
                    }
                }

                return Ok(new { success = true, data = performanceData });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

       
        [HttpGet("examiner/{examinerId}")]
        public async Task<IActionResult> GetExaminerReport(int examinerId, [FromQuery] int limit = 100)
        {
            try
            {
                limit = Math.Clamp(limit <= 0 ? 100 : limit, 1, 200);

                var markingsQuery = _context.Markings
                    .AsNoTracking()
                    .Where(m => m.ExaminerId == examinerId && m.Status == MarkingStatus.submitted);

                var totalCount = await markingsQuery.CountAsync();
                decimal totalMarks = totalCount > 0 ? await markingsQuery.SumAsync(m => m.TotalMarks) : 0m;
                decimal avgMarks = totalCount > 0 ? totalMarks / totalCount : 0m;

                var markings = await markingsQuery
                    .Include(m => m.Script)
                        .ThenInclude(s => s.ProjectPaper).ThenInclude(pp => pp.Paper)
                            .ThenInclude(p => p.SubjectPapers)
                                .ThenInclude(sp => sp.Subject)
                    .Include(m => m.Allocation)
                    .OrderByDescending(m => m.SubmittedAt)
                    .Take(limit)
                    .ToListAsync();

                var subjectBreakdown = markings
                    .Where(m => m.Script?.ProjectPaper?.Paper?.SubjectPapers != null)
                    .SelectMany(m =>
                        m.Script.ProjectPaper.Paper.SubjectPapers.Select(sp => new
                        {
                            SubjectName = sp.Subject?.SubName ?? "General",
                            Marking = m
                        }))
                    .GroupBy(x => x.SubjectName)
                    .Select(g => new
                    {
                        subject = g.Key,
                        count = g.Count(),
                        totalMarks = g.Sum(x => x.Marking.TotalMarks)
                    })
                    .ToList();

                var projectedMarkings = markings.Select(m => new
                {
                    id = m.Id,
                    scriptId = m.ScriptId,
                    totalMarks = m.TotalMarks,
                    percentage = m.Percentage,
                    remarks = m.Remarks,
                    submittedAt = m.SubmittedAt,
                    paperCode = m.Script?.ProjectPaper?.Paper?.PaperCode,
                    paperName = m.Script?.ProjectPaper?.Paper?.PaperName
                }).ToList();

                return Ok(new
                {
                    success = true,
                    data = new
                    {
                        totalScriptsEvaluated = totalCount,
                        averageMarks = Math.Round(avgMarks, 2),
                        subjectBreakdown,
                        markings = projectedMarkings
                    }
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new
                {
                    success = false,
                    message = "An unexpected error occurred while processing your request."
                });
            }
        }
    }
}
