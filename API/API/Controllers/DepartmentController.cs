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
    public class DepartmentController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public DepartmentController(ApplicationDbContext context)
        {
            _context = context;
        }
        [HttpGet]
        [RequirePermission("READ_DEPARTMENT")]
        public async Task<IActionResult> GetDepartments(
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
                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 10 : pageSize, 1, 200);
                var query = _context.Departments.AsQueryable();

                if (universityId.HasValue)
                {
                    query = query.Where(d => d.UniversityId == universityId.Value);
                }

                if (isActive.HasValue)
                {
                    query = query.Where(d => d.IsActive == isActive.Value);
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var s = search.ToLower();
                    query = query.Where(d => d.Name.ToLower().Contains(s));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("name", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(d => d.Name) : query.OrderBy(d => d.Name);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(d => d.IsActive) : query.OrderBy(d => d.IsActive);
                    else
                        query = query.OrderBy(d => d.Name);
                }
                else
                {
                    query = query.OrderBy(d => d.Name);
                }

                var projection = query.Select(d => new
                {
                    departmentId = d.DepartmentId,
                    name = d.Name,
                    isActive = d.IsActive,
                    universityId = d.UniversityId,
                    createdAt = d.CreatedAt,
                    updatedAt = d.UpdatedAt,
                    courses = d.DepartmentCourses.Select(dc => new { id = dc.Course.Id, name = dc.Course.Name }).ToList()
                });

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                var departments = await projection
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = departments,
                    totalCount = totalCount,
                    page = page,
                    pageSize = pageSize,
                    totalPages = totalPages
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

        [HttpGet("{id}")]
        public async Task<ActionResult<Department>> GetDepartment(int id)
        {
            try
            {
                var department = await _context.Departments
                    .Include(d => d.DepartmentCourses)
                        .ThenInclude(dc => dc.Course)
                    .Include(d => d.DepartmentSubjects)
                    .ThenInclude (ds => ds.Subject)
                    .FirstOrDefaultAsync(d => d.DepartmentId == id);

                if (department == null)
                    return NotFound(new { success = false, message = "Department not found" });

                return Ok(department);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("CREATE_DEPARTMENT")]
        public async Task<ActionResult<Department>> CreateDepartment([FromBody] Department department)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(department.Name))
                    return BadRequest(new { success = false, message = "Department name is required" });

                if (department.UniversityId <= 0)
                    return BadRequest(new { success = false, message = "University ID is required" });

                // Verify university exists
                var university = await _context.Universities.FindAsync(department.UniversityId);
                if (university == null)
                    return BadRequest(new { success = false, message = "University not found" });

                // Coordinators can only create departments for their own university
                var userType = User.FindFirst("userType")?.Value;
                if (userType == "coordinator")
                {
                    var userIdClaim = User.FindFirst("id")?.Value;
                    if (int.TryParse(userIdClaim, out int userId))
                    {
                        var user = await _context.Users.FindAsync(userId);
                        if (user?.UniversityId != department.UniversityId)
                            return Forbid();
                    }
                }

                var trimmedName = department.Name.Trim();
                var duplicate = await _context.Departments.AnyAsync(d =>
                    d.UniversityId == department.UniversityId &&
                    d.Name.ToLower() == trimmedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Department '{trimmedName}' already exists for this university" });

                department.Name = trimmedName;
                department.DepartmentId = 0; // Prevent mass assignment ID injection (M8)
                department.IsActive = true;
                department.CreatedAt = DateTime.UtcNow;
                department.UpdatedAt = DateTime.UtcNow;

                _context.Departments.Add(department);
                await _context.SaveChangesAsync();

                return CreatedAtAction(nameof(GetDepartment), new { id = department.DepartmentId }, department);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_DEPARTMENT")]
        public async Task<IActionResult> UpdateDepartment(int id, [FromBody] Department department)
        {
            try
            {
                var existingDepartment = await _context.Departments.FindAsync(id);
                if (existingDepartment == null)
                    return NotFound(new { success = false, message = "Department not found" });

                if (string.IsNullOrWhiteSpace(department.Name))
                    return BadRequest(new { success = false, message = "Department name is required" });

                var trimmedName = department.Name.Trim();
                var duplicate = await _context.Departments.AnyAsync(d =>
                    d.DepartmentId != id &&
                    d.UniversityId == existingDepartment.UniversityId &&
                    d.Name.ToLower() == trimmedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Department '{trimmedName}' already exists for this university" });

                existingDepartment.Name = trimmedName;
                existingDepartment.IsActive = department.IsActive;
                existingDepartment.UpdatedAt = DateTime.UtcNow;

                _context.Departments.Update(existingDepartment);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Department updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_DEPARTMENT")]
        public async Task<IActionResult> BulkImportDepartments([FromBody] DepartmentBulkImportDto dto)
        {
            try
            {
                if (dto == null || !dto.UniversityId.HasValue || dto.UniversityId.Value <= 0)
                    return BadRequest(new { success = false, message = "University ID is required." });

                if (dto.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                int universityId = dto.UniversityId.Value;
                var university = await _context.Universities.FindAsync(universityId);
                if (university == null)
                    return BadRequest(new { success = false, message = "University not found." });

                var userType = User.FindFirst("userType")?.Value;
                if (userType == "coordinator")
                {
                    var userIdClaim = User.FindFirst("id")?.Value;
                    if (int.TryParse(userIdClaim, out int userId))
                    {
                        var user = await _context.Users.FindAsync(userId);
                        if (user?.UniversityId != universityId)
                            return Forbid();
                    }
                }

                var existingNames = (await _context.Departments
                        .Where(d => d.UniversityId == universityId)
                        .Select(d => d.Name)
                        .ToListAsync())
                    .Select(n => n.Trim().ToLower())
                    .ToHashSet();

                var batchNames = new HashSet<string>();
                var toAdd = new List<Department>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var name = (item.DepartmentName ?? item.Name)?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(name))
                    {
                        errors.Add($"Row {rowNo}: DepartmentName is required.");
                        continue;
                    }

                    var key = name.ToLower();
                    if (existingNames.Contains(key) || batchNames.Contains(key))
                    {
                        errors.Add($"Row {rowNo}: Department '{name}' already exists.");
                        continue;
                    }

                    batchNames.Add(key);
                    toAdd.Add(new Department
                    {
                        Name = name,
                        UniversityId = universityId,
                        IsActive = item.IsActive ?? true,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    });
                }

                if (toAdd.Count > 0)
                {
                    _context.Departments.AddRange(toAdd);
                    await _context.SaveChangesAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = toAdd.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {toAdd.Count} departments. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing departments." });
            }
        }

        [HttpGet("{id}/subjects")]
        public async Task<ActionResult<IEnumerable<Subject>>> GetDepartmentSubjects(int id)
        {
            try
            {
                var subjects = await _context.DepartmentSubjects
                    .Where(ds => ds.DepartmentId == id)
                    .Select(ds => ds.Subject)
                    .Where(s => s.Status)
                    .Include(s => s.SubjectPapers)
                        .ThenInclude(sp => sp.Paper)
                    .OrderBy(s => s.SubName)
                    .ToListAsync();

                return Ok(subjects);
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

        [HttpPost("{departmentId}/courses/{courseId}")]
        [RequirePermission("UPDATE_DEPARTMENT")]
        public async Task<IActionResult> AddCourseToDepartment(int departmentId, int courseId)
        {
            try
            {
                var exists = await _context.DepartmentCourses
                    .AnyAsync(dc => dc.DepartmentId == departmentId && dc.CourseId == courseId);

                if (!exists)
                {
                    _context.DepartmentCourses.Add(new DepartmentCourse
                    {
                        DepartmentId = departmentId,
                        CourseId = courseId
                    });
                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = "Course mapped successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{departmentId}/courses/{courseId}")]
        [RequirePermission("UPDATE_DEPARTMENT")]
        public async Task<IActionResult> RemoveCourseFromDepartment(int departmentId, int courseId)
        {
            try
            {
                var mapping = await _context.DepartmentCourses
                    .FirstOrDefaultAsync(dc => dc.DepartmentId == departmentId && dc.CourseId == courseId);

                if (mapping != null)
                {
                    _context.DepartmentCourses.Remove(mapping);
                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = "Course unmapped successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("DELETE_DEPARTMENT")]
        public async Task<IActionResult> DeleteDepartment(int id)
        {
            try
            {
                var department = await _context.Departments.FindAsync(id);
                if (department == null)
                    return NotFound(new { success = false, message = "Department not found" });

                department.IsActive = false;
                department.UpdatedAt = DateTime.UtcNow;

                _context.Departments.Update(department);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Department deactivated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }
}
