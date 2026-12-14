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
    public class ProjectController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public ProjectController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        [RequirePermission("READ_PROJECT")]
        public async Task<ActionResult<object>> GetProjects(
            [FromQuery] int? sessionId = null, 
            [FromQuery] int? universityId = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string search = "",
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null)
        {
            try
            {
                var query = _context.Projects.AsQueryable();

                if (sessionId.HasValue)
                    query = query.Where(p => p.SessionId == sessionId.Value);

                if (universityId.HasValue)
                    query = query.Where(p => p.UniversityId == universityId.Value);

                if (isActive.HasValue)
                    query = query.Where(p => p.IsActive == isActive.Value);

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var s = search.ToLower();
                    query = query.Where(p => p.ProjectName.ToLower().Contains(s));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("projectName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(p => p.ProjectName) : query.OrderBy(p => p.ProjectName);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(p => p.IsActive) : query.OrderBy(p => p.IsActive);
                    else if (sortField.Equals("createdAt", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(p => p.CreatedAt) : query.OrderBy(p => p.CreatedAt);
                    else
                        query = query.OrderBy(p => p.ProjectName);
                }
                else
                {
                    query = query.OrderBy(p => p.ProjectName);
                }

                var projection = query.Select(p => new
                {
                    projectId = p.ProjectId,
                    projectName = p.ProjectName,
                    isActive = p.IsActive,
                    autoAllocationEnabled = p.AutoAllocationEnabled,
                    createdAt = p.CreatedAt,
                    sessionId = p.SessionId,
                    universityId = p.UniversityId,
                    session = p.Session != null ? new { sessionName = p.Session.SessionName } : null
                });

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                var projects = await projection
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = projects,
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
        public async Task<ActionResult<Project>> GetProject(int id)
        {
            try
            {
                var project = await _context.Projects
                    .AsNoTracking()
                    .FirstOrDefaultAsync(p => p.ProjectId == id);

                if (project == null)
                    return NotFound(new { success = false, message = "Project not found" });

                project.Session = await _context.Sessions
                    .AsNoTracking()
                    .FirstOrDefaultAsync(s => s.SessionId == project.SessionId);

                project.University = await _context.Universities
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.UniversityId == project.UniversityId);

                project.ProjectPapers = await _context.ProjectPapers
                    .AsNoTracking()
                    .Include(pp => pp.Paper)
                    .Where(pp => pp.ProjectId == id)
                    .ToListAsync();

                return Ok(project);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("CREATE_PROJECT")]
        public async Task<ActionResult<Project>> CreateProject([FromBody] ProjectDto projectDto)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(projectDto.ProjectName))
                    return BadRequest(new { success = false, message = "Project name is required" });

                if (projectDto.SessionId <= 0)
                    return BadRequest(new { success = false, message = "Session ID is required" });

                if (projectDto.UniversityId <= 0)
                    return BadRequest(new { success = false, message = "University ID is required" });

                var trimmedName = projectDto.ProjectName.Trim();
                var duplicate = await _context.Projects.AnyAsync(p =>
                    p.UniversityId == projectDto.UniversityId &&
                    p.ProjectName.ToLower() == trimmedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Project '{trimmedName}' already exists for this university" });

                // Verify session exists
                var session = await _context.Sessions.FindAsync(projectDto.SessionId);
                if (session == null)
                    return BadRequest(new { success = false, message = "Session not found" });

                // Verify university exists
                var university = await _context.Universities.FindAsync(projectDto.UniversityId);
                if (university == null)
                    return BadRequest(new { success = false, message = "University not found" });

                var project = new Project
                {
                    ProjectName = trimmedName,
                    SessionId = projectDto.SessionId,
                    UniversityId = projectDto.UniversityId,
                    IsActive = projectDto.IsActive,
                    AutoAllocationEnabled = projectDto.AutoAllocationEnabled,
                    CreatedAt = DateTime.UtcNow
                };

                _context.Projects.Add(project);
                await _context.SaveChangesAsync();

                return CreatedAtAction(nameof(GetProject), new { id = project.ProjectId }, project);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_PROJECT")]
        public async Task<IActionResult> UpdateProject(int id, [FromBody] ProjectDto projectDto)
        {
            try
            {
                var project = await _context.Projects.FindAsync(id);
                if (project == null)
                    return NotFound(new { success = false, message = "Project not found" });

                int targetUniId = projectDto.UniversityId > 0 ? projectDto.UniversityId : project.UniversityId;

                if (!string.IsNullOrWhiteSpace(projectDto.ProjectName))
                {
                    var trimmedName = projectDto.ProjectName.Trim();
                    var duplicate = await _context.Projects.AnyAsync(p =>
                        p.ProjectId != id &&
                        p.UniversityId == targetUniId &&
                        p.ProjectName.ToLower() == trimmedName.ToLower());
                    if (duplicate)
                        return BadRequest(new { success = false, message = $"Project '{trimmedName}' already exists for this university" });

                    project.ProjectName = trimmedName;
                }

                if (projectDto.SessionId > 0)
                {
                    var sessionExists = await _context.Sessions.AnyAsync(s => s.SessionId == projectDto.SessionId);
                    if (sessionExists)
                    {
                        project.SessionId = projectDto.SessionId;
                    }
                }

                if (projectDto.UniversityId > 0)
                {
                    project.UniversityId = projectDto.UniversityId;
                }

                project.AutoAllocationEnabled = projectDto.AutoAllocationEnabled;

                if (project.IsActive && !projectDto.IsActive)
                {
                    int pendingScriptsCount = await GetIncompleteScriptsCountAsync(id);
                    if (pendingScriptsCount > 0)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = $"Cannot mark project inactive: still {pendingScriptsCount} pending script(s) are there. Complete all scripts before deactivating this project."
                        });
                    }
                }

                project.IsActive = projectDto.IsActive;

                _context.Projects.Update(project);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Project updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}/papers")]
        public async Task<ActionResult<IEnumerable<Paper>>> GetProjectPapers(int id)
        {
            try
            {
                var papers = await _context.Papers
                    .Where(p => p.ProjectPapers.FirstOrDefault().ProjectId == id && p.IsActive)
                    .Include(p => p.SubjectPapers)
                        .ThenInclude(sp => sp.Subject)
                    .Include(p => p.Sections)
                    .OrderBy(p => p.PaperNumber)
                    .ToListAsync();

                return Ok(papers);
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

        [HttpDelete("{id}")]
        [RequirePermission("DELETE_PROJECT")]
        public async Task<IActionResult> DeleteProject(int id)
        {
            try
            {
                var project = await _context.Projects.FindAsync(id);
                if (project == null)
                    return NotFound(new { success = false, message = "Project not found" });

                if (project.IsActive)
                {
                    int pendingScriptsCount = await GetIncompleteScriptsCountAsync(id);
                    if (pendingScriptsCount > 0)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = $"Cannot mark project inactive: still {pendingScriptsCount} pending script(s) are there. Complete all scripts before deactivating this project."
                        });
                    }
                }

                project.IsActive = false;
                _context.Projects.Update(project);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Project deactivated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_PROJECT")]
        public async Task<IActionResult> BulkImportProjects([FromBody] ProjectBulkImportDto dto)
        {
            try
            {
                if (dto == null || !dto.UniversityId.HasValue || dto.UniversityId.Value <= 0)
                    return BadRequest(new { success = false, message = "University ID is required." });

                if (dto.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                int universityId = dto.UniversityId.Value;
                var existingNames = (await _context.Projects
                        .Where(p => p.UniversityId == universityId)
                        .Select(p => p.ProjectName)
                        .ToListAsync())
                    .Select(n => n.Trim().ToLower())
                    .ToHashSet();

                var sessions = await _context.Sessions.ToListAsync();
                var batchNames = new HashSet<string>();
                var toAdd = new List<Project>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var name = item.ProjectName?.Trim() ?? "";
                    var sessionName = item.SessionName?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(sessionName))
                    {
                        errors.Add($"Row {rowNo}: ProjectName and SessionName are required.");
                        continue;
                    }

                    var session = sessions.FirstOrDefault(s => s.SessionName.Equals(sessionName, StringComparison.OrdinalIgnoreCase));
                    if (session == null)
                    {
                        errors.Add($"Row {rowNo}: Session '{sessionName}' not found.");
                        continue;
                    }

                    var key = name.ToLower();
                    if (existingNames.Contains(key) || batchNames.Contains(key))
                    {
                        errors.Add($"Row {rowNo}: Project '{name}' already exists.");
                        continue;
                    }

                    batchNames.Add(key);
                    toAdd.Add(new Project
                    {
                        ProjectName = name,
                        SessionId = session.SessionId,
                        UniversityId = universityId,
                        IsActive = item.IsActive ?? true,
                        CreatedAt = DateTime.UtcNow
                    });
                }

                if (toAdd.Count > 0)
                {
                    _context.Projects.AddRange(toAdd);
                    await _context.SaveChangesAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = toAdd.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {toAdd.Count} projects. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing projects." });
            }
        }

        private async Task<int> GetIncompleteScriptsCountAsync(int projectId)
        {
            return await _context.Scripts
                .AsNoTracking()
                .CountAsync(s =>
                    (s.ProjectId == projectId || (s.ProjectPaper != null && s.ProjectPaper.ProjectId == projectId)) &&
                    s.Status != ScriptStatus.completed);
        }
    }
}
