using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Attributes;
using API.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace API.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    [Authorize]
    public class UniversitiesController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public UniversitiesController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        [AllowAnonymous]
        public async Task<IActionResult> GetUniversities(
            [FromQuery] int page = 0,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? search = null,
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null,
            [FromQuery] bool? isFaceDetectionEnabled = null)
        {
            try
            {
                var query = _context.Universities.AsQueryable();

                if (isActive.HasValue)
                {
                    query = query.Where(u => u.IsActive == isActive.Value);
                }

                if (isFaceDetectionEnabled.HasValue)
                {
                    query = query.Where(u => u.IsFaceDetectionEnabled == isFaceDetectionEnabled.Value);
                }

                if (!string.IsNullOrEmpty(search))
                {
                    var s = search.ToLower();
                    query = query.Where(u => u.UniversityName.ToLower().Contains(s));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("universityName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.UniversityName) : query.OrderBy(u => u.UniversityName);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.IsActive) : query.OrderBy(u => u.IsActive);
                    else if (sortField.Equals("isFaceDetectionEnabled", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.IsFaceDetectionEnabled) : query.OrderBy(u => u.IsFaceDetectionEnabled);
                    else if (sortField.Equals("createdAt", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.CreatedAt) : query.OrderBy(u => u.CreatedAt);
                    else
                        query = query.OrderBy(u => u.UniversityName);
                }
                else
                {
                    query = query.OrderBy(u => u.UniversityName);
                }

                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);
                if (page > 0)
                {
                    query = query.Skip((page - 1) * pageSize).Take(pageSize);
                }
                else
                {
                    query = query.Take(pageSize);
                }

                var universities = await query
                    .Select(u => new
                    {
                        u.UniversityId,
                        u.UniversityName,
                        u.IsActive,
                        u.IsFaceDetectionEnabled,
                        u.PaperCodeCatch,
                        u.CreatedAt,
                        u.UpdatedAt,
                        AssignmentTypes = u.AssignmentTypes.Select(at => new
                        {
                            at.Id,
                            at.Type,
                            at.DailyLimit,
                            at.TimePerCopy,
                            at.ReassignmentHours
                        }).ToList(),
                        Departments = u.Departments.Select(d => new { d.DepartmentId }).ToList(),
                        Projects = u.Projects.Select(p => new { p.ProjectId }).ToList()
                    })
                    .ToListAsync();

                if (page == 0) // Meaning old behavior is expected or explicitly asking for all
                {
                    // Some endpoints might expect just active universities if page is 0
                    if (!isActive.HasValue) 
                    {
                        // Let's keep returning active universities by default for unpaginated lists unless specified
                        var activeUnies = universities.Where(u => u.IsActive).ToList();
                        return Ok(activeUnies);
                    }
                    return Ok(universities);
                }

                var totalPages = pageSize > 0 ? (int)Math.Ceiling((double)totalCount / pageSize) : 1;

                return Ok(new
                {
                    items = universities,
                    totalCount = totalCount,
                    totalPages = totalPages
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<University>> GetUniversity(int id, [FromQuery] bool? activeProjectsOnly = null)
        {
            try
            {
                var userType = User.FindFirst("userType")?.Value ?? User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value;
                bool filterActive = activeProjectsOnly ?? (userType != null && !userType.Equals("admin", StringComparison.OrdinalIgnoreCase));

                var universityQuery = _context.Universities
                    .Include(u => u.Departments)
                    .Include(u => u.AssignmentTypes);

                var university = filterActive
                    ? await universityQuery
                        .Include(u => u.Projects.Where(p => p.IsActive))
                        .FirstOrDefaultAsync(u => u.UniversityId == id)
                    : await universityQuery
                        .Include(u => u.Projects)
                        .FirstOrDefaultAsync(u => u.UniversityId == id);

                if (university == null)
                    return NotFound(new { success = false, message = "University not found" });

                return Ok(university);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("CREATE_UNIVERSITY")]
        public async Task<ActionResult<University>> CreateUniversity([FromBody] UniversityUpsertDto dto)
        {
            try
            {
                if (dto == null || string.IsNullOrWhiteSpace(dto.UniversityName))
                    return BadRequest(new { success = false, message = "University name is required" });

                bool isAdmin = IsAdminUser();
                if (dto.IsFaceDetectionEnabled == true && !isAdmin)
                    return StatusCode(403, new { success = false, message = "Only admin users can edit face detection settings." });

                var trimmedName = dto.UniversityName.Trim();
                var duplicate = await _context.Universities
                    .AnyAsync(u => u.UniversityName.ToLower() == trimmedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"University '{trimmedName}' already exists" });

                var university = new University
                {
                    UniversityName = trimmedName,
                    IsActive = dto.IsActive,
                    IsFaceDetectionEnabled = isAdmin ? (dto.IsFaceDetectionEnabled ?? false) : false,
                    PaperCodeCatch = dto.PaperCodeCatch ?? false,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };

                _context.Universities.Add(university);
                await _context.SaveChangesAsync();

                return CreatedAtAction(nameof(GetUniversity), new { id = university.UniversityId }, university);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_UNIVERSITY")]
        public async Task<IActionResult> UpdateUniversity(int id, [FromBody] UniversityUpsertDto dto)
        {
            try
            {
                var existingUniversity = await _context.Universities.FindAsync(id);
                if (existingUniversity == null)
                    return NotFound(new { success = false, message = "University not found" });

                if (dto == null || string.IsNullOrWhiteSpace(dto.UniversityName))
                    return BadRequest(new { success = false, message = "University name is required" });

                var trimmedName = dto.UniversityName.Trim();
                var duplicate = await _context.Universities
                    .AnyAsync(u => u.UniversityId != id && u.UniversityName.ToLower() == trimmedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"University '{trimmedName}' already exists" });

                if (dto.IsFaceDetectionEnabled.HasValue && dto.IsFaceDetectionEnabled.Value != existingUniversity.IsFaceDetectionEnabled)
                {
                    if (!IsAdminUser())
                        return StatusCode(403, new { success = false, message = "Only admin users can edit face detection settings." });

                    existingUniversity.IsFaceDetectionEnabled = dto.IsFaceDetectionEnabled.Value;
                }

                if (dto.PaperCodeCatch.HasValue)
                {
                    existingUniversity.PaperCodeCatch = dto.PaperCodeCatch.Value;
                }

                existingUniversity.UniversityName = trimmedName;
                existingUniversity.IsActive = dto.IsActive;
                existingUniversity.UpdatedAt = DateTime.UtcNow;

                _context.Universities.Update(existingUniversity);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "University updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_UNIVERSITY")]
        public async Task<IActionResult> BulkImportUniversities([FromBody] UniversityBulkImportDto dto)
        {
            try
            {
                if (dto?.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                var existingNames = (await _context.Universities.Select(u => u.UniversityName).ToListAsync())
                    .Select(n => n.Trim().ToLower())
                    .ToHashSet();

                var batchNames = new HashSet<string>();
                var toAdd = new List<University>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var name = item.UniversityName?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(name))
                    {
                        errors.Add($"Row {rowNo}: UniversityName is required.");
                        continue;
                    }

                    var key = name.ToLower();
                    if (existingNames.Contains(key) || batchNames.Contains(key))
                    {
                        errors.Add($"Row {rowNo}: University '{name}' already exists.");
                        continue;
                    }

                    bool isAdmin = IsAdminUser();
                    batchNames.Add(key);
                    toAdd.Add(new University
                    {
                        UniversityName = name,
                        IsActive = item.IsActive ?? true,
                        IsFaceDetectionEnabled = isAdmin ? (item.IsFaceDetectionEnabled ?? false) : false,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    });
                }

                if (toAdd.Count > 0)
                {
                    _context.Universities.AddRange(toAdd);
                    await _context.SaveChangesAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = toAdd.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {toAdd.Count} universities. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing universities." });
            }
        }

        [HttpGet("{id}/departments")]
        public async Task<ActionResult<IEnumerable<Department>>> GetUniversityDepartments(int id)
        {
            try
            {
                var departments = await _context.Departments
                    .Where(d => d.UniversityId == id && d.IsActive)
                    .Include(d => d.DepartmentSubjects)
                        .ThenInclude(ds => ds.Subject)
                    .OrderBy(d => d.Name)
                    .ToListAsync();

                return Ok(departments);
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

        [HttpGet("current/my-university")]
        public async Task<ActionResult<University>> GetMyUniversity([FromQuery] bool? activeProjectsOnly = null)
        {
            try
            {
                var userIdClaim = User.FindFirst("id")?.Value;
                if (!int.TryParse(userIdClaim, out int userId))
                    return Unauthorized(new { success = false, message = "Invalid user" });

                var user = await _context.Users
                    .AsNoTracking()
                    .Include(u => u.University)
                    .FirstOrDefaultAsync(u => u.Id == userId);

                if (user == null || user.UniversityId == null)
                    return NotFound(new { success = false, message = "User not associated with a university" });

                bool filterActive = activeProjectsOnly ?? (!string.Equals(user.UserType, "admin", StringComparison.OrdinalIgnoreCase));

                var universityQuery = _context.Universities
                    .AsNoTracking()
                    .Include(u => u.Departments);

                var university = filterActive
                    ? await universityQuery
                        .Include(u => u.Projects.Where(p => p.IsActive))
                        .FirstOrDefaultAsync(u => u.UniversityId == user.UniversityId)
                    : await universityQuery
                        .Include(u => u.Projects)
                        .FirstOrDefaultAsync(u => u.UniversityId == user.UniversityId);

                if (university == null)
                    return NotFound(new { success = false, message = "University not found" });

                return Ok(university);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("search")]
        [AllowAnonymous]
        public async Task<IActionResult> SearchUniversities(
            [FromQuery] string? query = null,
            [FromQuery] int skip = 0,
            [FromQuery] int take = 10)
        {
            try
            {
                // Start with active universities only
                var baseQuery = _context.Universities
                    .Where(u => u.IsActive)
                    .AsQueryable();

                // Apply fuzzy search if query provided
                if (!string.IsNullOrEmpty(query))
                {
                    var searchLower = query.ToLower();
                    baseQuery = baseQuery.Where(u => u.UniversityName.ToLower().Contains(searchLower));
                }

                var totalCount = await baseQuery.CountAsync();

                skip = Math.Max(0, skip);
                take = Math.Clamp(take <= 0 ? 10 : take, 1, 100);

                // Order by name and apply pagination
                var results = await baseQuery
                    .OrderBy(u => u.UniversityName)
                    .Skip(skip)
                    .Take(take)
                    .Select(u => new
                    {
                        u.UniversityId,
                        u.UniversityName,
                        u.IsActive,
                        u.IsFaceDetectionEnabled,
                        u.PaperCodeCatch,
                        u.CreatedAt,
                        u.UpdatedAt,
                        Departments = u.Departments.Select(d => new { d.DepartmentId }).ToList(),
                        Projects = u.Projects.Select(p => new { p.ProjectId }).ToList()
                    })
                    .ToListAsync();

                return Ok(new
                {
                    items = results,
                    totalCount = totalCount,
                    skip = skip,
                    take = take,
                    hasMore = (skip + take) < totalCount
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        private bool IsAdminUser()
        {
            var userType = User.FindFirst("userType")?.Value
                ?? User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value
                ?? "";
            return userType.Equals("admin", StringComparison.OrdinalIgnoreCase)
                || userType.Equals("superadmin", StringComparison.OrdinalIgnoreCase);
        }

        private async Task<bool> HasPermissionAsync(string permission)
        {
            var userType = User.FindFirst("userType")?.Value;
            if (string.IsNullOrEmpty(userType)) return false;

            var permService = HttpContext.RequestServices.GetService<IPermissionService>();
            if (permService != null)
            {
                return await permService.HasPermissionAsync(userType, permission);
            }

            return userType.Equals("admin", StringComparison.OrdinalIgnoreCase);
        }

        // Helper to resolve the active universityId for coordinator or admin
        private async Task<int?> GetTargetUniversityIdAsync(int? queryUniversityId)
        {
            if (queryUniversityId.HasValue && queryUniversityId.Value > 0)
            {
                return queryUniversityId.Value;
            }

            var loggedInUserIdStr = User.FindFirst("id")?.Value;
            if (int.TryParse(loggedInUserIdStr, out int userId))
            {
                var userRecord = await _context.Users
                    .Where(u => u.Id == userId)
                    .Select(u => new { u.UniversityId })
                    .FirstOrDefaultAsync();

                if (userRecord?.UniversityId != null && userRecord.UniversityId > 0)
                {
                    return userRecord.UniversityId;
                }
            }

            // Fallback to first active university if only one exists
            var fallbackId = await _context.Universities
                .Where(u => u.IsActive)
                .OrderBy(u => u.UniversityId)
                .Select(u => u.UniversityId)
                .FirstOrDefaultAsync();

            return fallbackId > 0 ? fallbackId : null;
        }

        /// <summary>
        /// GET /api/Universities/assignment-settings
        /// GET /api/Universities/assignment-type
        /// Gets the university and its configured AssignmentType (with DailyLimit and TimePerCopy)
        /// </summary>
        [HttpGet("assignment-settings")]
        [HttpGet("assignment-type")]
        [Authorize]
        public async Task<IActionResult> GetAssignmentSettings([FromQuery] int? universityId = null)
        {
            try
            {
                var userType = User.FindFirst("userType")?.Value ?? "";
                bool isPrivilegedRole = userType.Equals("admin", StringComparison.OrdinalIgnoreCase) || 
                                       userType.Equals("coordinator", StringComparison.OrdinalIgnoreCase);

                if (!isPrivilegedRole && !await HasPermissionAsync("MANAGE_SETTINGS"))
                {
                    return StatusCode(403, new { success = false, message = "You do not have permission to view settings." });
                }

                int? targetUniversityId = await GetTargetUniversityIdAsync(universityId);

                var query = _context.Universities
                    .Include(u => u.AssignmentTypes)
                    .AsQueryable();

                if (targetUniversityId.HasValue && targetUniversityId.Value > 0)
                {
                    query = query.Where(u => u.UniversityId == targetUniversityId.Value);
                }

                var list = await query
                    .OrderBy(u => u.UniversityName)
                    .Select(u => new
                    {
                        universityId = u.UniversityId,
                        universityName = u.UniversityName,
                        assignmentTypeId = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => (int?)at.Id).FirstOrDefault(),
                        assignmentType = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.Type).FirstOrDefault(),
                        dailyLimit = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.DailyLimit).FirstOrDefault(),
                        timePerCopy = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.TimePerCopy).FirstOrDefault(),
                        reassignmentHours = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.ReassignmentHours).FirstOrDefault(),
                        assignmentTypes = u.AssignmentTypes.Select(at => new
                        {
                            id = at.Id,
                            type = at.Type,
                            dailyLimit = at.DailyLimit,
                            timePerCopy = at.TimePerCopy,
                            reassignmentHours = at.ReassignmentHours,
                            updatedAt = at.UpdatedAt
                        }).ToList(),
                        updatedAt = u.UpdatedAt
                    })
                    .ToListAsync();

                // If targetUniversityId was filtered and returned empty, return all active universities
                if (list.Count == 0)
                {
                    list = await _context.Universities
                        .Include(u => u.AssignmentTypes)
                        .Where(u => u.IsActive)
                        .OrderBy(u => u.UniversityName)
                        .Select(u => new
                        {
                            universityId = u.UniversityId,
                            universityName = u.UniversityName,
                            assignmentTypeId = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => (int?)at.Id).FirstOrDefault(),
                            assignmentType = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.Type).FirstOrDefault(),
                            dailyLimit = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.DailyLimit).FirstOrDefault(),
                            timePerCopy = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.TimePerCopy).FirstOrDefault(),
                            reassignmentHours = u.AssignmentTypes.OrderByDescending(at => at.UpdatedAt).Select(at => at.ReassignmentHours).FirstOrDefault(),
                            assignmentTypes = u.AssignmentTypes.Select(at => new
                            {
                                id = at.Id,
                                type = at.Type,
                                dailyLimit = at.DailyLimit,
                                timePerCopy = at.TimePerCopy,
                                reassignmentHours = at.ReassignmentHours,
                                updatedAt = at.UpdatedAt
                            }).ToList(),
                            updatedAt = u.UpdatedAt
                        })
                        .ToListAsync();
                }

                return Ok(list);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// POST /api/Universities/assignment-setting
        /// POST /api/Universities/assignment-type
        /// PUT /api/Universities/assignment-type
        /// Updates AssignmentTypeId in Universities table
        /// </summary>
        [HttpPost("assignment-setting")]
        [HttpPost("assignment-type")]
        [HttpPut("assignment-type")]
        [Authorize]
        public async Task<IActionResult> SetAssignmentSetting([FromBody] UniversityAssignmentSettingDto dto)
        {
            try
            {
                var userType = User.FindFirst("userType")?.Value ?? "";
                bool isPrivilegedRole = userType.Equals("admin", StringComparison.OrdinalIgnoreCase) || 
                                       userType.Equals("coordinator", StringComparison.OrdinalIgnoreCase);

                if (!isPrivilegedRole && !await HasPermissionAsync("MANAGE_SETTINGS"))
                {
                    return StatusCode(403, new { success = false, message = "You do not have permission to manage settings." });
                }

                if (dto == null || dto.AssignmentTypeId <= 0)
                {
                    return BadRequest(new { success = false, message = "Assignment Type is required" });
                }

                int? targetUniversityId = await GetTargetUniversityIdAsync(dto.UniversityId);
                if (!targetUniversityId.HasValue || targetUniversityId.Value <= 0)
                {
                    return BadRequest(new { success = false, message = "University ID is required" });
                }

                var university = await _context.Universities
                    .FirstOrDefaultAsync(u => u.UniversityId == targetUniversityId.Value);

                if (university == null)
                {
                    return NotFound(new { success = false, message = "University not found" });
                }

                var assignType = await _context.AssignmentTypes.FindAsync(dto.AssignmentTypeId);
                if (assignType == null)
                {
                    return BadRequest(new { success = false, message = "Invalid Assignment Type ID" });
                }

                assignType.UniversityId = university.UniversityId;
                assignType.UpdatedAt = DateTime.UtcNow;
                _context.AssignmentTypes.Update(assignType);

                university.UpdatedAt = DateTime.UtcNow;
                _context.Universities.Update(university);
                await _context.SaveChangesAsync();

                return Ok(new
                {
                    success = true,
                    message = $"University assignment type updated to '{assignType.Type}' successfully",
                    data = new
                    {
                        universityId = university.UniversityId,
                        universityName = university.UniversityName,
                        assignmentTypeId = assignType.Id,
                        assignmentType = assignType.Type,
                        dailyLimit = assignType.DailyLimit,
                        timePerCopy = assignType.TimePerCopy,
                        reassignmentHours = assignType.ReassignmentHours
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}/paper-code-catch")]
        public async Task<IActionResult> UpdatePaperCodeCatch(int id, [FromBody] PaperCodeCatchDto dto)
        {
            try
            {
                var existingUniversity = await _context.Universities.FindAsync(id);
                if (existingUniversity == null)
                    return NotFound(new { success = false, message = "University not found" });

                if (!IsAdminUser())
                {
                    var userIdClaim = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value ?? User.FindFirst("userId")?.Value;
                    int.TryParse(userIdClaim, out int currentUserId);
                    var currentUser = await _context.Users.FirstOrDefaultAsync(u => u.Id == currentUserId);
                    var role = currentUser != null ? await _context.Roles.FirstOrDefaultAsync(r => r.RoleName == currentUser.UserType) : null;
                    if (currentUser == null || currentUser.UniversityId != id || (role?.HierarchyLevel ?? 99) > 2)
                        return StatusCode(403, new { success = false, message = "Only Coordinator and above roles can update this setting for their university." });
                }

                existingUniversity.PaperCodeCatch = dto.PaperCodeCatch;
                existingUniversity.UpdatedAt = DateTime.UtcNow;
                await _context.SaveChangesAsync();

                return Ok(new { success = true, paperCodeCatch = existingUniversity.PaperCodeCatch });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }

    public class PaperCodeCatchDto
    {
        public bool PaperCodeCatch { get; set; }
    }

    public class UniversityUpsertDto
    {
        public string UniversityName { get; set; } = string.Empty;
        public bool IsActive { get; set; } = true;
        public bool? IsFaceDetectionEnabled { get; set; }
        public bool? PaperCodeCatch { get; set; }
    }

    public class UniversityAssignmentSettingDto
    {
        public int? UniversityId { get; set; }
        public int AssignmentTypeId { get; set; }
    }
}
