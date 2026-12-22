using Microsoft.EntityFrameworkCore;
using System.Text;
using API.Data;
using API.Services;
using API.Middleware;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using System.Threading.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

// Add services to the container
builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
        options.JsonSerializerOptions.ReferenceHandler = System.Text.Json.Serialization.ReferenceHandler.IgnoreCycles;
        options.JsonSerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
    });
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// Configure Forwarded Headers for reverse proxy setups
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

// Configure HSTS for non-development environments
if (!builder.Environment.IsDevelopment())
{
    builder.Services.AddHsts(options =>
    {
        options.Preload = true;
        options.IncludeSubDomains = true;
        options.MaxAge = TimeSpan.FromDays(365);
    });
}

// Add Rate Limiting
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    // Policy for sensitive authentication endpoints (15 requests per minute)
    options.AddFixedWindowLimiter("auth-policy", opt =>
    {
        opt.Window = TimeSpan.FromMinutes(1);
        opt.PermitLimit = 15;
        opt.QueueLimit = 0;
    });

    // Stricter policy for login and OTP endpoints (5 requests per minute)
    options.AddFixedWindowLimiter("strict-auth", opt =>
    {
        opt.Window = TimeSpan.FromMinutes(1);
        opt.PermitLimit = 5;
        opt.QueueLimit = 0;
    });
});

// Add DbContext
builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseMySql(
        builder.Configuration.GetConnectionString("DefaultConnection"),
        ServerVersion.AutoDetect(builder.Configuration.GetConnectionString("DefaultConnection"))
    )
    .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking)
);

// Add Distributed Session Cache (Redis if running, otherwise in-memory distributed cache)
var redisConn = builder.Configuration.GetConnectionString("RedisConnection");
bool redisConnected = false;

if (!string.IsNullOrWhiteSpace(redisConn))
{
    try
    {
        var configOptions = StackExchange.Redis.ConfigurationOptions.Parse(redisConn);
        configOptions.ConnectTimeout = 300;
        configOptions.AbortOnConnectFail = true;
        using var testMultiplexer = StackExchange.Redis.ConnectionMultiplexer.Connect(configOptions);
        redisConnected = testMultiplexer.IsConnected;
    }
    catch
    {
        redisConnected = false;
    }
}

if (redisConnected)
{
    // Do not log raw connection strings containing potential credentials to console
    Console.WriteLine("[Cache] Successfully connected to Redis server.");
    builder.Services.AddStackExchangeRedisCache(options =>
    {
        options.Configuration = redisConn;
        options.InstanceName = "OSM_";
    });
}
else
{
    Console.WriteLine("[Cache] Redis server is not running on localhost:6379. Using persistent file-backed distributed session cache.");
    builder.Services.AddSingleton<Microsoft.Extensions.Caching.Distributed.IDistributedCache, API.Services.PersistentFileDistributedCache>();
}

// Add Password Hasher Service (Salted PBKDF2 with HMAC-SHA256)
builder.Services.AddSingleton<IPasswordHasherService, PasswordHasherService>();

// Add Email Service
builder.Services.AddScoped<IEmailService, EmailService>();

// Add Password Generation Service
builder.Services.AddScoped<IPasswordGenerationService, PasswordGenerationService>();

// Add Logging Service
builder.Services.AddScoped<ILoggingService, LoggingService>();

// Add Permission Service (Redis-backed)
builder.Services.AddScoped<IPermissionService, PermissionService>();

// Add Daily Allocation & Overdue Reassignment Engine + Background Daemon
builder.Services.AddScoped<IDailyAllocationService, DailyAllocationService>();
builder.Services.AddHostedService<DailyAllocationBackgroundService>();

// Add Payload & Response Encryption Service
builder.Services.AddSingleton<IEncryptionService, EncryptionService>();

// Add Script Security Service (Access control & external URL protection)
builder.Services.AddScoped<IScriptSecurityService, ScriptSecurityService>();

// Add Section Batch Guard Service (prevents batch/status updates on evaluated copies & cleans draft markings)
builder.Services.AddScoped<ISectionBatchGuardService, SectionBatchGuardService>();

