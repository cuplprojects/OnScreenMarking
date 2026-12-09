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
    public class QuestionTypeController : ControllerBase
    {
        private readonly ApplicationDbContext _context;

        public QuestionTypeController(ApplicationDbContext context)
        {
            _context = context;
        }

        [HttpGet]
        public async Task<IActionResult> GetQuestionTypes(
            [FromQuery] int? page = null,
            [FromQuery] int? pageSize = null,
            [FromQuery] string? search = null,
            [FromQuery] string? sortField = null,
            [FromQuery] string? sortOrder = "asc")
        {
            try
            {
                var query = _context.QuestionTypes.AsQueryable();

                if (!string.IsNullOrWhiteSpace(search))
                {
                    var searchLower = search.Trim().ToLower();
                    query = query.Where(qt => qt.QuestionTypeName.ToLower().Contains(searchLower));
                }

                bool isDesc = string.Equals(sortOrder, "desc", StringComparison.OrdinalIgnoreCase);
                query = isDesc
                    ? query.OrderByDescending(qt => qt.QuestionTypeName)
                    : query.OrderBy(qt => qt.QuestionTypeName);

                // Preserve plain array response for unpaginated callers (e.g. SectionConfig dropdowns)
                if (!page.HasValue && !pageSize.HasValue)
                {
                    var types = await query.ToListAsync();
                    return Ok(types);
                }

                int currentPage = page.GetValueOrDefault(1);
                if (currentPage < 1) currentPage = 1;

                int currentPageSize = pageSize.GetValueOrDefault(10);
                if (currentPageSize <= 0)
                {
                    var allTypes = await query.ToListAsync();
                    return Ok(new
                    {
                        items = allTypes,
                        totalCount = allTypes.Count,
                        page = 1,
                        pageSize = allTypes.Count > 0 ? allTypes.Count : 10,
                        totalPages = 1
                    });
                }

                var totalCount = await query.CountAsync();
                var totalPages = Math.Max(1, (int)Math.Ceiling((double)totalCount / currentPageSize));
                if (currentPage > totalPages) currentPage = totalPages;

                var items = await query
                    .Skip((currentPage - 1) * currentPageSize)
                    .Take(currentPageSize)
                    .ToListAsync();

                return Ok(new
                {
                    items,
                    totalCount,
                    page = currentPage,
                    pageSize = currentPageSize,
                    totalPages
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("MANAGE_QUESTIONS")]
        public async Task<ActionResult<QuestionType>> CreateQuestionType([FromBody] QuestionTypeDto dto)
        {
            try
            {
                if (dto == null || string.IsNullOrWhiteSpace(dto.QuestionTypeName))
                {
                    return BadRequest(new { success = false, message = "Question type name is required." });
                }

                string nameNormalized = dto.QuestionTypeName.Trim();

                // Check for duplicates
                var exists = await _context.QuestionTypes
                    .AnyAsync(qt => qt.QuestionTypeName.ToLower() == nameNormalized.ToLower());
                
                if (exists)
                {
                    return BadRequest(new { success = false, message = "This question type already exists." });
                }

                var questionType = new QuestionType
                {
                    QuestionTypeName = nameNormalized
                };

                _context.QuestionTypes.Add(questionType);
                await _context.SaveChangesAsync();

                return Ok(questionType);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("MANAGE_QUESTIONS")]
        public async Task<IActionResult> DeleteQuestionType(int id)
        {
            try
            {
                var questionType = await _context.QuestionTypes.FindAsync(id);
                if (questionType == null)
                {
                    return NotFound(new { success = false, message = "Question type not found." });
                }

                _context.QuestionTypes.Remove(questionType);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Question type deleted successfully." });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-import")]
        [RequirePermission("MANAGE_QUESTIONS")]
        public async Task<IActionResult> BulkImportQuestionTypes([FromBody] QuestionTypeBulkImportDto dto)
        {
            try
            {
                if (dto?.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                var existingNames = (await _context.QuestionTypes.Select(qt => qt.QuestionTypeName).ToListAsync())
                    .Select(n => n.Trim().ToLower())
                    .ToHashSet();

                var batchNames = new HashSet<string>();
                var toAdd = new List<QuestionType>();
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var name = dto.Items[i].QuestionTypeName?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(name))
                    {
                        errors.Add($"Row {rowNo}: QuestionTypeName is required.");
                        continue;
                    }

                    var key = name.ToLower();
                    if (existingNames.Contains(key) || batchNames.Contains(key))
                    {
                        errors.Add($"Row {rowNo}: Question Type '{name}' already exists.");
                        continue;
                    }

                    batchNames.Add(key);
                    toAdd.Add(new QuestionType { QuestionTypeName = name });
                }

                if (toAdd.Count > 0)
                {
                    _context.QuestionTypes.AddRange(toAdd);
                    await _context.SaveChangesAsync();
                }

                return Ok(new
                {
                    success = true,
                    importedCount = toAdd.Count,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {toAdd.Count} question types. Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing question types." });
            }
        }
    }

    public class QuestionTypeDto
    {
        public string QuestionTypeName { get; set; } = string.Empty;
    }
}
