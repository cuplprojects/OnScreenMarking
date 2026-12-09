using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Models.DTOs;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

using API.Services;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class RoleController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IPermissionService _permissionService;

        public RoleController(ApplicationDbContext context, IPermissionService permissionService)
        {
            _context = context;
            _permissionService = permissionService;
        }

        private async Task<bool> HasPermissionAsync(string permission)
        {
            var userType = User.FindFirst("userType")?.Value;
            return await _permissionService.HasPermissionAsync(userType, permission);
        }

        [HttpGet("my-permissions")]
        public async Task<ActionResult> GetMyPermissions()
        {
            var userType = User.FindFirst("userType")?.Value;
            if (string.IsNullOrEmpty(userType))
            {
                return Unauthorized(new { success = false, message = "Invalid token claims" });
            }

            var permissions = await _permissionService.GetRolePermissionsAsync(userType);
            return Ok(new { success = true, data = permissions });
        }

        [HttpGet]
        public async Task<ActionResult> GetAllRoles(
            [FromQuery] int page = 0,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? search = null,
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null)
        {
            if (!await HasPermissionAsync("READ_ROLE"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view roles." });
            }

            try
            {
                var query = _context.Roles.AsQueryable();

                if (isActive.HasValue)
                {
                    query = query.Where(r => r.IsActive == isActive.Value);
                }

                if (!string.IsNullOrEmpty(search))
                {
                    var s = search.ToLower();
                    query = query.Where(r => r.RoleName.ToLower().Contains(s) || (r.Description != null && r.Description.ToLower().Contains(s)));
                }

                var totalCount = await query.CountAsync();

                bool isDesc = sortOrder?.Equals("desc", StringComparison.OrdinalIgnoreCase) ?? false;

                if (!string.IsNullOrEmpty(sortField))
                {
                    if (sortField.Equals("roleName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(r => r.RoleName) : query.OrderBy(r => r.RoleName);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(r => r.IsActive) : query.OrderBy(r => r.IsActive);
                    else
                        query = query.OrderBy(r => r.HierarchyLevel);
                }
                else
                {
                    query = query.OrderBy(r => r.HierarchyLevel);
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

                var roles = await query.ToListAsync();

                var roleDtos = roles.Select(r => new RoleDto
                {
                    RoleId = r.RoleId,
                    RoleName = r.RoleName,
                    Description = r.Description,
                    HierarchyLevel = r.HierarchyLevel,
                    IsActive = r.IsActive,
                    PermissionsList = r.PermissionsList,
                    CreatedAt = r.CreatedAt,
                    UpdatedAt = r.UpdatedAt
                }).ToList();

                if (page == 0) // Meaning old behavior is expected or explicitly asking for all
                {
                    return Ok(new { success = true, data = roleDtos });
                }

                var totalPages = pageSize > 0 ? (int)Math.Ceiling((double)totalCount / pageSize) : 1;

                return Ok(new
                {
                    items = roleDtos,
                    totalCount = totalCount,
                    totalPages = totalPages
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{roleId}")]
        public async Task<ActionResult> GetRoleById(int roleId)
        {
            if (!await HasPermissionAsync("READ_ROLE"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view roles." });
            }

            try
            {
                var role = await _context.Roles.FindAsync(roleId);
                if (role == null)
                {
                    return NotFound(new { success = false, message = "Role not found" });
                }

                var roleDto = new RoleDto
                {
                    RoleId = role.RoleId,
                    RoleName = role.RoleName,
                    Description = role.Description,
                    HierarchyLevel = role.HierarchyLevel,
                    IsActive = role.IsActive,
                    PermissionsList = role.PermissionsList,
                    CreatedAt = role.CreatedAt,
                    UpdatedAt = role.UpdatedAt
                };

                return Ok(new { success = true, data = roleDto });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("create")]
        public async Task<ActionResult> CreateRole([FromBody] CreateRoleRequest request)
        {
            if (!await HasPermissionAsync("CREATE_ROLE"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to create roles." });
            }

            try
            {
                if (request == null || string.IsNullOrWhiteSpace(request.RoleName))
                {
                    return BadRequest(new { success = false, message = "Role Name is required" });
                }

                // Check if role name already exists
                var exists = await _context.Roles.AnyAsync(r => r.RoleName.ToLower() == request.RoleName.ToLower().Trim());
                if (exists)
                {
                    return BadRequest(new { success = false, message = $"Role '{request.RoleName}' already exists" });
                }

                var role = new Role
                {
                    RoleName = request.RoleName.Trim(),
                    Description = request.Description?.Trim(),
                    HierarchyLevel = request.HierarchyLevel,
                    IsActive = request.IsActive ?? true,
                    PermissionsList = request.Permissions ?? new List<string>(),
                    CreatedAt = DateTime.UtcNow,
                    UpdatedAt = DateTime.UtcNow
                };

                _context.Roles.Add(role);
                await _context.SaveChangesAsync();
                await _permissionService.InvalidateRolePermissionsAsync(role.RoleName);

                var roleDto = new RoleDto
                {
                    RoleId = role.RoleId,
                    RoleName = role.RoleName,
                    Description = role.Description,
                    HierarchyLevel = role.HierarchyLevel,
                    IsActive = role.IsActive,
                    PermissionsList = role.PermissionsList,
                    CreatedAt = role.CreatedAt,
                    UpdatedAt = role.UpdatedAt
                };

                return Ok(new { success = true, message = "Role created successfully", data = roleDto });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{roleId}")]
        public async Task<IActionResult> UpdateRole(int roleId, [FromBody] UpdateRoleRequest request)
        {
            var userType = User.FindFirst("userType")?.Value;
            bool isAdmin = string.Equals(userType, "admin", StringComparison.OrdinalIgnoreCase);
            bool isCoordinator = string.Equals(userType, "coordinator", StringComparison.OrdinalIgnoreCase);

            if (!await HasPermissionAsync("UPDATE_ROLE") && !(isCoordinator && await HasPermissionAsync("READ_ROLE")))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to update roles." });
            }

            try
            {
                if (request == null || string.IsNullOrWhiteSpace(request.RoleName))
                {
                    return BadRequest(new { success = false, message = "Role Name is required" });
                }

                var role = await _context.Roles.FindAsync(roleId);
                if (role == null)
                {
                    return NotFound(new { success = false, message = "Role not found" });
                }

                if (!isAdmin)
                {
                    if (!isCoordinator)
                    {
                        return StatusCode(403, new { success = false, message = "You do not have permission to update roles." });
                    }

                    var callerRole = await _context.Roles
                        .FirstOrDefaultAsync(r => r.RoleName.ToLower() == (userType ?? "").ToLower());
                    int callerLevel = callerRole?.HierarchyLevel ?? 2;

                    if (role.RoleName.Equals("Admin", StringComparison.OrdinalIgnoreCase) ||
                        role.RoleName.Equals("Coordinator", StringComparison.OrdinalIgnoreCase) ||
                        role.RoleName.Equals(userType, StringComparison.OrdinalIgnoreCase) ||
                        role.HierarchyLevel < callerLevel)
                    {
                        return StatusCode(403, new { success = false, message = "Coordinators can only update permissions of roles below them." });
                    }
                }

                if (isAdmin)
                {
                    // Check if new name conflicts with another role
                    var exists = await _context.Roles.AnyAsync(r => r.RoleId != roleId && r.RoleName.ToLower() == request.RoleName.ToLower().Trim());
                    if (exists)
                    {
                        return BadRequest(new { success = false, message = $"Another role named '{request.RoleName}' already exists" });
                    }

                    role.RoleName = request.RoleName.Trim();
                    role.Description = request.Description?.Trim();
                    role.HierarchyLevel = request.HierarchyLevel;
                    if (request.IsActive.HasValue)
                    {
                        role.IsActive = request.IsActive.Value;
                    }
                }
                else
                {
                    if (request.IsActive.HasValue)
                    {
                        role.IsActive = request.IsActive.Value;
                    }
                }

                role.PermissionsList = request.Permissions ?? new List<string>();
                role.UpdatedAt = DateTime.UtcNow;

                _context.Entry(role).State = EntityState.Modified;
                await _context.SaveChangesAsync();
                await _permissionService.InvalidateRolePermissionsAsync(role.RoleName);

                return Ok(new { success = true, message = "Role updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{roleId}")]
        public async Task<IActionResult> DeleteRole(int roleId)
        {
            if (!await HasPermissionAsync("DELETE_ROLE"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to delete roles." });
            }

            try
            {
                var role = await _context.Roles.FindAsync(roleId);
                if (role == null)
                {
                    return NotFound(new { success = false, message = "Role not found" });
                }

                var userType = User.FindFirst("userType")?.Value;
                bool isAdmin = string.Equals(userType, "admin", StringComparison.OrdinalIgnoreCase);
                if (!isAdmin && (role.RoleName.Equals("Admin", StringComparison.OrdinalIgnoreCase) ||
                                 role.RoleName.Equals("Coordinator", StringComparison.OrdinalIgnoreCase) ||
                                 role.RoleName.Equals(userType, StringComparison.OrdinalIgnoreCase)))
                {
                    return StatusCode(403, new { success = false, message = "You cannot delete this role." });
                }

                var roleName = role.RoleName;
                _context.Roles.Remove(role);
                await _context.SaveChangesAsync();
                await _permissionService.InvalidateRolePermissionsAsync(roleName);

                return Ok(new { success = true, message = "Role deleted successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        // GET: api/role/permissions/all
        [HttpGet("permissions/all")]
        public ActionResult GetAllPermissions()
        {
            try
            {
                var permissions = new List<string>
                {
                    // University Management
                    "CREATE_UNIVERSITY", "READ_UNIVERSITY", "UPDATE_UNIVERSITY", "DELETE_UNIVERSITY",

                    // College Management
                    "CREATE_COLLEGE", "READ_COLLEGE", "UPDATE_COLLEGE", "DELETE_COLLEGE",

                    // Department Management
                    "CREATE_DEPARTMENT", "READ_DEPARTMENT", "UPDATE_DEPARTMENT", "DELETE_DEPARTMENT",

                    // Course Management
                    "CREATE_COURSE", "READ_COURSE", "UPDATE_COURSE", "DELETE_COURSE",

                    // Subject Management
                    "CREATE_SUBJECT", "READ_SUBJECT", "UPDATE_SUBJECT", "DELETE_SUBJECT",

                    // Session Management
                    "CREATE_SESSION", "READ_SESSION", "UPDATE_SESSION", "DELETE_SESSION",

                    // Project Management
                    "CREATE_PROJECT", "READ_PROJECT", "UPDATE_PROJECT", "DELETE_PROJECT",

                    // Paper & Section Management
                    "CREATE_PAPER", "READ_PAPER", "UPDATE_PAPER", "DELETE_PAPER",
                    "IMPORT_PAPERS", "MANAGE_SECTIONS", "MANAGE_QUESTIONS",

                    // Script Management
                    "CREATE_SCRIPT", "READ_SCRIPT", "UPDATE_SCRIPT", "DELETE_SCRIPT",

                    // Allocation Management
                    "CREATE_ALLOCATION", "READ_ALLOCATION", "UPDATE_ALLOCATION", "DELETE_ALLOCATION",

                    // Marking Management
                    "CREATE_MARKING", "READ_MARKING", "UPDATE_MARKING", "DELETE_MARKING",

                    // Attendance Management
                    "CREATE_ATTENDANCE", "READ_ATTENDANCE", "UPDATE_ATTENDANCE", "DELETE_ATTENDANCE",

                    // User Management
                    "CREATE_USER", "READ_USER", "UPDATE_USER", "DELETE_USER", "INVITE_USER",

                    // Role & Permission Management
                    "CREATE_ROLE", "READ_ROLE", "UPDATE_ROLE", "DELETE_ROLE",

                    // Report Management
                    "VIEW_REPORTS", "EXPORT_REPORTS",

                    // System Administration
                    "VIEW_LOGS", "MANAGE_SETTINGS", "VIEW_ANALYTICS"
                };

                return Ok(new { success = true, data = permissions });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }
}