// Add CORS with credentials support for session cookies
builder.Services.AddCors(options => {
    options.AddDefaultPolicy(policy => {
        policy.SetIsOriginAllowed(origin => {
            if (string.IsNullOrWhiteSpace(origin)) return false;
            if (Uri.TryCreate(origin, UriKind.Absolute, out var uri))
            {
                // Allow trusted local development hostnames
                if (uri.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase) ||
                    uri.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }

                // Allow explicitly configured frontend domain
                var frontendUrl = builder.Configuration["FrontendUrl"];
                if (!string.IsNullOrWhiteSpace(frontendUrl) && Uri.TryCreate(frontendUrl, UriKind.Absolute, out var fUri))
                {
                    if (string.Equals(uri.Authority, fUri.Authority, StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
            }
            return false;
        })
        .AllowAnyMethod()
        .AllowAnyHeader()
        .WithExposedHeaders("X-Encrypted", "Content-Disposition")
        .AllowCredentials();
    });
});

// Add Redis Session Authentication
builder.Services.AddAuthentication(options => {
    options.DefaultAuthenticateScheme = RedisSessionAuthenticationHandler.SchemeName;
    options.DefaultChallengeScheme = RedisSessionAuthenticationHandler.SchemeName;
})
.AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, RedisSessionAuthenticationHandler>(
    RedisSessionAuthenticationHandler.SchemeName, null
);

var app = builder.Build();

// Forwarded headers must run early before other middlewares inspect scheme/IP
app.UseForwardedHeaders();

// Security Headers (X-Content-Type-Options, X-Frame-Options, X-XSS-Protection, Referrer-Policy, Permissions-Policy)
app.UseSecurityHeaders();

// Configure the HTTP request pipeline
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c => {
        c.DocExpansion(Swashbuckle.AspNetCore.SwaggerUI.DocExpansion.None);
        c.InjectJavascript("/swagger-ui/custom.js");
    });
}
else
{
    app.UseHsts();
    app.UseHttpsRedirection();
}

app.UseStaticFiles(new StaticFileOptions
{
    OnPrepareResponse = ctx =>
    {
        ctx.Context.Response.Headers.Append("X-Content-Type-Options", "nosniff");
        var fileName = ctx.File.Name.ToLowerInvariant();
        if (fileName.EndsWith(".html") || fileName.EndsWith(".htm") || fileName.EndsWith(".svg") || fileName.EndsWith(".xml"))
        {
            ctx.Context.Response.Headers.Append("Content-Disposition", "attachment");
            ctx.Context.Response.Headers.Append("Content-Security-Policy", "default-src 'none'");
        }
    }
});

app.UseCors();
app.UseRateLimiter();
app.UseLoggingMiddleware();
app.UseMiddleware<API.Middleware.CsrfProtectionMiddleware>();
app.UseEncryptionMiddleware();
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

// Redirect root to Swagger in development only
app.MapGet("/", context => {
    if (app.Environment.IsDevelopment())
    {
        context.Response.Redirect("/swagger/index.html", permanent: false);
    }
    else
    {
        context.Response.StatusCode = StatusCodes.Status200OK;
        context.Response.ContentType = "text/plain";
        return context.Response.WriteAsync("OSM API is operational.");
    }
    return Task.CompletedTask;
});

