using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using API.Data;
using API.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Attributes;
using API.Services;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Route("api/assignment-types")]
    [Authorize]
    public class AssignmentTypesController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IDailyAllocationService _dailyAllocationService;

        public AssignmentTypesController(ApplicationDbContext context, IDailyAllocationService dailyAllocationService)
        {
            _context = context;
            _dailyAllocationService = dailyAllocationService;
        }

        private async Task<bool> HasPermissionAsync(string permission)
        {
            var userType = User.FindFirst("userType")?.Value;
            if (string.IsNullOrEmpty(userType)) return false;

            var role = await _context.Roles.FirstOrDefaultAsync(r => r.RoleName.ToLower() == userType.ToLower());
            if (role == null)
            {
                return userType.Equals("admin", StringComparison.OrdinalIgnoreCase);
            }

            return role.PermissionsList.Contains(permission);
        }

        /// <summary>
        /// GET /api/AssignmentTypes
        /// Lists all assignment types with DailyLimit and TimePerCopy
        /// </summary>
        [HttpGet]
        public async Task<IActionResult> GetAll([FromQuery] int? universityId = null)
        {
            try
            {
                var query = _context.AssignmentTypes.AsQueryable();
                if (universityId.HasValue && universityId.Value > 0)
                {
                    query = query.Where(t => t.UniversityId == null || t.UniversityId == universityId.Value);
                }

                var types = await query
                    .OrderBy(t => t.Id)
                    .Select(t => new
                    {
                        t.Id,
                        t.UniversityId,
                        t.Type,
                        t.DailyLimit,
                        t.TimePerCopy,
                        t.ReassignmentHours,
                        t.CreatedAt,
                        t.UpdatedAt
                    })
                    .ToListAsync();

                return Ok(types);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// POST /api/AssignmentTypes
        /// Creates a new assignment type
        /// </summary>
        [HttpPost]
        [RequirePermission("MANAGE_SETTINGS", "CREATE_ALLOCATION")]
        public async Task<IActionResult> Create([FromBody] AssignmentTypeDto dto)
        {
            try
            {
                if (dto == null || string.IsNullOrWhiteSpace(dto.Type))
                {
                    return BadRequest(new { success = false, message = "Type name is required" });
                }

                string trimmedType = dto.Type.Trim();

                // Check if type already exists for this university or globally (case-insensitive)
                var existing = await _context.AssignmentTypes
                    .FirstOrDefaultAsync(t => t.Type.ToLower() == trimmedType.ToLower() && t.UniversityId == dto.UniversityId);

                if (existing != null)
                {
                    return Ok(new
                    {
                        success = true,
                        message = "Assignment type already exists",
                        data = existing
                    });
                }

                var newType = new AssignmentType
                {
                    UniversityId = dto.UniversityId,
                    Type = trimmedType,
                    DailyLimit = dto.DailyLimit.HasValue && dto.DailyLimit.Value > 0 ? dto.DailyLimit.Value : 50,
                    TimePerCopy = dto.TimePerCopy > 0 ? dto.TimePerCopy : 15,
                    ReassignmentHours = dto.ReassignmentHours,
                    CompletionDate = dto.CompletionDate,
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };

                _context.AssignmentTypes.Add(newType);
                await _context.SaveChangesAsync();

                return Ok(new
                {
                    success = true,
                    message = "Assignment type created successfully",
                    data = newType
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// PUT /api/AssignmentTypes/{id}
        /// Updates an assignment type
        /// </summary>
        [HttpPut("{id}")]
        [RequirePermission("MANAGE_SETTINGS", "UPDATE_ALLOCATION")]
        public async Task<IActionResult> Update(int id, [FromBody] AssignmentTypeDto dto)
        {
            try
            {
                var type = await _context.AssignmentTypes.FindAsync(id);
                if (type == null)
                    return NotFound(new { success = false, message = "Assignment type not found" });

                if (dto.UniversityId.HasValue)
                {
                    type.UniversityId = dto.UniversityId.Value > 0 ? dto.UniversityId.Value : null;
                }

                if (!string.IsNullOrWhiteSpace(dto.Type))
                {
                    type.Type = dto.Type.Trim();
                }

                if (dto.DailyLimit.HasValue)
                {
                    type.DailyLimit = dto.DailyLimit.Value;
                }

                if (dto.TimePerCopy > 0)
                {
                    type.TimePerCopy = dto.TimePerCopy;
                }

                type.ReassignmentHours = dto.ReassignmentHours;

                if (dto.CompletionDate.HasValue)
                {
                    type.CompletionDate = dto.CompletionDate.Value;
                }

                type.UpdatedAt = DateTime.UtcNow;

                _context.AssignmentTypes.Update(type);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Assignment type updated successfully", data = type });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// DELETE /api/AssignmentTypes/{id}
        /// </summary>
        [HttpDelete("{id}")]
        [RequirePermission("MANAGE_SETTINGS", "DELETE_ALLOCATION")]
        public async Task<IActionResult> Delete(int id)
        {
            try
            {
                var type = await _context.AssignmentTypes.FindAsync(id);
                if (type == null)
                    return NotFound(new { success = false, message = "Assignment type not found" });

                _context.AssignmentTypes.Remove(type);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Assignment type deleted successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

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

            // Fallback to first active university
            var fallbackId = await _context.Universities
                .Where(u => u.IsActive)
                .OrderBy(u => u.UniversityId)
                .Select(u => u.UniversityId)
                .FirstOrDefaultAsync();

            return fallbackId > 0 ? fallbackId : null;
        }

        /// <summary>
        /// GET /api/AssignmentTypes/configuration
        /// GET /api/AssignmentTypes/settings
        /// GET /api/settings/assignment-configuration
        /// Gets current assignment configuration (Hardcoded to Daily Allocation or Equal Distribution)
        /// </summary>
        [HttpGet("configuration")]
        [HttpGet("settings")]
        [HttpGet("/api/settings/assignment-configuration")]
        [Authorize]
        public async Task<IActionResult> GetAssignmentConfiguration([FromQuery] int? universityId = null)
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

                int? targetUniId = await GetTargetUniversityIdAsync(universityId);

                string universityName = null;
                if (targetUniId.HasValue)
                {
                    universityName = await _context.Universities
                        .Where(u => u.UniversityId == targetUniId.Value)
                        .Select(u => u.UniversityName)
                        .FirstOrDefaultAsync();
                }

                AssignmentType config = null;
                if (targetUniId.HasValue)
                {
                    config = await _context.AssignmentTypes
                        .Where(t => t.UniversityId == targetUniId.Value)
                        .OrderByDescending(t => t.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                if (config == null)
                {
                    config = await _context.AssignmentTypes
                        .Where(t => t.UniversityId == null)
                        .OrderBy(t => t.Id)
                        .FirstOrDefaultAsync();
                }

                // Strictly enforce the 2 options: "Daily Allocation" or "Equal Distribution"
                string activeType = config?.Type;
                if (string.IsNullOrWhiteSpace(activeType) ||
                    (!activeType.Equals("Daily Allocation", StringComparison.OrdinalIgnoreCase) &&
                     !activeType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase)))
                {
                    activeType = "Daily Allocation";
                }
                else if (activeType.Equals("Daily Allocation", StringComparison.OrdinalIgnoreCase))
                {
                    activeType = "Daily Allocation";
                }
                else
                {
                    activeType = "Equal Distribution";
                }

                return Ok(new
                {
                    success = true,
                    data = new
                    {
                        id = config?.Id ?? 0,
                        universityId = targetUniId,
                        universityName = universityName ?? "All Universities",
                        type = activeType,
                        dailyLimit = activeType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase) ? 0 : (config?.DailyLimit > 0 ? config.DailyLimit : 50),
                        timePerCopy = config?.TimePerCopy > 0 ? config.TimePerCopy : 15,
                        reassignmentHours = activeType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase) ? (int?)null : (config?.ReassignmentHours > 0 ? config.ReassignmentHours : 24),
                        completionDate = activeType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase) ? config?.CompletionDate : null,
                        updatedAt = config?.UpdatedAt ?? DateTime.UtcNow
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// POST /api/AssignmentTypes/configuration
        /// POST /api/AssignmentTypes/settings
        /// POST /api/settings/assignment-configuration
        /// Saves or updates the assignment configuration (strictly Daily Allocation or Equal Distribution)
        /// </summary>
        [HttpPost("configuration")]
        [HttpPost("settings")]
        [HttpPost("/api/settings/assignment-configuration")]
        [Authorize]
        public async Task<IActionResult> SaveAssignmentConfiguration([FromBody] AssignmentConfigurationDto dto)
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

                if (dto == null)
                {
                    return BadRequest(new { success = false, message = "Invalid configuration data" });
                }

                // Strictly enforce 2 hardcoded options: "Daily Allocation" or "Equal Distribution"
                string normalizedType;
                if (!string.IsNullOrWhiteSpace(dto.Type) &&
                    dto.Type.Trim().Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase))
                {
                    normalizedType = "Equal Distribution";
                }
                else
                {
                    normalizedType = "Daily Allocation";
                }

                int? targetUniId = await GetTargetUniversityIdAsync(dto.UniversityId);

                AssignmentType config = null;
                if (targetUniId.HasValue)
                {
                    var existingConfigs = await _context.AssignmentTypes
                        .Where(t => t.UniversityId == targetUniId.Value)
                        .ToListAsync();

                    bool isEqualDist = normalizedType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase);
                    int targetDailyLimit = isEqualDist ? 0 : ((dto.DailyLimit.HasValue && dto.DailyLimit.Value > 0) ? dto.DailyLimit.Value : 50);
                    int? targetReassignHours = isEqualDist ? null : ((dto.ReassignmentHours.HasValue && dto.ReassignmentHours.Value > 0) ? dto.ReassignmentHours.Value : 24);
                    int targetTimePerCopy = dto.TimePerCopy > 0 ? dto.TimePerCopy : 15;
                    DateTime? targetCompletionDate = isEqualDist ? dto.CompletionDate : null;

                    if (existingConfigs.Any())
                    {
                        config = existingConfigs.OrderByDescending(t => t.UpdatedAt).First();
                        // Remove any duplicate rows for this university to keep strictly 1 row per university
                        var duplicates = existingConfigs.Where(t => t.Id != config.Id).ToList();
                        if (duplicates.Any())
                        {
                            _context.AssignmentTypes.RemoveRange(duplicates);
                        }

                        config.Type = normalizedType;
                        config.DailyLimit = targetDailyLimit;
                        config.TimePerCopy = targetTimePerCopy;
                        config.ReassignmentHours = targetReassignHours;
                        config.CompletionDate = targetCompletionDate;
                        config.UpdatedAt = DateTime.UtcNow;
                        _context.AssignmentTypes.Update(config);
                    }
                    else
                    {
                        config = new AssignmentType
                        {
                            UniversityId = targetUniId,
                            Type = normalizedType,
                            DailyLimit = targetDailyLimit,
                            TimePerCopy = targetTimePerCopy,
                            ReassignmentHours = targetReassignHours,
                            CompletionDate = targetCompletionDate,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        };
                        _context.AssignmentTypes.Add(config);
                    }

                    await _context.SaveChangesAsync();
                }
                else
                {
                    bool isEqualDist = normalizedType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase);
                    config = new AssignmentType
                    {
                        Type = normalizedType,
                        DailyLimit = isEqualDist ? 0 : ((dto.DailyLimit.HasValue && dto.DailyLimit.Value > 0) ? dto.DailyLimit.Value : 50),
                        TimePerCopy = dto.TimePerCopy > 0 ? dto.TimePerCopy : 15,
                        ReassignmentHours = isEqualDist ? null : ((dto.ReassignmentHours.HasValue && dto.ReassignmentHours.Value > 0) ? dto.ReassignmentHours.Value : 24),
                        CompletionDate = isEqualDist ? dto.CompletionDate : null,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };
                    _context.AssignmentTypes.Add(config);
                    await _context.SaveChangesAsync();
                }

                // Immediately trigger Auto-Allocation based on chosen configuration
                int allocatedCount = 0;
                int reassignedCount = 0;
                string allocMessage = "";

                if (normalizedType.Equals("Daily Allocation", StringComparison.OrdinalIgnoreCase) && targetUniId.HasValue)
                {
                    var allocRes = await _dailyAllocationService.PerformDailyAllocationForUniversityAsync(targetUniId.Value);
                    allocatedCount = allocRes.allocatedCount;
                    reassignedCount = allocRes.reassignedCount;
                    allocMessage = allocRes.message;
                }
                else if (normalizedType.Equals("Equal Distribution", StringComparison.OrdinalIgnoreCase) && targetUniId.HasValue)
                {
                    var eqRes = await _dailyAllocationService.PerformEqualDistributionForUniversityAsync(targetUniId.Value);
                    allocatedCount = eqRes.allocatedCount;
                    allocMessage = eqRes.message;
                }

                string universityName = null;
                if (targetUniId.HasValue)
                {
                    universityName = await _context.Universities
                        .Where(u => u.UniversityId == targetUniId.Value)
                        .Select(u => u.UniversityName)
                        .FirstOrDefaultAsync();
                }

                string finalMessage = $"Assignment configuration updated to '{normalizedType}' successfully.";
                if (allocatedCount > 0)
                {
                    finalMessage += $" Auto-allocated {allocatedCount} script(s) to examiners.";
                }
                else if (!string.IsNullOrEmpty(allocMessage))
                {
                    finalMessage += $" {allocMessage}";
                }

                return Ok(new
                {
                    success = true,
                    message = finalMessage,
                    allocatedCount,
                    reassignedCount,
                    data = new
                    {
                        id = config.Id,
                        universityId = targetUniId,
                        universityName = universityName ?? "All Universities",
                        type = config.Type,
                        dailyLimit = config.DailyLimit,
                        timePerCopy = config.TimePerCopy,
                        reassignmentHours = config.ReassignmentHours,
                        completionDate = config.CompletionDate,
                        updatedAt = config.UpdatedAt
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        /// <summary>
        /// GET /api/settings/project-auto-allocation?universityId=...
        /// Lists active projects for the university with their AutoAllocationEnabled status.
        /// </summary>
        [HttpGet("/api/settings/project-auto-allocation")]
        public async Task<IActionResult> GetProjectAutoAllocationSettings([FromQuery] int? universityId = null)
        {
            try
            {
                int? targetUniId = universityId;
                if (!targetUniId.HasValue)
                {
                    var uniClaim = User.FindFirst("universityId")?.Value;
                    if (int.TryParse(uniClaim, out int parsedUniId) && parsedUniId > 0)
                    {
                        targetUniId = parsedUniId;
                    }
                }

                var query = _context.Projects
                    .Where(p => p.IsActive)
                    .AsQueryable();

                if (targetUniId.HasValue && targetUniId.Value > 0)
                {
                    query = query.Where(p => p.UniversityId == targetUniId.Value);
                }

                var projects = await query
                    .OrderBy(p => p.ProjectName)
                    .Select(p => new
                    {
                        projectId = p.ProjectId,
                        projectName = p.ProjectName,
                        universityId = p.UniversityId,
                        autoAllocationEnabled = p.AutoAllocationEnabled
                    })
                    .ToListAsync();

                return Ok(new { success = true, data = projects });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "Failed to load project auto-allocation settings." });
            }
        }

        /// <summary>
        /// PUT /api/settings/project-auto-allocation/{projectId}
        /// Toggles AutoAllocationEnabled for a project.
        /// </summary>
        [HttpPut("/api/settings/project-auto-allocation/{projectId}")]
        public async Task<IActionResult> UpdateProjectAutoAllocation(int projectId, [FromBody] ProjectAutoAllocationDto dto)
        {
            try
            {
                var project = await _context.Projects.FindAsync(projectId);
                if (project == null)
                {
                    return NotFound(new { success = false, message = "Project not found." });
                }

                project.AutoAllocationEnabled = dto.AutoAllocationEnabled;
                await _context.SaveChangesAsync();

                if (project.AutoAllocationEnabled && project.UniversityId > 0)
                {
                    _dailyAllocationService.TriggerAutoAllocationBackground(project.UniversityId);
                }

                return Ok(new
                {
                    success = true,
                    message = $"Auto allocation {(project.AutoAllocationEnabled ? "enabled" : "disabled")} for '{project.ProjectName}'.",
                    data = new
                    {
                        projectId = project.ProjectId,
                        projectName = project.ProjectName,
                        autoAllocationEnabled = project.AutoAllocationEnabled
                    }
                });
            }
            catch (Exception)
            {
                return StatusCode(500, new { success = false, message = "Failed to update project auto-allocation setting." });
            }
        }
    }

    public class ProjectAutoAllocationDto
    {
        public bool AutoAllocationEnabled { get; set; }
    }

    public class AssignmentTypeDto
    {
        public int? UniversityId { get; set; }
        public string Type { get; set; }
        public int? DailyLimit { get; set; }
        public int TimePerCopy { get; set; } = 15;
        public int? ReassignmentHours { get; set; }
        public DateTime? CompletionDate { get; set; }
    }

    public class AssignmentConfigurationDto
    {
        public int? UniversityId { get; set; }
        public string Type { get; set; } // "Daily Allocation" or "Equal Distribution"
        public int? DailyLimit { get; set; }
        public int TimePerCopy { get; set; } = 15;
        public int? ReassignmentHours { get; set; }
        public DateTime? CompletionDate { get; set; }
    }
}
