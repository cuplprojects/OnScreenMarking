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
    public class SubjectController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public SubjectController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        [RequirePermission("READ_SUBJECT")]
        public async Task<IActionResult> GetSubjects(
            [FromQuery] int? departmentId = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string search = "",
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null)
        {
            try
            {
                var query = _context.Subjects.AsQueryable();

                if (isActive.HasValue)
                {
                    query = query.Where(s => s.Status == isActive.Value);
                }

                if (departmentId.HasValue)
                {
                    query = query.Where(s =>
                        s.DepartmentSubjects.Any(ds =>
                            ds.DepartmentId == departmentId.Value));
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var s = search.ToLower();
                    query = query.Where(sub => sub.SubName.ToLower().Contains(s) || sub.SubCode.ToLower().Contains(s));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("subName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.SubName) : query.OrderBy(s => s.SubName);
                    else if (sortField.Equals("subCode", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.SubCode) : query.OrderBy(s => s.SubCode);
                    else if (sortField.Equals("status", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.Status) : query.OrderBy(s => s.Status);
                    else
                        query = query.OrderBy(s => s.SubName);
                }
                else
                {
                    query = query.OrderBy(s => s.SubName);
                }

                var projection = query.Select(s => new
                {
                    subjectId = s.SubjectId,
                    subName = s.SubName,
                    subCode = s.SubCode,
                    universityId = s.UniversityId,
                    status = s.Status,
                    departmentSubjects = s.DepartmentSubjects.Select(ds => new
                    {
                        department = ds.Department != null ? new { name = ds.Department.Name } : null
                    }).ToList(),
                    courseSubjects = s.CourseSubjects.Select(cs => new
                    {
                        courseId = cs.CourseId,
                        course = cs.Course != null ? new { id = cs.Course.Id, name = cs.Course.Name } : null
                    }).ToList()
                });

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                var subjects = await projection
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = subjects,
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

        [HttpGet("Project")]
        public async Task<ActionResult<IEnumerable<Subject>>> GetSubjectByProject(
     [FromQuery] int projectId)
        {
            try
            {
                // Get UniversityId from Project
                var universityId = await _context.Projects
                    .Where(p => p.ProjectId == projectId)
                    .Select(p => p.UniversityId)
                    .FirstOrDefaultAsync();

                if (universityId == 0)
                {
                    return NotFound(new
                    {
                        success = false,
                        message = "University not found for this project."
                    });
                }

                // Get department ids of university
                var departmentIds = await _context.Departments
                    .Where(d => d.UniversityId == universityId)
                    .Select(d => d.DepartmentId)
                    .ToListAsync();

                // Get subjects mapped to those departments
                var subjects = await _context.Subjects
                    .Where(s =>
                        s.Status &&
                        s.DepartmentSubjects.Any(ds =>
                            departmentIds.Contains(ds.DepartmentId)))
                    .Select(s => new
                    {
                        subjectId = s.SubjectId,
                        subName = s.SubName,
                        subCode = s.SubCode,
                        status = s.Status,
                        departmentSubjects = s.DepartmentSubjects.Select(ds => new
                        {
                            department = ds.Department != null ? new { name = ds.Department.Name } : null
                        }).ToList(),
                        courseSubjects = s.CourseSubjects.Select(cs => new
                        {
                            course = cs.Course != null ? new { name = cs.Course.Name } : null
                        }).ToList()
                    })
                    .OrderBy(s => s.subName)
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
        [HttpGet("University")]
        public async Task<IActionResult> GetSubjectByUniversity(
            [FromQuery] int universityId,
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
                if (universityId == 0)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Invalid university id."
                    });
                }

                // Get department ids of university
                var departmentIds = await _context.Departments
                    .Where(d => d.UniversityId == universityId)
                    .Select(d => d.DepartmentId)
                    .ToListAsync();

                // Get subjects mapped to those departments or directly to university
                var query = _context.Subjects
                    .Where(s =>
                        s.UniversityId == universityId ||
                        s.DepartmentSubjects.Any(ds =>
                            departmentIds.Contains(ds.DepartmentId)))
                    .AsQueryable();

                if (isActive.HasValue)
                {
                    query = query.Where(s => s.Status == isActive.Value);
                }

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var s = search.ToLower();
                    query = query.Where(sub => sub.SubName.ToLower().Contains(s) || sub.SubCode.ToLower().Contains(s));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("subName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.SubName) : query.OrderBy(s => s.SubName);
                    else if (sortField.Equals("subCode", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.SubCode) : query.OrderBy(s => s.SubCode);
                    else if (sortField.Equals("status", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(s => s.Status) : query.OrderBy(s => s.Status);
                    else
                        query = query.OrderBy(s => s.SubName);
                }
                else
                {
                    query = query.OrderBy(s => s.SubName);
                }

                var projection = query.Select(s => new
                {
                    subjectId = s.SubjectId,
                    subName = s.SubName,
                    subCode = s.SubCode,
                    universityId = s.UniversityId,
                    status = s.Status,
                    departmentSubjects = s.DepartmentSubjects.Select(ds => new
                    {
                        department = ds.Department != null ? new { name = ds.Department.Name } : null
                    }).ToList(),
                    courseSubjects = s.CourseSubjects.Select(cs => new
                    {
                        courseId = cs.CourseId,
                        course = cs.Course != null ? new { id = cs.Course.Id, name = cs.Course.Name } : null
                    }).ToList()
                });

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 50 : pageSize, 1, 200);

                var subjects = await projection
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToListAsync();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = subjects,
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
        public async Task<ActionResult<Subject>> GetSubject(int id)
        {
            try
            {
                var subject = await _context.Subjects
                    .Include(s => s.DepartmentSubjects)
                        .ThenInclude(ds => ds.Department)
                    .Include(s => s.SubjectPapers)
                        .ThenInclude(sp => sp.Paper)
                    .Include(s => s.CourseSubjects)
                        .ThenInclude(cs => cs.Course)
                    .FirstOrDefaultAsync(s => s.SubjectId == id);

                if (subject == null)
                {
                    return NotFound(new
                    {
                        success = false,
                        message = "Subject not found"
                    });
                }

                // Load examiners mapped via Users.SubjectId1, SubjectId2, SubjectId3
                var examinerUsers = await _context.Users
                    .AsNoTracking()
                    .Where(u => u.UserType == "examiner" && (u.SubjectId1 == id || u.SubjectId2 == id || u.SubjectId3 == id))
                    .ToListAsync();

                subject.ExaminerExpertises = examinerUsers.Select(u => new ExaminerExpertise
                {
                    Id = u.Id,
                    ExaminerId = u.Id,
                    SubjectId = id,
                    IsActive = u.IsActive,
                    Examiner = new User
                    {
                        Id = u.Id,
                        Name = u.Name,
                        Email = u.Email,
                        Phone = u.Phone,
                        UserType = u.UserType,
                        IsActive = u.IsActive,
                        SubjectId1 = u.SubjectId1,
                        SubjectId2 = u.SubjectId2,
                        SubjectId3 = u.SubjectId3
                    }
                }).ToList();

                return Ok(subject);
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
        [HttpPost]
        [RequirePermission("CREATE_SUBJECT")]
        public async Task<IActionResult> CreateSubject(
            [FromBody] SubjectDto subjectDto)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(subjectDto.SubjectName))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Subject name is required"
                    });
                }

                if (string.IsNullOrWhiteSpace(subjectDto.SubjectCode))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Subject code is required"
                    });
                }

                var trimmedName = subjectDto.SubjectName.Trim();
                var trimmedCode = subjectDto.SubjectCode.Trim();
                int resolvedUniversityId = subjectDto.UniversityId ?? 0;

                if (subjectDto.DepartmentId.HasValue && subjectDto.DepartmentId.Value > 0 && resolvedUniversityId == 0)
                {
                    var dept = await _context.Departments.FindAsync(subjectDto.DepartmentId.Value);
                    if (dept != null)
                    {
                        resolvedUniversityId = dept.UniversityId;
                    }
                }

                var duplicateName = await _context.Subjects.AnyAsync(s =>
                    s.SubName.ToLower() == trimmedName.ToLower());
                if (duplicateName)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = $"Subject name '{trimmedName}' already exists"
                    });
                }

                var duplicateCode = await _context.Subjects.AnyAsync(s =>
                    s.SubCode.ToLower() == trimmedCode.ToLower());
                if (duplicateCode)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = $"Subject code '{trimmedCode}' already exists"
                    });
                }

                var subject = new Subject
                {
                    SubName = trimmedName,
                    SubCode = trimmedCode,
                    UniversityId = resolvedUniversityId,
                    Status = true,
                    created_at = DateTime.UtcNow,
                    updated_at = DateTime.UtcNow
                };

                _context.Subjects.Add(subject);
                await _context.SaveChangesAsync();

                // Check mapping if department ID is provided
                if (subjectDto.DepartmentId.HasValue && subjectDto.DepartmentId.Value > 0)
                {
                    var mappingExists = await _context.DepartmentSubjects
                        .AnyAsync(ds =>
                            ds.DepartmentId == subjectDto.DepartmentId.Value &&
                            ds.SubjectId == subject.SubjectId);

                    if (!mappingExists)
                    {
                        var departmentSubject = new DepartmentSubject
                        {
                            DepartmentId = subjectDto.DepartmentId.Value,
                            SubjectId = subject.SubjectId
                        };

                        _context.DepartmentSubjects.Add(departmentSubject);
                        await _context.SaveChangesAsync();
                    }
                }

                return CreatedAtAction(
                    nameof(GetSubject),
                    new { id = subject.SubjectId },
                    new
                    {
                        success = true,
                        message = "Subject created successfully",
                        subjectId = subject.SubjectId,
                        subName = subject.SubName,
                        subCode = subject.SubCode,
                        universityId = subject.UniversityId,
                        status = subject.Status,
                        data = new
                        {
                            subjectId = subject.SubjectId,
                            subName = subject.SubName,
                            subCode = subject.SubCode,
                            universityId = subject.UniversityId,
                            status = subject.Status
                        }
                    });
            }
            catch (DbUpdateException)
            {
                return BadRequest(new
                {
                    success = false,
                    message = "Subject name or subject code already exists."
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

        [HttpPut("{id}")]
        [RequirePermission("UPDATE_SUBJECT")]
        public async Task<IActionResult> UpdateSubject(int id, [FromBody] SubjectDto subjectDto)
        {
            try
            {
                var subject = await _context.Subjects.FindAsync(id);
                if (subject == null)
                    return NotFound(new { success = false, message = "Subject not found" });

                if (string.IsNullOrWhiteSpace(subjectDto.SubjectName))
                {
                    return BadRequest(new { success = false, message = "Subject name is required" });
                }

                if (string.IsNullOrWhiteSpace(subjectDto.SubjectCode))
                {
                    return BadRequest(new { success = false, message = "Subject code is required" });
                }

                var trimmedName = subjectDto.SubjectName.Trim();
                var trimmedCode = subjectDto.SubjectCode.Trim();

                if (await _context.Subjects.AnyAsync(s => s.SubjectId != id && s.SubName.ToLower() == trimmedName.ToLower()))
                    return BadRequest(new { success = false, message = $"Subject name '{trimmedName}' already exists" });

                if (await _context.Subjects.AnyAsync(s => s.SubjectId != id && s.SubCode.ToLower() == trimmedCode.ToLower()))
                    return BadRequest(new { success = false, message = $"Subject code '{trimmedCode}' already exists" });

                subject.SubName = trimmedName;
                subject.SubCode = trimmedCode;
                subject.Status = subjectDto.IsActive;
                subject.updated_at = DateTime.UtcNow;

                _context.Subjects.Update(subject);
                await _context.SaveChangesAsync();

                return Ok(new
                {
                    success = true,
                    message = "Subject updated successfully",
                    subjectId = subject.SubjectId,
                    subName = subject.SubName,
                    subCode = subject.SubCode,
                    data = new
                    {
                        subjectId = subject.SubjectId,
                        subName = subject.SubName,
                        subCode = subject.SubCode,
                        universityId = subject.UniversityId,
                        status = subject.Status
                    }
                });
            }
            catch (DbUpdateException)
            {
                return BadRequest(new { success = false, message = "Subject name or subject code already exists." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("CREATE_SUBJECT")]
        public async Task<IActionResult> BulkImportSubjects([FromBody] SubjectBulkImportDto dto)
        {
            try
            {
                if (dto == null || dto.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                int universityId = dto.UniversityId ?? 0;

                // Subject name and subject code must be unique across the entire database
                var existing = await _context.Subjects
                    .Select(s => new { s.SubName, s.SubCode })
                    .ToListAsync();
                var existingNames = existing.Select(s => s.SubName.Trim().ToLower()).ToHashSet();
                var existingCodes = existing.Select(s => s.SubCode.Trim().ToLower()).ToHashSet();

                var departments = universityId > 0
                    ? await _context.Departments.Where(d => d.UniversityId == universityId).ToListAsync()
                    : new List<Department>();

                var batchNames = new HashSet<string>();
                var batchCodes = new HashSet<string>();
                var pending = new List<(Subject Subject, int? DeptId)>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var name = (item.SubjectName ?? item.SubName)?.Trim() ?? "";
                    var code = (item.SubjectCode ?? item.SubCode)?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(code))
                    {
                        errors.Add($"Row {rowNo}: SubjectName and SubjectCode are required.");
                        continue;
                    }

                    var nameKey = name.ToLower();
                    var codeKey = code.ToLower();
                    if (existingNames.Contains(nameKey) || batchNames.Contains(nameKey))
                    {
                        errors.Add($"Row {rowNo}: Subject name '{name}' already exists.");
                        continue;
                    }
                    if (existingCodes.Contains(codeKey) || batchCodes.Contains(codeKey))
                    {
                        errors.Add($"Row {rowNo}: Subject code '{code}' already exists.");
                        continue;
                    }

                    int? deptId = departments.FirstOrDefault()?.DepartmentId;
                    if (!string.IsNullOrWhiteSpace(item.DepartmentName))
                    {
                        var matched = departments.FirstOrDefault(d => d.Name.Equals(item.DepartmentName.Trim(), StringComparison.OrdinalIgnoreCase));
                        if (matched != null) deptId = matched.DepartmentId;
                    }

                    batchNames.Add(nameKey);
                    batchCodes.Add(codeKey);
                    var subject = new Subject
                    {
                        SubName = name,
                        SubCode = code,
                        UniversityId = universityId,
                        Status = item.IsActive ?? true,
                        created_at = DateTime.UtcNow,
                        updated_at = DateTime.UtcNow
                    };
                    _context.Subjects.Add(subject);
                    pending.Add((subject, deptId));
                }

                if (pending.Count > 0)
                {
                    await _context.SaveChangesAsync();
                    foreach (var entry in pending)
                    {
                        if (entry.DeptId.HasValue && entry.DeptId.Value > 0)
                        {
                            _context.DepartmentSubjects.Add(new DepartmentSubject
                            {
                                DepartmentId = entry.DeptId.Value,
                                SubjectId = entry.Subject.SubjectId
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
                    message = $"Imported {pending.Count} subjects. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing subjects." });
            }
        }

        [HttpGet("{id}/papers")]
        public async Task<ActionResult<IEnumerable<Paper>>> GetSubjectPapers(int id)
        {
            try
            {
                var papers = await _context.Papers
                    .Where(p => p.IsActive && p.SubjectPapers.Any(sp => sp.SubjectId == id))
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

        [HttpGet("{id}/examiners")]
        public async Task<ActionResult<IEnumerable<object>>> GetSubjectExaminers(int id)
        {
            try
            {
                var examiners = await _context.Users
                    .AsNoTracking()
                    .Where(u => u.UserType == "examiner" && u.IsActive && (u.SubjectId1 == id || u.SubjectId2 == id || u.SubjectId3 == id))
                    .Select(u => new
                    {
                        id = u.Id,
                        examinerId = u.Id,
                        subjectId = id,
                        isPrimary = u.SubjectId1 == id,
                        isSecondary = u.SubjectId2 == id,
                        isTertiary = u.SubjectId3 == id,
                        isActive = u.IsActive,
                        examiner = new
                        {
                            id = u.Id,
                            name = u.Name,
                            email = u.Email,
                            phone = u.Phone,
                            userType = u.UserType,
                            isActive = u.IsActive,
                            subjectId1 = u.SubjectId1,
                            subjectId2 = u.SubjectId2,
                            subjectId3 = u.SubjectId3
                        }
                    })
                    .ToListAsync();

                return Ok(examiners);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}/departments")]
        public async Task<ActionResult<IEnumerable<Department>>> GetSubjectDepartments(int id, [FromQuery] int? universityId = null)
        {
            try
            {
                var query = _context.DepartmentSubjects
                    .Where(ds => ds.SubjectId == id)
                    .Select(ds => ds.Department)
                    .Where(d => d.IsActive)
                    .AsQueryable();

                if (universityId.HasValue && universityId.Value > 0)
                {
                    query = query.Where(d => d.UniversityId == universityId.Value);
                }

                var departments = await query
                    .OrderBy(d => d.Name)
                    .ToListAsync();

                return Ok(departments);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("{subjectId}/departments/{departmentId}")]
        [RequirePermission("UPDATE_SUBJECT")]
        public async Task<IActionResult> AddDepartmentToSubject(int subjectId, int departmentId)
        {
            try
            {
                var subject = await _context.Subjects.FindAsync(subjectId);
                if (subject == null)
                    return NotFound(new { success = false, message = "Subject not found" });

                var department = await _context.Departments.FindAsync(departmentId);
                if (department == null)
                    return NotFound(new { success = false, message = "Department not found" });

                var mappingExists = await _context.DepartmentSubjects
                    .AnyAsync(ds => ds.DepartmentId == departmentId && ds.SubjectId == subjectId);

                if (!mappingExists)
                {
                    var departmentSubject = new DepartmentSubject
                    {
                        DepartmentId = departmentId,
                        SubjectId = subjectId
                    };

                    _context.DepartmentSubjects.Add(departmentSubject);
                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = "Department added to subject successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{subjectId}/departments/{departmentId}")]
        [RequirePermission("UPDATE_SUBJECT")]
        public async Task<IActionResult> RemoveDepartmentFromSubject(int subjectId, int departmentId)
        {
            try
            {
                var mapping = await _context.DepartmentSubjects
                    .FirstOrDefaultAsync(ds => ds.DepartmentId == departmentId && ds.SubjectId == subjectId);

                if (mapping == null)
                    return NotFound(new { success = false, message = "Mapping not found" });

                _context.DepartmentSubjects.Remove(mapping);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Department removed from subject successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("DELETE_SUBJECT")]
        public async Task<IActionResult> DeleteSubject(int id)
        {
            try
            {
                var subject = await _context.Subjects.FindAsync(id);
                if (subject == null)
                    return NotFound(new { success = false, message = "Subject not found" });

                subject.Status = false;
                subject.updated_at = DateTime.UtcNow;

                _context.Subjects.Update(subject);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Subject deactivated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }
}