// Ensure schema updates on startup
using (var scope = app.Services.CreateScope())
{
    try
    {
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var conn = db.Database.GetDbConnection();
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            SELECT COUNT(*) 
            FROM INFORMATION_SCHEMA.COLUMNS 
            WHERE TABLE_SCHEMA = DATABASE() 
              AND TABLE_NAME = 'QuestionMasters' 
              AND COLUMN_NAME = 'Part';";
        var count = Convert.ToInt32(cmd.ExecuteScalar());
        if (count == 0)
        {
            cmd.CommandText = "ALTER TABLE `QuestionMasters` ADD COLUMN `Part` varchar(50) NULL;";
            cmd.ExecuteNonQuery();
        }

        cmd.CommandText = @"
            SELECT COUNT(*)
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'Universities'
              AND COLUMN_NAME = 'IsFaceDetectionEnabled';";
        var faceColCount = Convert.ToInt32(cmd.ExecuteScalar());
        if (faceColCount == 0)
        {
            cmd.CommandText = "ALTER TABLE `Universities` ADD COLUMN `IsFaceDetectionEnabled` tinyint(1) NOT NULL DEFAULT 0;";
            cmd.ExecuteNonQuery();
        }

        cmd.CommandText = @"
            SELECT COUNT(*)
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'Universities'
              AND COLUMN_NAME = 'PaperCodeCatch';";
        var paperCodeCatchColCount = Convert.ToInt32(cmd.ExecuteScalar());
        if (paperCodeCatchColCount == 0)
        {
            cmd.CommandText = "ALTER TABLE `Universities` ADD COLUMN `PaperCodeCatch` tinyint(1) NOT NULL DEFAULT 0;";
            cmd.ExecuteNonQuery();
        }

        cmd.CommandText = @"
            SELECT COUNT(*)
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'Projects'
              AND COLUMN_NAME = 'AutoAllocationEnabled';";
        var autoAllocColCount = Convert.ToInt32(cmd.ExecuteScalar());
        if (autoAllocColCount == 0)
        {
            cmd.CommandText = "ALTER TABLE `Projects` ADD COLUMN `AutoAllocationEnabled` tinyint(1) NOT NULL DEFAULT 0;";
            cmd.ExecuteNonQuery();
        }

        var logger = scope.ServiceProvider.GetService<ILogger<Program>>();

        // Drop obsolete Subject/Paper unique indexes so only SubCode and PaperCode are uniquely enforced
        foreach (var (oldTable, oldIdx) in new[]
        {
            ("Subjects", "IX_Subjects_UniversityId_SubName"),
            ("Subjects", "IX_Subjects_UniversityId_SubCode"),
            ("Subjects", "IX_Subjects_SubName"),
            ("Papers", "IX_Papers_PaperName_UniversityId"),
        })
        {
            try
            {
                cmd.CommandText = $@"
                    SELECT COUNT(*)
                    FROM INFORMATION_SCHEMA.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = '{oldTable}'
                      AND INDEX_NAME = '{oldIdx}';";
                if (Convert.ToInt32(cmd.ExecuteScalar()) > 0)
                {
                    cmd.CommandText = $"DROP INDEX `{oldIdx}` ON `{oldTable}`;";
                    cmd.ExecuteNonQuery();
                }
            }
            catch (Exception dropEx)
            {
                logger?.LogWarning(dropEx, "Could not drop legacy index {IndexName} on {Table}", oldIdx, oldTable);
            }
        }

        // Ensure varchar(255) + UNIQUE indexes on Master unique columns
        var uniqueSpecs = new (string Table, string[] VarcharCols, string IndexName, string IndexCols)[]
        {
            ("Universities",   new[] { "UniversityName" }, "IX_Universities_UniversityName", "`UniversityName`"),
            ("Colleges",       new[] { "CollegeName" },    "IX_Colleges_CollegeName",        "`CollegeName`"),
            ("Colleges",       new[] { "CollegeCode" },    "IX_Colleges_CollegeCode",        "`CollegeCode`"),
            ("Departments",    new[] { "Name" },           "IX_Departments_UniversityId_Name", "`UniversityId`, `Name`"),
            ("Courses",        new[] { "Name" },           "IX_Courses_UniversityId_Name",   "`UniversityId`, `Name`"),
            ("Subjects",       new[] { "SubCode" },        "IX_Subjects_SubCode",            "`SubCode`"),
            ("Sessions",       new[] { "SessionName" },    "IX_Sessions_SessionName",        "`SessionName`"),
            ("Projects",       new[] { "ProjectName" },    "IX_Projects_UniversityId_ProjectName", "`UniversityId`, `ProjectName`"),
            ("Papers",         new[] { "PaperCode" },      "IX_Papers_PaperCode",            "`PaperCode`"),
            ("questiontypes",  new[] { "Questiontype" },   "IX_questiontypes_Questiontype",  "`Questiontype`"),
        };
        foreach (var spec in uniqueSpecs)
        {
            try
            {
                foreach (var col in spec.VarcharCols)
                {
                    cmd.CommandText = $@"
                        SELECT DATA_TYPE
                        FROM INFORMATION_SCHEMA.COLUMNS
                        WHERE TABLE_SCHEMA = DATABASE()
                          AND TABLE_NAME = '{spec.Table}'
                          AND COLUMN_NAME = '{col}';";
                    var dataType = cmd.ExecuteScalar()?.ToString();
                    if (!string.IsNullOrEmpty(dataType) && !dataType.Equals("varchar", StringComparison.OrdinalIgnoreCase))
                    {
                        cmd.CommandText = $"ALTER TABLE `{spec.Table}` MODIFY COLUMN `{col}` varchar(255) NOT NULL;";
                        cmd.ExecuteNonQuery();
                    }
                }

                cmd.CommandText = $@"
                    SELECT COUNT(*)
                    FROM INFORMATION_SCHEMA.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = '{spec.Table}'
                      AND INDEX_NAME = '{spec.IndexName}'
                      AND NON_UNIQUE = 0;";
                var idxCount = Convert.ToInt32(cmd.ExecuteScalar());
                if (idxCount == 0)
                {
                    cmd.CommandText = $"CREATE UNIQUE INDEX `{spec.IndexName}` ON `{spec.Table}` ({spec.IndexCols});";
                    cmd.ExecuteNonQuery();
                }
            }
            catch (Exception idxEx)
            {
                logger?.LogWarning(idxEx, "Could not enforce unique index {IndexName} on {Table} (check for legacy duplicate rows).", spec.IndexName, spec.Table);
            }
        }

        // Drop composite IX_Papers_PaperCode_UniversityId once global IX_Papers_PaperCode is in place
        try
        {
            cmd.CommandText = @"
                SELECT COUNT(*)
                FROM INFORMATION_SCHEMA.STATISTICS
                WHERE TABLE_SCHEMA = DATABASE()
                  AND TABLE_NAME = 'Papers'
                  AND INDEX_NAME = 'IX_Papers_PaperCode'
                  AND NON_UNIQUE = 0;";
            if (Convert.ToInt32(cmd.ExecuteScalar()) > 0)
            {
                cmd.CommandText = @"
                    SELECT COUNT(*)
                    FROM INFORMATION_SCHEMA.STATISTICS
                    WHERE TABLE_SCHEMA = DATABASE()
                      AND TABLE_NAME = 'Papers'
                      AND INDEX_NAME = 'IX_Papers_PaperCode_UniversityId';";
                if (Convert.ToInt32(cmd.ExecuteScalar()) > 0)
                {
                    cmd.CommandText = "DROP INDEX `IX_Papers_PaperCode_UniversityId` ON `Papers`;";
                    cmd.ExecuteNonQuery();
                }
            }
        }
        catch (Exception dropEx)
        {
            logger?.LogWarning(dropEx, "Could not drop legacy composite paper code index.");
        }

        // Ensure at most one session is active if legacy data had multiple active sessions
        try
        {
            cmd.CommandText = "SELECT COUNT(*) FROM `Sessions` WHERE `IsActive` = 1;";
            var activeCount = Convert.ToInt32(cmd.ExecuteScalar());
            if (activeCount > 1)
            {
                cmd.CommandText = @"
                    UPDATE `Sessions`
                    SET `IsActive` = 0
                    WHERE `IsActive` = 1
                      AND `SessionId` <> (
                          SELECT keep_id FROM (SELECT MAX(`SessionId`) AS keep_id FROM `Sessions` WHERE `IsActive` = 1) t
                      );";
                cmd.ExecuteNonQuery();
            }
        }
        catch (Exception sesEx)
        {
            logger?.LogWarning(sesEx, "Failed to normalize active sessions on startup");
        }
    }
    catch (Exception ex)
    {
        var logger = scope.ServiceProvider.GetService<ILogger<Program>>();
        logger?.LogWarning(ex, "Failed to ensure schema updates on startup");
    }
}

app.Run();
