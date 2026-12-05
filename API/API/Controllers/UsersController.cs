using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;
using System.Text.Json;
using System.Text.Json.Serialization;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Services;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class UsersController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IConfiguration _configuration;
        private readonly IEmailService _emailService;
        private readonly IPasswordGenerationService _passwordGenerationService;
        private readonly IDistributedCache _cache;
        private readonly IPermissionService _permissionService;
        private readonly ILoggingService _loggingService;
        private readonly IPasswordHasherService _passwordHasher;

        private static readonly HashSet<string> AllowedRoles = new(StringComparer.OrdinalIgnoreCase)
        {
            "admin", "coordinator", "examiner"
        };

        private static readonly JsonSerializerOptions _jsonOptions = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true,
            ReferenceHandler = ReferenceHandler.IgnoreCycles
        };

        public UsersController(
            ApplicationDbContext context, 
            IConfiguration configuration,
            IEmailService emailService, 
            IPasswordGenerationService passwordGenerationService,
            IDistributedCache cache,
            IPermissionService permissionService,
            ILoggingService loggingService,
            IPasswordHasherService passwordHasher)
        {
            _context = context;
            _configuration = configuration;
            _emailService = emailService;
            _passwordGenerationService = passwordGenerationService;
            _cache = cache;
            _permissionService = permissionService;
            _loggingService = loggingService;
            _passwordHasher = passwordHasher;
        }

        private async Task<bool> HasPermissionAsync(string permission)
        {
            var userType = User.FindFirst("userType")?.Value;
            return await _permissionService.HasPermissionAsync(userType, permission);
        }

        private async Task<List<int>> GetUserSubjectIdsAsync(int userId, int? s1, int? s2, int? s3)
        {
            var subjectIds = new List<int>();
            if (s1.HasValue && s1.Value > 0 && !subjectIds.Contains(s1.Value)) subjectIds.Add(s1.Value);
            if (s2.HasValue && s2.Value > 0 && !subjectIds.Contains(s2.Value)) subjectIds.Add(s2.Value);
            if (s3.HasValue && s3.Value > 0 && !subjectIds.Contains(s3.Value)) subjectIds.Add(s3.Value);
            return await Task.FromResult(subjectIds);
        }

        [HttpGet("me")]
        public async Task<ActionResult<UserDto>> GetMe()
        {
            try
            {
                var userIdStr = User.FindFirst("id")?.Value;
                if (string.IsNullOrEmpty(userIdStr))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                int userId = int.Parse(userIdStr);
                var cacheKey = $"user_details_{userId}";

                // 1. Check Redis Cache first
                try
                {
                    var cachedJson = await _cache.GetStringAsync(cacheKey);
                    if (!string.IsNullOrEmpty(cachedJson))
                    {
                        var cachedUser = JsonSerializer.Deserialize<UserDto>(cachedJson, _jsonOptions);
                        if (cachedUser != null)
                        {
                            return Ok(cachedUser);
                        }
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Cache lookup error for user {userId}: {ex.Message}");
                }

                // 2. Query Database on cache miss
                var user = await _context.Users
                    .Include(u => u.University)
                    .FirstOrDefaultAsync(u => u.Id == userId);

                if (user == null)
                {
                    return NotFound(new { success = false, message = "User not found" });
                }

                var permissions = await _permissionService.GetRolePermissionsAsync(user.UserType);
                var subjectIds = await GetUserSubjectIdsAsync(user.Id, user.SubjectId1, user.SubjectId2, user.SubjectId3);

                var userDto = new UserDto
                {
                    Id = user.Id,
                    Name = user.Name,
                    Email = user.Email,
                    UserType = user.UserType,
                    UniversityId = user.UniversityId,
                    SubjectId1 = user.SubjectId1,
                    SubjectId2 = user.SubjectId2,
                    SubjectId3 = user.SubjectId3,
                    EmpId = user.EmpId,
                    Fname = user.Fname,
                    AadharNo = user.AadharNo,
                    PanNo = user.PanNo,
                    CollegeId = user.CollegeId,
                    Experience = user.Experience,
                    Phone = user.Phone,
                    Address = user.Address,
                    ProfileImage = user.ProfileImage,
                    IsActive = user.IsActive,
                    IsApproved = user.IsApproved,
                    University = user.University != null ? new University { UniversityId = user.University.UniversityId, UniversityName = user.University.UniversityName } : null,
                    UniversityName = user.University?.UniversityName,
                    SubjectIds = subjectIds,
                    Permissions = permissions
                };

                // 3. Cache into Redis
                try
                {
                    var cacheOptions = new DistributedCacheEntryOptions
                    {
                        AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(8)
                    };
                    await _cache.SetStringAsync(cacheKey, JsonSerializer.Serialize(userDto, _jsonOptions), cacheOptions);
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Failed to cache user {userId} in Redis: {ex.Message}");
                }

                return Ok(userDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet]
        public async Task<ActionResult<object>> GetUsers(
            [FromQuery] int? universityId = null,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 10,
            [FromQuery] string? search = null,
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = null,
            [FromQuery] bool? isActive = null,
            [FromQuery] string? userType = null,
            [FromQuery] string? activeTab = null)
        {
            if (!await HasPermissionAsync("READ_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view users." });
            }

            try
            {
                var query = _context.Users.AsQueryable();

                if (universityId.HasValue && universityId.Value > 0)
                {
                    query = query.Where(u => u.UniversityId == universityId.Value);
                }

                if (activeTab == "pending")
                {
                    query = query.Where(u => u.IsApproved == false && u.UserType.ToLower() != "admin");
                }
                else if (isActive.HasValue)
                {
                    query = query.Where(u => u.IsActive == isActive.Value);
                }

                if (!string.IsNullOrEmpty(userType))
                {
                    query = query.Where(u => u.UserType.ToLower() == userType.ToLower());
                }

                if (!string.IsNullOrEmpty(search))
                {
                    var s = search.ToLower();
                    query = query.Where(u => (u.Name != null && u.Name.ToLower().Contains(s)) || 
                                             (u.Email != null && u.Email.ToLower().Contains(s)));
                }

                var totalCount = await query.CountAsync();

                // Sorting
                if (!string.IsNullOrEmpty(sortField))
                {
                    bool isDesc = sortOrder?.ToLower() == "desc";
                    
                    if (sortField.Equals("name", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.Name) : query.OrderBy(u => u.Name);
                    else if (sortField.Equals("email", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.Email) : query.OrderBy(u => u.Email);
                    else if (sortField.Equals("userType", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.UserType) : query.OrderBy(u => u.UserType);
                    else if (sortField.Equals("universityName", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.University.UniversityName) : query.OrderBy(u => u.University.UniversityName);
                    else if (sortField.Equals("isActive", StringComparison.OrdinalIgnoreCase))
                        query = isDesc ? query.OrderByDescending(u => u.IsActive) : query.OrderBy(u => u.IsActive);
                    else
                        query = query.OrderBy(u => u.Name);
                }
                else
                {
                    query = query.OrderBy(u => u.Name);
                }

                // Pagination
                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 10 : pageSize, 1, 200);
                query = query.Skip((page - 1) * pageSize).Take(pageSize);

                var users = await query.Include(u => u.University).ToListAsync();

                var loggedInUserType = User.FindFirst("userType")?.Value?.ToLower();
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                int.TryParse(loggedInUserIdStr, out int loggedInUserId);
                var caller = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == loggedInUserId);
                bool isAdmin = loggedInUserType == "admin";
                bool isCoordinator = loggedInUserType == "coordinator";

                var userDtos = users.Select(u =>
                {
                    bool canViewPii = isAdmin || (isCoordinator && caller?.UniversityId.HasValue == true && caller.UniversityId == u.UniversityId) || loggedInUserId == u.Id;

                    return new UserDto
                    {
                        Id = u.Id,
                        Name = u.Name,
                        Email = u.Email,
                        UserType = u.UserType,
                        UniversityId = u.UniversityId,
                        SubjectId1 = u.SubjectId1,
                        SubjectId2 = u.SubjectId2,
                        SubjectId3 = u.SubjectId3,
                        EmpId = u.EmpId,
                        Fname = u.Fname,
                        AadharNo = canViewPii ? u.AadharNo : (string.IsNullOrEmpty(u.AadharNo) ? "" : "***" + (u.AadharNo.Length > 4 ? u.AadharNo.Substring(u.AadharNo.Length - 4) : "")),
                        PanNo = canViewPii ? u.PanNo : (string.IsNullOrEmpty(u.PanNo) ? "" : "***" + (u.PanNo.Length > 4 ? u.PanNo.Substring(u.PanNo.Length - 4) : "")),
                        CollegeId = u.CollegeId,
                        Experience = u.Experience,
                        Phone = canViewPii ? u.Phone : (string.IsNullOrEmpty(u.Phone) ? "" : "***" + (u.Phone.Length > 4 ? u.Phone.Substring(u.Phone.Length - 4) : "")),
                        Address = canViewPii ? u.Address : "",
                        ProfileImage = u.ProfileImage,
                        IsActive = u.IsActive,
                        IsApproved = u.IsApproved,
                        University = u.University != null ? new University { UniversityId = u.University.UniversityId, UniversityName = u.University.UniversityName } : null
                    };
                }).ToList();

                var totalPages = (int)Math.Ceiling((double)totalCount / pageSize);

                return Ok(new
                {
                    items = userDtos,
                    totalCount = totalCount,
                    totalPages = totalPages
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("counts")]
        public async Task<IActionResult> GetUserCounts([FromQuery] int? universityId = null)
        {
            if (!await HasPermissionAsync("READ_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view user counts." });
            }

            try
            {
                var query = _context.Users.AsQueryable();

                if (universityId.HasValue && universityId.Value > 0)
                {
                    query = query.Where(u => u.UniversityId == universityId.Value);
                }

                var totalUsers = await query.CountAsync();
                var pendingUsers = await query.CountAsync(u => u.IsApproved == false && u.UserType.ToLower() != "admin");

                return Ok(new
                {
                    totalUsers = totalUsers,
                    pendingUsers = pendingUsers
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("pending-approvals")]
        public async Task<IActionResult> GetPendingApprovals([FromQuery] int? universityId = null)
        {
            if (!await HasPermissionAsync("READ_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view pending approvals." });
            }

            try
            {
                var query = _context.Users
                    .AsNoTracking()
                    .Include(u => u.University)
                    .Where(u => u.IsApproved == false && u.UserType.ToLower() != "admin");

                int? effectiveUniId = universityId;
                if (!effectiveUniId.HasValue || effectiveUniId.Value <= 0)
                {
                    var userType = User.FindFirst("userType")?.Value?.ToLower();
                    var userIdStr = User.FindFirst("id")?.Value;
                    if (userType == "coordinator" && !string.IsNullOrEmpty(userIdStr) && int.TryParse(userIdStr, out int currentUserId))
                    {
                        var currentUser = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == currentUserId);
                        if (currentUser?.UniversityId.HasValue == true)
                        {
                            effectiveUniId = currentUser.UniversityId.Value;
                        }
                    }
                }

                if (effectiveUniId.HasValue && effectiveUniId.Value > 0)
                {
                    query = query.Where(u => u.UniversityId == effectiveUniId.Value);
                }

                var pendingUsers = await query
                    .OrderByDescending(u => u.CreatedAt)
                    .Select(u => new
                    {
                        u.Id,
                        u.Name,
                        u.Email,
                        u.UserType,
                        u.ProfileImage,
                        u.UniversityId,
                        UniversityName = u.University != null ? u.University.UniversityName : null,
                        u.CreatedAt,
                        u.Phone
                    })
                    .ToListAsync();

                return Ok(new
                {
                    success = true,
                    count = pendingUsers.Count,
                    items = pendingUsers
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }


        [HttpGet("examiners/workload")]
        public async Task<IActionResult> GetExaminersWorkload([FromQuery] int universityId)
        {
            if (!await HasPermissionAsync("READ_USER") && !await HasPermissionAsync("VIEW_REPORTS") && !await HasPermissionAsync("MANAGE_ALLOCATIONS"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view examiner workload." });
            }

            try
            {
                int effectiveUniId = universityId;
                var userType = User.FindFirst("userType")?.Value?.ToLower();
                var userIdStr = User.FindFirst("id")?.Value;
                if (userType == "coordinator" && !string.IsNullOrEmpty(userIdStr) && int.TryParse(userIdStr, out int currentUserId))
                {
                    var currentUser = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == currentUserId);
                    if (currentUser?.UniversityId.HasValue == true)
                    {
                        effectiveUniId = currentUser.UniversityId.Value;
                    }
                }

                var examiners = await _context.Users
                    .AsNoTracking()
                    .Where(u => u.UniversityId == effectiveUniId && u.UserType.ToLower() == "examiner")
                    .Take(200)
                    .Select(u => new
                    {
                        id = u.Id,
                        name = u.Name,
                        email = u.Email,
                        phone = u.Phone,
                        allocatedCount = _context.Allocations.Count(a => a.ExaminerId == u.Id && a.AssignmentStatus)
                    })
                    .ToListAsync();

                return Ok(examiners);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An error occurred while loading examiner workload." });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<UserDto>> GetUserById(int id)
        {
            var callerIdStr = User.FindFirst("id")?.Value;
            bool isSelf = int.TryParse(callerIdStr, out int callerId) && callerId == id;

            if (!isSelf && !await HasPermissionAsync("READ_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view user details." });
            }

            try
            {
                var cacheKey = $"user_details_{id}";

                // 1. Check Redis Cache
                try
                {
                    var cachedJson = await _cache.GetStringAsync(cacheKey);
                    if (!string.IsNullOrEmpty(cachedJson))
                    {
                        var cachedUser = JsonSerializer.Deserialize<UserDto>(cachedJson, _jsonOptions);
                        if (cachedUser != null)
                        {
                            return Ok(cachedUser);
                        }
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Cache lookup error for user {id}: {ex.Message}");
                }

                var user = await _context.Users
                    .Include(u => u.University)
                    .FirstOrDefaultAsync(u => u.Id == id);

                if (user == null)
                {
                    return NotFound(new { success = false, message = "User not found" });
                }

                var permissions = await _permissionService.GetRolePermissionsAsync(user.UserType);
                var subjectIds = await GetUserSubjectIdsAsync(user.Id, user.SubjectId1, user.SubjectId2, user.SubjectId3);

                var userDto = new UserDto
                {
                    Id = user.Id,
                    Name = user.Name,
                    Email = user.Email,
                    UserType = user.UserType,
                    UniversityId = user.UniversityId,
                    SubjectId1 = user.SubjectId1,
                    SubjectId2 = user.SubjectId2,
                    SubjectId3 = user.SubjectId3,
                    EmpId = user.EmpId,
                    Fname = user.Fname,
                    AadharNo = user.AadharNo,
                    PanNo = user.PanNo,
                    CollegeId = user.CollegeId,
                    Experience = user.Experience,
                    Phone = user.Phone,
                    Address = user.Address,
                    ProfileImage = user.ProfileImage,
                    IsActive = user.IsActive,
                    IsApproved = user.IsApproved,
                    University = user.University != null ? new University { UniversityId = user.University.UniversityId, UniversityName = user.University.UniversityName } : null,
                    UniversityName = user.University?.UniversityName,
                    SubjectIds = subjectIds,
                    Permissions = permissions
                };

                // Cache in Redis
                try
                {
                    var cacheOptions = new DistributedCacheEntryOptions
                    {
                        AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(8)
                    };
                    await _cache.SetStringAsync(cacheKey, JsonSerializer.Serialize(userDto, _jsonOptions), cacheOptions);
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Failed to cache user {id}: {ex.Message}");
                }

                // Mask PII if caller is not an admin, the coordinator of the same university, or the user themselves
                var callerType = User.FindFirst("userType")?.Value?.ToLower();

                bool canViewFullPii = callerType == "admin" || isSelf;
                if (!canViewFullPii && callerType == "coordinator")
                {
                    var callerUser = await _context.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == callerId);
                    canViewFullPii = callerUser?.UniversityId.HasValue == true && callerUser.UniversityId == userDto.UniversityId;
                }

                if (!canViewFullPii)
                {
                    userDto.AadharNo = string.IsNullOrEmpty(userDto.AadharNo) ? "" : "***" + (userDto.AadharNo.Length > 4 ? userDto.AadharNo.Substring(userDto.AadharNo.Length - 4) : "");
                    userDto.PanNo = string.IsNullOrEmpty(userDto.PanNo) ? "" : "***" + (userDto.PanNo.Length > 4 ? userDto.PanNo.Substring(userDto.PanNo.Length - 4) : "");
                    userDto.Phone = string.IsNullOrEmpty(userDto.Phone) ? "" : "***" + (userDto.Phone.Length > 4 ? userDto.Phone.Substring(userDto.Phone.Length - 4) : "");
                    userDto.Address = "";
                }

                return Ok(userDto);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("examiners")]
        public async Task<ActionResult<IEnumerable<UserDto>>> GetExaminers([FromQuery] int? universityId = null, [FromQuery] int? subjectId = null)
        {
            if (!await HasPermissionAsync("READ_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to view examiners." });
            }

            try
            {
                var query = _context.Users
                    .Where(u => u.UserType == "examiner" && u.IsActive)
                    .AsQueryable();

                if (universityId.HasValue)
                {
                    query = query.Where(u => u.UniversityId == universityId.Value);
                }

                if (subjectId.HasValue)
                {
                    // Filter examiners matching primary, secondary, or tertiary subject
                    query = query.Where(u => u.SubjectId1 == subjectId.Value || u.SubjectId2 == subjectId.Value || u.SubjectId3 == subjectId.Value);
                }

                var examiners = await query
                    .Include(u => u.University)
                    .OrderBy(u => u.Name)
                    .ToListAsync();

                var userDtos = examiners.Select(u => new UserDto
                {
                    Id = u.Id,
                    Name = u.Name,
                    Email = u.Email,
                    UserType = u.UserType,
                    UniversityId = u.UniversityId,
                    SubjectId1 = u.SubjectId1,
                    SubjectId2 = u.SubjectId2,
                    SubjectId3 = u.SubjectId3,
                    EmpId = u.EmpId,
                    Fname = u.Fname,
                    AadharNo = "", // Strip PII
                    PanNo = "",    // Strip PII
                    CollegeId = u.CollegeId,
                    Experience = u.Experience,
                    Phone = "",    // Strip PII
                    ProfileImage = u.ProfileImage,
                    IsActive = u.IsActive
                }).ToList();

                return Ok(userDtos);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}/approve")]
        public async Task<IActionResult> ApproveUser(int id)
        {
            if (!await HasPermissionAsync("UPDATE_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to approve users." });
            }

            try
            {
                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;

                if (string.IsNullOrEmpty(loggedInUserIdStr))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                int loggedInUserId = int.Parse(loggedInUserIdStr);
                var currentUser = await _context.Users.FindAsync(loggedInUserId);
                
                if (currentUser == null)
                {
                    return Unauthorized(new { success = false, message = "User not found" });
                }

                var targetUser = await _context.Users.FindAsync(id);
                if (targetUser == null)
                {
                    return NotFound(new { success = false, message = "Examiner not found" });
                }

                // If logged-in user is a coordinator, they can only approve examiners of their own university!
                if (loggedInUserType == "coordinator")
                {
                    if (targetUser.UniversityId != currentUser.UniversityId)
                    {
                        return StatusCode(403, new { success = false, message = "You can only approve examiners for your own university." });
                    }
                }
                else if (loggedInUserType != "admin")
                {
                    return StatusCode(403, new { success = false, message = "Only coordinators or admins can approve users." });
                }

                // Generate secure temporary password upon approval and email the examiner; never store in plaintext
                string generatedPassword = "";
                if (string.IsNullOrWhiteSpace(targetUser.PasswordHash))
                {
                    generatedPassword = _passwordGenerationService.GeneratePassword();
                    targetUser.PasswordHash = _passwordHasher.HashPassword(generatedPassword);
                }
                else
                {
                    // Generate a new temporary credential for the approved user
                    generatedPassword = _passwordGenerationService.GeneratePassword();
                    targetUser.PasswordHash = _passwordHasher.HashPassword(generatedPassword);
                }

                targetUser.AutoGeneratedPassword = ""; // Never store plaintext password in database
                targetUser.IsApproved = true;
                targetUser.IsActive = true;
                targetUser.UpdatedAt = DateTime.UtcNow;
                
                await _context.SaveChangesAsync();

                // Invalidate Redis Cache
                try
                {
                    await _cache.RemoveAsync($"user_details_{targetUser.Id}");
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Failed to invalidate cache for user {targetUser.Id}: {ex.Message}");
                }

                // Initiate email with autogenerated password upon approval
                if (!string.IsNullOrWhiteSpace(generatedPassword))
                {
                    try
                    {
                        await _emailService.SendAutoGeneratedPasswordAsync(targetUser.Email, targetUser.Name, generatedPassword);
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine($"Failed to send approval password email: {ex.Message}");
                    }
                }

                return Ok(new { success = true, message = "User approved successfully and credentials emailed." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("invite")]
        public async Task<IActionResult> InviteUser([FromBody] InviteRequest request)
        {
            if (!await HasPermissionAsync("CREATE_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to invite users." });
            }

            try
            {
                if (request == null || string.IsNullOrWhiteSpace(request.Email))
                {
                    return BadRequest(new { success = false, message = "Email is required" });
                }

                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;

                if (string.IsNullOrEmpty(loggedInUserIdStr))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                int loggedInUserId = int.Parse(loggedInUserIdStr);
                var currentUser = await _context.Users.FindAsync(loggedInUserId);
                
                if (currentUser == null)
                {
                    return Unauthorized(new { success = false, message = "User not found" });
                }

                string targetUserType;
                int targetUniversityId;

                // Verify permissions and university scoping
                if (loggedInUserType == "coordinator")
                {
                    if (!currentUser.UniversityId.HasValue)
                    {
                        return StatusCode(403, new { success = false, message = "Coordinator is not associated with any university." });
                    }

                    // Force target university to coordinator's university
                    targetUniversityId = currentUser.UniversityId.Value;

                    // Coordinators can ONLY invite examiners (cannot invite admin or coordinator!)
                    if (!string.IsNullOrWhiteSpace(request.UserType) && string.Compare(request.UserType.Trim(), "examiner", StringComparison.OrdinalIgnoreCase) != 0)
                    {
                        return StatusCode(403, new { success = false, message = "Coordinators can only invite examiners. Only administrators can invite coordinators or administrators." });
                    }

                    targetUserType = "examiner";
                }
                else if (loggedInUserType == "admin")
                {
                    targetUserType = string.IsNullOrWhiteSpace(request.UserType) ? "examiner" : request.UserType.Trim().ToLower();
                    if (!AllowedRoles.Contains(targetUserType))
                    {
                        return BadRequest(new { success = false, message = $"Invalid role '{request.UserType}'. Allowed roles: admin, coordinator, examiner." });
                    }

                    if (!await _context.Universities.AnyAsync(u => u.UniversityId == request.UniversityId))
                    {
                        return BadRequest(new { success = false, message = "Invalid university specified." });
                    }

                    targetUniversityId = request.UniversityId;
                }
                else
                {
                    return StatusCode(403, new { success = false, message = "Only coordinators or admins can invite users." });
                }

                // Check if user already exists in system
                if (await _context.Users.AnyAsync(u => u.Email == request.Email))
                {
                    return BadRequest(new { success = false, message = "A user with this email address is already registered." });
                }

                // Generate a unique token for the invitation
                var token = Guid.NewGuid().ToString("N");
                
                // Create invitation record
                var invitation = new Invitation
                {
                    Email = request.Email.Trim().ToLower(),
                    Token = token,
                    UniversityId = targetUniversityId,
                    DepartmentId = request.DepartmentId,
                    UserType = targetUserType,
                    ExpiresAt = DateTime.UtcNow.AddDays(7),
                    IsUsed = false
                };

                _context.Invitations.Add(invitation);
                await _context.SaveChangesAsync();

                // Build invitation link dynamically
                var clientBaseUrl = _configuration["FrontendUrl"]?.TrimEnd('/');
                if (string.IsNullOrWhiteSpace(clientBaseUrl))
                {
                    var origin = Request.Headers["Origin"].FirstOrDefault() ?? Request.Headers["Referer"].FirstOrDefault();
                    if (!string.IsNullOrWhiteSpace(origin) && Uri.TryCreate(origin, UriKind.Absolute, out var uri))
                    {
                        clientBaseUrl = $"{uri.Scheme}://{uri.Authority}";
                    }
                    else
                    {
                        clientBaseUrl = $"{Request.Scheme}://{Request.Host.Value}";
                    }
                }
                var invitationLink = $"{clientBaseUrl}/accept-invitation?token={token}";

                bool emailSent = true;
                string emailError = null;

                // Send the actual invitation email
                try
                {
                    await _emailService.SendInvitationEmailAsync(invitation.Email, invitationLink);
                }
                catch (Exception ex)
                {
                    emailSent = false;
                    emailError = ex.Message;
                    Console.WriteLine($"Failed to send invitation email: {ex.Message}");
                }

                return Ok(new
                {
                    success = true,
                    message = emailSent ? "Invitation generated and email sent successfully." : "Invitation generated, but email failed to send.",
                    emailSent = emailSent,
                    emailError = emailError,
                    invitation = new
                    {
                        invitation.Id,
                        invitation.Email,
                        invitation.Token,
                        invitation.UniversityId,
                        invitation.DepartmentId,
                        invitation.UserType,
                        invitation.ExpiresAt,
                        InvitationLink = invitationLink
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("profile")]
        public async Task<IActionResult> UpdateProfile([FromBody] UpdateProfileRequest request)
        {
            try
            {
                if (request == null)
                {
                    return BadRequest(new { success = false, message = "Invalid request payload" });
                }

                var userIdStr = User.FindFirst("id")?.Value;
                if (string.IsNullOrEmpty(userIdStr) || !int.TryParse(userIdStr, out int userId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var user = await _context.Users
                    .Include(u => u.University)
                    .FirstOrDefaultAsync(u => u.Id == userId);

                if (user == null)
                {
                    return NotFound(new { success = false, message = "User not found" });
                }

                if (!string.IsNullOrWhiteSpace(request.Name)) user.Name = request.Name.Trim();
                if (request.Phone != null) user.Phone = request.Phone.Trim();
                if (request.Address != null) user.Address = request.Address.Trim();
                if (request.ProfileImage != null) user.ProfileImage = request.ProfileImage;
                if (request.Fname != null) user.Fname = request.Fname.Trim();
                if (request.Experience != null) user.Experience = request.Experience.Trim();
                if (request.AadharNo != null) user.AadharNo = request.AadharNo.Trim();
                if (request.PanNo != null) user.PanNo = request.PanNo.Trim();
                if (request.CollegeId.HasValue && request.CollegeId.Value > 0) user.CollegeId = request.CollegeId.Value;

                // Sync Subjects
                if (request.SubjectIds != null)
                {
                    user.SubjectId1 = request.SubjectIds.Count > 0 ? request.SubjectIds[0] : null;
                    user.SubjectId2 = request.SubjectIds.Count > 1 ? request.SubjectIds[1] : null;
                    user.SubjectId3 = request.SubjectIds.Count > 2 ? request.SubjectIds[2] : null;

// ExaminerExpertises table removed; synced via SubjectId1/2/3 above
                }

                user.UpdatedAt = DateTime.UtcNow;
                _context.Entry(user).State = EntityState.Modified;
                await _context.SaveChangesAsync();

                // Invalidate Redis Cache
                try
                {
                    await _cache.RemoveAsync($"user_details_{user.Id}");
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Failed to invalidate cache for user {user.Id}: {ex.Message}");
                }

                var permissions = await _permissionService.GetRolePermissionsAsync(user.UserType);
                var finalSubjectIds = await GetUserSubjectIdsAsync(user.Id, user.SubjectId1, user.SubjectId2, user.SubjectId3);

                var userDto = new UserDto
                {
                    Id = user.Id,
                    Name = user.Name,
                    Email = user.Email,
                    UserType = user.UserType,
                    UniversityId = user.UniversityId,
                    SubjectId1 = user.SubjectId1,
                    SubjectId2 = user.SubjectId2,
                    SubjectId3 = user.SubjectId3,
                    EmpId = user.EmpId,
                    Fname = user.Fname,
                    AadharNo = user.AadharNo,
                    PanNo = user.PanNo,
                    CollegeId = user.CollegeId,
                    Experience = user.Experience,
                    Phone = user.Phone,
                    Address = user.Address,
                    ProfileImage = user.ProfileImage,
                    IsActive = user.IsActive,
                    IsApproved = user.IsApproved,
                    University = user.University != null ? new University { UniversityId = user.University.UniversityId, UniversityName = user.University.UniversityName } : null,
                    UniversityName = user.University?.UniversityName,
                    SubjectIds = finalSubjectIds,
                    Permissions = permissions
                };

                return Ok(new { success = true, message = "Profile updated successfully", data = userDto });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        public async Task<IActionResult> UpdateUser(int id, [FromBody] UpdateUserRequest request)
        {
            if (!await HasPermissionAsync("UPDATE_USER"))
            {
                return StatusCode(403, new { success = false, message = "You do not have permission to update users." });
            }

            try
            {
                if (request == null)
                {
                    return BadRequest(new { success = false, message = "Invalid request payload" });
                }

                var loggedInUserType = User.FindFirst("userType")?.Value;
                var loggedInUserIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(loggedInUserIdStr, out int loggedInUserId))
                {
                    return Unauthorized(new { success = false, message = "Invalid token claims" });
                }

                var currentUser = await _context.Users.FindAsync(loggedInUserId);
                if (currentUser == null)
                {
                    return Unauthorized(new { success = false, message = "Current user not found" });
                }

                if (loggedInUserType != "admin" && loggedInUserType != "coordinator")
                {
                    return StatusCode(403, new { success = false, message = "Only coordinators or admins can update users." });
                }

                var user = await _context.Users.FindAsync(id);
                if (user == null)
                {
                    return NotFound(new { success = false, message = "User not found" });
                }

                // Enforce scope and restrictions for coordinators
                if (loggedInUserType == "coordinator")
                {
                    // 1. Coordinators can only manage users within their own university
                    if (!currentUser.UniversityId.HasValue || user.UniversityId != currentUser.UniversityId)
                    {
                        return StatusCode(403, new { success = false, message = "Coordinators can only manage users within their own university." });
                    }

                    // 2. Coordinators cannot modify admin accounts or other coordinator accounts
                    if (string.Compare(user.UserType, "admin", StringComparison.OrdinalIgnoreCase) == 0 ||
                        (string.Compare(user.UserType, "coordinator", StringComparison.OrdinalIgnoreCase) == 0 && user.Id != currentUser.Id))
                    {
                        return StatusCode(403, new { success = false, message = "Coordinators cannot modify admin or other coordinator accounts." });
                    }

                    // 3. Coordinators cannot change user roles (e.g. self-escalate to admin or change examiner to coordinator/admin)
                    if (!string.IsNullOrWhiteSpace(request.UserType) && string.Compare(request.UserType.Trim(), user.UserType, StringComparison.OrdinalIgnoreCase) != 0)
                    {
                        return StatusCode(403, new { success = false, message = "Only administrators may assign or change user roles." });
                    }

                    // 4. Coordinators cannot reassign users to a different university
                    if (request.UniversityId.HasValue && request.UniversityId.Value != currentUser.UniversityId.Value)
                    {
                        return StatusCode(403, new { success = false, message = "Coordinators cannot reassign users to a different university." });
                    }
                }

                // Handle Role Updates (Only Admin can change roles, with whitelisting and audit logging)
                if (!string.IsNullOrWhiteSpace(request.UserType))
                {
                    var newRole = request.UserType.Trim().ToLower();
                    if (!AllowedRoles.Contains(newRole))
                    {
                        return BadRequest(new { success = false, message = $"Invalid role '{request.UserType}'. Allowed roles: admin, coordinator, examiner." });
                    }

                    if (string.Compare(user.UserType, newRole, StringComparison.OrdinalIgnoreCase) != 0)
                    {
                        if (loggedInUserType != "admin")
                        {
                            return StatusCode(403, new { success = false, message = "Only administrators may assign admin or coordinator roles." });
                        }

                        var oldRole = user.UserType;
                        user.UserType = newRole;

                        // Audit role change
                        _loggingService.LogEvent(
                            message: $"Role changed for user {user.Id} ({user.Email}) from '{oldRole}' to '{newRole}' by user {loggedInUserId} ({loggedInUserType}).",
                            category: "SECURITY_ROLE_CHANGE",
                            triggeredBy: loggedInUserId,
                            oldValue: oldRole,
                            newValue: newRole
                        );
                    }
                }

                if (request.UniversityId.HasValue)
                {
                    if (request.UniversityId.Value > 0)
                    {
                        if (!await _context.Universities.AnyAsync(u => u.UniversityId == request.UniversityId.Value))
                        {
                            return BadRequest(new { success = false, message = "Invalid university specified." });
                        }
                        user.UniversityId = request.UniversityId.Value;
                    }
                    else if (loggedInUserType == "admin")
                    {
                        user.UniversityId = null;
                    }
                }

                if (request.SubjectId1.HasValue) user.SubjectId1 = request.SubjectId1.Value > 0 ? request.SubjectId1.Value : null;
                if (request.SubjectId2.HasValue) user.SubjectId2 = request.SubjectId2.Value > 0 ? request.SubjectId2.Value : null;
                if (request.SubjectId3.HasValue) user.SubjectId3 = request.SubjectId3.Value > 0 ? request.SubjectId3.Value : null;

                if (request.SubjectIds != null)
                {
                    user.SubjectId1 = request.SubjectIds.Count > 0 ? request.SubjectIds[0] : null;
                    user.SubjectId2 = request.SubjectIds.Count > 1 ? request.SubjectIds[1] : null;
                    user.SubjectId3 = request.SubjectIds.Count > 2 ? request.SubjectIds[2] : null;

// ExaminerExpertises table removed; synced via SubjectId1/2/3 above
                }
                if (request.EmpId.HasValue) user.EmpId = request.EmpId.Value > 0 ? request.EmpId.Value : null;
                if (request.CollegeId.HasValue) user.CollegeId = request.CollegeId.Value > 0 ? request.CollegeId.Value : null;

                if (request.Fname != null) user.Fname = request.Fname;
                if (request.AadharNo != null) user.AadharNo = request.AadharNo;
                if (request.PanNo != null) user.PanNo = request.PanNo;
                if (request.Experience != null) user.Experience = request.Experience;
                
                if (!string.IsNullOrWhiteSpace(request.Name)) user.Name = request.Name;
                if (!string.IsNullOrWhiteSpace(request.Email))
                {
                    var normalizedEmail = request.Email.Trim().ToLower();
                    if (string.Compare(user.Email, normalizedEmail, StringComparison.OrdinalIgnoreCase) != 0)
                    {
                        if (await _context.Users.AnyAsync(u => u.Id != user.Id && u.Email.ToLower() == normalizedEmail))
                        {
                            return BadRequest(new { success = false, message = "Email is already in use by another account." });
                        }
                        user.Email = normalizedEmail;
                    }
                }
                if (request.IsActive.HasValue) user.IsActive = request.IsActive.Value;

                user.UpdatedAt = DateTime.UtcNow;
                _context.Entry(user).State = EntityState.Modified;
                await _context.SaveChangesAsync();

                // Invalidate Redis Cache
                try
                {
                    await _cache.RemoveAsync($"user_details_{user.Id}");
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Redis Cache] Failed to invalidate cache for user {user.Id}: {ex.Message}");
                }

                return Ok(new { success = true, message = "User updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
        [HttpGet("project-examiners/{projectId}")]
        public async Task<IActionResult> GetProjectExaminers(
            int projectId,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 5,
            [FromQuery] string? search = null,
            [FromQuery] string? statusFilter = null)
        {
            try
            {
                var userIdStr = User.FindFirst("id")?.Value;
                if (!int.TryParse(userIdStr, out int userId))
                    return Unauthorized(new { success = false, message = "Invalid token claims" });

                var currentUser = await _context.Users.FindAsync(userId);
                if (currentUser == null || !currentUser.UniversityId.HasValue)
                    return Unauthorized(new { success = false, message = "User not associated with a university." });

                var universityId = currentUser.UniversityId.Value;

                // 1. Get papers for this project to calculate project specific allocations
                var projectPaperIds = await _context.ProjectPapers
                    .Where(p => p.ProjectId == projectId)
                    .Select(p => p.PaperId)
                    .ToListAsync();

                // 2. Query examiners in this university
                var examinersQuery = _context.Users
                    .Include(u => u.Expertise)
                        .ThenInclude(ee => ee.Subject)
                    .Where(u => u.UniversityId == universityId && u.UserType == "examiner");

                if (!string.IsNullOrWhiteSpace(search))
                {
                    search = search.ToLower();
                    examinersQuery = examinersQuery.Where(u => 
                        (u.Name != null && u.Name.ToLower().Contains(search)) ||
                        (u.Email != null && u.Email.ToLower().Contains(search)));
                }

                // Retrieve all matching examiners first, then calculate allocations/workload
                var examinersList = await examinersQuery.AsNoTracking().ToListAsync();
                var examinerIds = examinersList.Select(e => e.Id).ToList();

                // Aggregate allocation counts directly in SQL (avoiding full-table memory load)
                var totalAllocCounts = await _context.Allocations
                    .AsNoTracking()
                    .Where(a => examinerIds.Contains(a.ExaminerId) && a.AssignmentStatus)
                    .GroupBy(a => a.ExaminerId)
                    .Select(g => new { ExaminerId = g.Key, Count = g.Count() })
                    .ToDictionaryAsync(g => g.ExaminerId, g => g.Count);

                var projAllocCounts = await _context.Allocations
                    .AsNoTracking()
                    .Where(a => examinerIds.Contains(a.ExaminerId) && a.AssignmentStatus &&
                                a.Script != null && a.Script.ProjectPaper != null &&
                                projectPaperIds.Contains(a.Script.ProjectPaper.PaperId))
                    .GroupBy(a => a.ExaminerId)
                    .Select(g => new { ExaminerId = g.Key, Count = g.Count() })
                    .ToDictionaryAsync(g => g.ExaminerId, g => g.Count);

                // Resolve subject names for examiners using SubjectId1, SubjectId2, SubjectId3
                var allSubjectIds = examinersList
                    .SelectMany(u => new[] { u.SubjectId1, u.SubjectId2, u.SubjectId3 })
                    .Where(s => s.HasValue && s.Value > 0)
                    .Select(s => s.Value)
                    .Distinct()
                    .ToList();

                var subjectsMap = await _context.Subjects
                    .AsNoTracking()
                    .Where(s => allSubjectIds.Contains(s.SubjectId))
                    .ToDictionaryAsync(s => s.SubjectId, s => s.SubName);

                var processedExaminers = new List<ProjectExaminerDto>();

                foreach (var ex in examinersList)
                {
                    var totalAllocatedCount = totalAllocCounts.GetValueOrDefault(ex.Id, 0);
                    var projAllocationsCount = projAllocCounts.GetValueOrDefault(ex.Id, 0);

                    string workload = "Free";
                    if (totalAllocatedCount > 20) workload = "Fully Allocated";
                    else if (totalAllocatedCount > 0) workload = "Partially Allocated";

                    // Only include active/available examiners (either allocated to this project, or generally have allocations)
                    if (projAllocationsCount > 0 || totalAllocatedCount >= 0)
                    {
                        var exSubNames = new[] { ex.SubjectId1, ex.SubjectId2, ex.SubjectId3 }
                            .Where(s => s.HasValue && s.Value > 0 && subjectsMap.ContainsKey(s.Value))
                            .Select(s => subjectsMap[s.Value])
                            .Distinct()
                            .ToList();

                        var subjects = string.Join(", ", exSubNames);

                        processedExaminers.Add(new ProjectExaminerDto
                        {
                            Id = ex.Id,
                            Name = ex.Name ?? "",
                            Email = ex.Email ?? "",
                            AllocatedCount = totalAllocatedCount,
                            ProjectAllocatedCount = projAllocationsCount,
                            Workload = workload,
                            SubjectExpertise = subjects
                        });
                    }
                }

                // Apply status filter
                if (!string.IsNullOrWhiteSpace(statusFilter) && statusFilter != "All")
                {
                    if (statusFilter == "Free")
                    {
                        processedExaminers = processedExaminers.Where(e => e.Workload == "Free").ToList();
                    }
                    else if (statusFilter == "Busy")
                    {
                        processedExaminers = processedExaminers.Where(e => e.Workload != "Free").ToList();
                    }
                }

                page = Math.Max(1, page);
                pageSize = Math.Clamp(pageSize <= 0 ? 10 : pageSize, 1, 200);

                var totalCount = processedExaminers.Count;
                var paginatedItems = processedExaminers
                    .Skip((page - 1) * pageSize)
                    .Take(pageSize)
                    .ToList();

                return Ok(new
                {
                    items = paginatedItems,
                    totalCount = totalCount,
                    page = page,
                    pageSize = pageSize,
                    totalPages = (int)Math.Ceiling(totalCount / (double)pageSize)
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }
    }
}
