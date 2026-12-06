using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Attributes;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class CoursesController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public CoursesController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        [RequirePermission("READ_COURSE")]
        public async Task<IActionResult> GetCourses(
            [FromQuery] int? departmentId = null,
            [FromQuery] int? universityId = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string search = "",
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null,
            [FromQuery] string type = null)
        {
            try
            {
                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 10 : pageSize, 1, 200);
                var query = _context.Courses.AsQueryable();

                if (departmentId.HasValue)
                {
                    query = query.Where(c => c.DepartmentCourses.Any(dc => dc.DepartmentId == departmentId.Value));
                }
                else if (universityId.HasValue)
                {
                    query = query.Where(c => c.UniversityId == universityId.Value || c.DepartmentCourses.Any(dc => dc.Department.UniversityId == universityId.Value));
                }

                if (isActive.HasValue)
                {
                    query = query.Where(c => c.IsActive == isActive.Value);
                }

                if (!string.IsNullOrWhiteSpace(type))
                {
                    query = query.Where(c => c.Type == type);
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var s = search.ToLower();
                    query = query.Where(c => c.Name.ToLower().Contains(s));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("name", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(c => c.Name) : query.OrderBy(c => c.Name);
                    else if (sortField.Equals("type", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(c => c.Type) : query.OrderBy(c => c.Type);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(c => c.IsActive) : query.OrderBy(c => c.IsActive);
                    else
                        query = query.OrderBy(c => c.Name);
                }
                else
                {
                    query = query.OrderBy(c => c.Name);
                }

                var projection = query.Select(c => new
                {
                    id = c.Id,
                    name = c.Name,
                    type = c.Type,
                    isActive = c.IsActive,
                    departmentId = c.DepartmentCourses.Select(dc => dc.DepartmentId).FirstOrDefault(),
                    department = c.DepartmentCourses.Select(dc => new { name = dc.Department.Name }).FirstOrDefault(),
                    courseSubjects = c.CourseSubjects.Select(cs => new
                    {
                        subject = cs.Subject != null ? new { subName = cs.Subject.SubName, subCode = cs.Subject.SubCode } : null
                    }).ToList()
                });

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                var courses = await projection
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = courses,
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
        public async Task<ActionResult<Courses>> GetCourse(int id)
        {
            try
            {
                var course = await _context.Courses
                    .Include(c => c.DepartmentCourses)
                        .ThenInclude(dc => dc.Department)
                    .Include(c => c.CourseSubjects)
                        .ThenInclude(cs => cs.Subject)
                    .FirstOrDefaultAsync(c => c.Id == id);

                if (course == null)
                    return NotFound(new { success = false, message = "Course not found" });

                return Ok(course);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("CREATE_COURSE")]
        public async Task<ActionResult<Courses>> CreateCourse([FromBody] CourseDto courseDto)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(courseDto.Name))
                    return BadRequest(new { success = false, message = "Course name is required" });

                var trimmedName = courseDto.Name.Trim();
                int resolvedUniversityId = courseDto.UniversityId ?? 0;

                if (courseDto.DepartmentId.HasValue && courseDto.DepartmentId.Value > 0 && resolvedUniversityId == 0)
                {
                    var department = await _context.Departments.FindAsync(courseDto.DepartmentId.Value);
                    if (department != null)
                    {
                        resolvedUniversityId = department.UniversityId;
                    }
                }

                var duplicate = await _context.Courses.AnyAsync(c =>
                    (c.UniversityId == resolvedUniversityId || c.DepartmentCourses.Any(dc => dc.Department.UniversityId == resolvedUniversityId)) &&
                    c.Name.ToLower() == trimmedName.ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Course '{trimmedName}' already exists" });

                var course = new Courses
                {
                    Name = trimmedName,
                    Type = string.IsNullOrWhiteSpace(courseDto.Type) ? "UG" : courseDto.Type.Trim(),
                    UniversityId = resolvedUniversityId,
                    IsActive = courseDto.IsActive
                };

                _context.Courses.Add(course);
                await _context.SaveChangesAsync();

                if (courseDto.DepartmentId.HasValue && courseDto.DepartmentId.Value > 0)
                {
                    var departmentCourse = new DepartmentCourse
                    {
                        DepartmentId = courseDto.DepartmentId.Value,
                        CourseId = course.Id
                    };
                    _context.DepartmentCourses.Add(departmentCourse);
                    await _context.SaveChangesAsync();
                }

                return CreatedAtAction(nameof(GetCourse), new { id = course.Id }, course);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_COURSE")]
        public async Task<IActionResult> UpdateCourse(int id, [FromBody] CourseDto courseDto)
        {
            try
            {
                var course = await _context.Courses.FindAsync(id);
                if (course == null)
                    return NotFound(new { success = false, message = "Course not found" });

                if (!string.IsNullOrWhiteSpace(courseDto.Name))
                {
                    var trimmedName = courseDto.Name.Trim();
                    var duplicate = await _context.Courses.AnyAsync(c =>
                        c.Id != id &&
                        (c.UniversityId == course.UniversityId || c.DepartmentCourses.Any(dc => dc.Department.UniversityId == course.UniversityId)) &&
                        c.Name.ToLower() == trimmedName.ToLower());
                    if (duplicate)
                        return BadRequest(new { success = false, message = $"Course '{trimmedName}' already exists" });

                    course.Name = trimmedName;
                }
                
                course.Type = courseDto.Type;
                course.IsActive = courseDto.IsActive;
                if (courseDto.DepartmentId.HasValue && courseDto.DepartmentId.Value > 0)
                {
                    var deptId = courseDto.DepartmentId.Value;
                    // For single department mapping from existing API payload
                    var existingMapping = await _context.DepartmentCourses.FirstOrDefaultAsync(dc => dc.CourseId == course.Id);
                    if (existingMapping != null)
                    {
                        if (existingMapping.DepartmentId != deptId)
                        {
                            _context.DepartmentCourses.Remove(existingMapping);
                            _context.DepartmentCourses.Add(new DepartmentCourse { CourseId = course.Id, DepartmentId = deptId });
                        }
                    }
                    else
                    {
                        _context.DepartmentCourses.Add(new DepartmentCourse { CourseId = course.Id, DepartmentId = deptId });
                    }
                }

                _context.Courses.Update(course);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Course updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("DELETE_COURSE")]
        public async Task<IActionResult> DeleteCourse(int id)
        {
            try
            {
                var course = await _context.Courses.FindAsync(id);
                if (course == null)
                    return NotFound(new { success = false, message = "Course not found" });

                course.IsActive = false;
                _context.Courses.Update(course);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Course deactivated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}/subjects")]
        public async Task<ActionResult<IEnumerable<Subject>>> GetCourseSubjects(int id)
        {
            try
            {
                var subjects = await _context.CourseSubjects
                    .Where(cs => cs.CourseId == id)
                    .Select(cs => cs.Subject)
                    .Where(s => s.Status)
                    .ToListAsync();

                return Ok(subjects);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("{courseId}/subjects/{subjectId}")]
        [RequirePermission("UPDATE_COURSE")]
        public async Task<IActionResult> AddSubjectToCourse(int courseId, int subjectId)
        {
            try
            {
                var course = await _context.Courses.FindAsync(courseId);
                if (course == null)
                    return NotFound(new { success = false, message = "Course not found" });

                var subject = await _context.Subjects.FindAsync(subjectId);
                if (subject == null)
                    return NotFound(new { success = false, message = "Subject not found" });

                var exists = await _context.CourseSubjects
                    .AnyAsync(cs => cs.CourseId == courseId && cs.SubjectId == subjectId);

                if (!exists)
                {
                    var courseSubject = new CourseSubject
                    {
                        CourseId = courseId,
                        SubjectId = subjectId
                    };
                    _context.CourseSubjects.Add(courseSubject);
                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = "Subject added to course successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{courseId}/subjects/{subjectId}")]
        [RequirePermission("UPDATE_COURSE")]
        public async Task<IActionResult> RemoveSubjectFromCourse(int courseId, int subjectId)
        {
            try
            {
                var mapping = await _context.CourseSubjects
                    .FirstOrDefaultAsync(cs => cs.CourseId == courseId && cs.SubjectId == subjectId);

                if (mapping == null)
                    return NotFound(new { success = false, message = "Subject mapping not found for this course" });

                _context.CourseSubjects.Remove(mapping);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Subject removed from course successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_COURSE")]
        public async Task<IActionResult> BulkImportCourses([FromBody] CourseBulkImportDto dto)
        {
            try
            {
                if (dto == null || !dto.UniversityId.HasValue || dto.UniversityId.Value <= 0)
                    return BadRequest(new { success = false, message = "University ID is required." });

                if (dto.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                int universityId = dto.UniversityId.Value;
                var existingNames = (await _context.Courses
                        .Where(c => c.UniversityId == universityId || c.DepartmentCourses.Any(dc => dc.Department.UniversityId == universityId))
                        .Select(c => c.Name)
                        .ToListAsync())
                    .Select(n => n.Trim().ToLower())
                    .ToHashSet();

                var departments = await _context.Departments
                    .Where(d => d.UniversityId == universityId)
                    .ToListAsync();
                var subjects = await _context.Subjects.ToListAsync();

                var batchNames = new HashSet<string>();
                var pendingLinks = new List<(Courses Course, int? DeptId, List<int> SubjectIds)>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var name = (item.CourseName ?? item.Name)?.Trim() ?? "";
                    var type = (item.CourseType ?? item.Type)?.Trim() ?? "UG";
                    if (string.IsNullOrWhiteSpace(name))
                    {
                        errors.Add($"Row {rowNo}: CourseName is required.");
                        continue;
                    }

                    var key = name.ToLower();
                    if (existingNames.Contains(key) || batchNames.Contains(key))
                    {
                        errors.Add($"Row {rowNo}: Course '{name}' already exists.");
                        continue;
                    }

                    int? deptId = null;
                    if (!string.IsNullOrWhiteSpace(item.DepartmentName))
                    {
                        var dept = departments.FirstOrDefault(d => d.Name.Equals(item.DepartmentName.Trim(), StringComparison.OrdinalIgnoreCase));
                        if (dept != null) deptId = dept.DepartmentId;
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

                    batchNames.Add(key);
                    var course = new Courses
                    {
                        Name = name,
                        Type = string.IsNullOrWhiteSpace(type) ? "UG" : type,
                        UniversityId = universityId,
                        IsActive = item.IsActive ?? true
                    };
                    _context.Courses.Add(course);
                    pendingLinks.Add((course, deptId, subIds));
                }

                if (pendingLinks.Count > 0)
                {
                    await _context.SaveChangesAsync();
                    foreach (var entry in pendingLinks)
                    {
                        if (entry.DeptId.HasValue)
                        {
                            _context.DepartmentCourses.Add(new DepartmentCourse
                            {
                                DepartmentId = entry.DeptId.Value,
                                CourseId = entry.Course.Id
                            });
                        }
                        foreach (var sid in entry.SubjectIds)
                        {
                            _context.CourseSubjects.Add(new CourseSubject
                            {
                                CourseId = entry.Course.Id,
                                SubjectId = sid
                            });
                        }
                    }
                    await _context.SaveChangesAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = pendingLinks.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {pendingLinks.Count} courses. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing courses." });
            }
        }
    }
}
