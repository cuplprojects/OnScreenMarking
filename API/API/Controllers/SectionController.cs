using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using API.Data;
using API.Models;
using API.Models.DTOs;
using API.Attributes;
using API.Services;

namespace API.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class SectionController : ControllerBase
    {
        private readonly ApplicationDbContext _context;
        private readonly IDailyAllocationService? _dailyAllocationService;
        private readonly ISectionBatchGuardService _sectionBatchGuardService;

        private async Task<(int typeId, string typeName)> ResolveQuestionTypeAsync(int? dtoTypeId, string? dtoTypeName)
        {
            if (dtoTypeId.HasValue && dtoTypeId.Value > 0)
            {
                var qt = await _context.QuestionTypes.FindAsync(dtoTypeId.Value);
                if (qt != null)
                {
                    return (qt.QuestionTypeId, qt.QuestionTypeName);
                }
            }

            if (!string.IsNullOrWhiteSpace(dtoTypeName))
            {
                var trimmed = dtoTypeName.Trim();
                var qt = await _context.QuestionTypes.FirstOrDefaultAsync(t => t.QuestionTypeName.ToLower() == trimmed.ToLower());
                if (qt != null)
                {
                    return (qt.QuestionTypeId, qt.QuestionTypeName);
                }
            }

            var defQt = await _context.QuestionTypes.FirstOrDefaultAsync(t => t.QuestionTypeName == "MCQ") 
                     ?? await _context.QuestionTypes.FirstOrDefaultAsync();
            if (defQt != null)
            {
                return (defQt.QuestionTypeId, defQt.QuestionTypeName);
            }

            // Create default MCQ if table is empty
            var defaultQt = new QuestionType { QuestionTypeName = "MCQ" };
            _context.QuestionTypes.Add(defaultQt);
            await _context.SaveChangesAsync();
            return (defaultQt.QuestionTypeId, defaultQt.QuestionTypeName);
        }

        public SectionController(
            ApplicationDbContext context,
            ISectionBatchGuardService sectionBatchGuardService,
            IDailyAllocationService? dailyAllocationService = null)
        {
            _context = context;
            _sectionBatchGuardService = sectionBatchGuardService;
            _dailyAllocationService = dailyAllocationService;
        }

        [HttpGet("Masters")]
        public async Task<ActionResult> GetSectionMasters(
            int page = 1,
            int pageSize = 10,
            string search = "",
            int? batchId = null,
            string sortField = "batchId",
            string sortOrder = "asc",
            bool all = false)
        {
            try
            {
                // Validate pagination parameters
                if (pageSize <= 0) pageSize = 10;
                if (pageSize > 100) pageSize = 100;
                if (page <= 0) page = 1;

                // Get all masters query
                var query = _context.SectionMasters.AsQueryable();

                // Apply batchId filter
                if (batchId.HasValue && batchId.Value > 0)
                {
                    query = query.Where(m => m.BatchId == batchId.Value);
                }

                // Apply search filter
                if (!string.IsNullOrWhiteSpace(search))
                {
                    var searchLower = search.ToLower().Trim();
                    query = query.Where(m =>
                        m.Name.ToLower().Contains(searchLower) ||
                        m.Description.ToLower().Contains(searchLower) ||
                        m.BatchId.ToString().Contains(searchLower)
                    );
                }

                // Group by Batch: paginate Batches so all sections of a batch stay combined together
                var distinctBatchesQuery = query.Select(m => m.BatchId).Distinct();

                if (sortOrder.ToLower() == "desc")
                {
                    distinctBatchesQuery = distinctBatchesQuery.OrderByDescending(b => b);
                }
                else
                {
                    distinctBatchesQuery = distinctBatchesQuery.OrderBy(b => b);
                }

                var totalBatches = await distinctBatchesQuery.CountAsync();

                List<int> targetBatchIds;
                if (all || pageSize >= 100)
                {
                    targetBatchIds = await distinctBatchesQuery.ToListAsync();
                }
                else
                {
                    targetBatchIds = await distinctBatchesQuery
                        .Skip((page - 1) * pageSize)
                        .Take(pageSize)
                        .ToListAsync();
                }

                var masters = await _context.SectionMasters
                    .Where(m => targetBatchIds.Contains(m.BatchId))
                    .ToListAsync();

                if (sortOrder.ToLower() == "desc")
                {
                    masters = masters.OrderByDescending(m => m.BatchId).ThenBy(m => m.StartQuestion).ToList();
                }
                else
                {
                    masters = masters.OrderBy(m => m.BatchId).ThenBy(m => m.StartQuestion).ToList();
                }

                if (!masters.Any() && totalBatches == 0)
                {
                    var defaultMasters = new List<SectionMaster>
                    {
                        new SectionMaster
                        {
                            BatchId = 1,
                            Name = "Section A",
                            Description = "Multiple Choice Questions",
                            StartQuestion = 1,
                            EndQuestion = 10,
                            TotalQuestions = 10,
                            TotalMarks = 20,
                            MaxQuestionsToAttempt = 10,
                            CreatedAt = DateTime.UtcNow
                        },
                        new SectionMaster
                        {
                            BatchId = 1,
                            Name = "Section B",
                            Description = "Short Answer Questions",
                            StartQuestion = 11,
                            EndQuestion = 15,
                            TotalQuestions = 5,
                            TotalMarks = 30,
                            MaxQuestionsToAttempt = 5,
                            CreatedAt = DateTime.UtcNow
                        },
                        new SectionMaster
                        {
                            BatchId = 1,
                            Name = "Section C",
                            Description = "Long Answer Questions",
                            StartQuestion = 16,
                            EndQuestion = 20,
                            TotalQuestions = 5,
                            TotalMarks = 50,
                            MaxQuestionsToAttempt = 3,
                            CreatedAt = DateTime.UtcNow
                        }
                    };
                    _context.SectionMasters.AddRange(defaultMasters);
                    await _context.SaveChangesAsync();
                    masters = defaultMasters;
                    totalBatches = 1;
                }

                // Load all QuestionMasters corresponding to these masters' BatchIds
                var batchIds = masters.Select(m => m.BatchId).Distinct().ToList();
                var allQuestions = await _context.QuestionMasters
                    .Where(qm => batchIds.Contains(qm.BatchId))
                    .OrderBy(qm => qm.Id)
                    .ToListAsync();

                var allQTypes = await _context.QuestionTypes.ToListAsync();
                var defQt = allQTypes.FirstOrDefault(t => t.QuestionTypeName == "MCQ") ?? allQTypes.FirstOrDefault();

                // If any section in SectionMasters doesn't have QuestionMasters yet, auto-create them
                bool needSave = false;
                foreach (var m in masters)
                {
                    var matching = allQuestions.Where(q => q.BatchId == m.BatchId && q.Section == m.Name).ToList();
                    if (!matching.Any())
                    {
                        int start = m.StartQuestion > 0 ? m.StartQuestion : 1;
                        int end = m.EndQuestion >= start ? m.EndQuestion : (start + (m.TotalQuestions > 0 ? m.TotalQuestions - 1 : 0));
                        for (int qNo = start; qNo <= end; qNo++)
                        {
                            var newQ = new QuestionMaster
                            {
                                BatchId = m.BatchId,
                                Section = m.Name,
                                Question = qNo.ToString(),
                                QuestionTypeId = defQt?.QuestionTypeId ?? 1,
                                Type = defQt?.QuestionTypeName ?? "MCQ",
                                Group = null,
                                Status = true,
                                CreatedAt = DateTime.UtcNow
                            };
                            _context.QuestionMasters.Add(newQ);
                            allQuestions.Add(newQ);
                            needSave = true;
                        }
                    }
                }
                if (needSave)
                {
                    await _context.SaveChangesAsync();
                }

                var response = masters.Select(m =>
                {
                    decimal qMarks = m.TotalQuestions > 0 
                        ? Math.Round(m.TotalMarks / m.TotalQuestions, 2, MidpointRounding.AwayFromZero) 
                        : 0m;

                    var secQuestions = allQuestions
                        .Where(q => q.BatchId == m.BatchId && q.Section == m.Name)
                        .OrderBy(q => q.Id)
                        .Select(q => {
                            int? typeId = q.QuestionTypeId;
                            string typeName = q.Type;
                            if (!typeId.HasValue && !string.IsNullOrEmpty(typeName))
                            {
                                var matched = allQTypes.FirstOrDefault(t => t.QuestionTypeName.ToLower() == typeName.ToLower());
                                if (matched != null) typeId = matched.QuestionTypeId;
                            }
                            if (string.IsNullOrEmpty(typeName) && typeId.HasValue)
                            {
                                var matched = allQTypes.FirstOrDefault(t => t.QuestionTypeId == typeId.Value);
                                if (matched != null) typeName = matched.QuestionTypeName;
                            }
                            if (!typeId.HasValue && defQt != null)
                            {
                                typeId = defQt.QuestionTypeId;
                                if (string.IsNullOrEmpty(typeName)) typeName = defQt.QuestionTypeName;
                            }

                            decimal questionMarks = q.Marks > 0 ? q.Marks : qMarks;
                            bool isOptional = !string.IsNullOrEmpty(q.Group) || (m.MaxQuestionsToAttempt > 0 && m.MaxQuestionsToAttempt < m.TotalQuestions);
                            string groupCode = q.Group;
                            
                            if (m.MaxQuestionsToAttempt > 0 && m.MaxQuestionsToAttempt < m.TotalQuestions && string.IsNullOrEmpty(groupCode))
                            {
                                groupCode = $"{m.Name}-Optional";
                            }

                            return new
                            {
                                id = q.Id,
                                questionId = q.Id,
                                questionNo = q.Question,
                                typeId = typeId,
                                questionTypeId = typeId,
                                type = !string.IsNullOrWhiteSpace(typeName) ? typeName : "MCQ",
                                isOptional = isOptional,
                                optionalGroupCode = groupCode,
                                marks = questionMarks,
                                part = q.Part
                            };
                        }).ToList();

                    return (object)new
                    {
                        id = m.Id,
                        batchId = m.BatchId,
                        name = m.Name,
                        description = m.Description,
                        totalQuestions = m.TotalQuestions,
                        totalMarks = m.TotalMarks,
                        startQuestion = m.StartQuestion,
                        endQuestion = m.EndQuestion,
                        maxQuestionsToAttempt = m.MaxQuestionsToAttempt,
                        createdAt = m.CreatedAt,
                        questions = secQuestions
                    };
                }).ToList();

                var totalPages = pageSize > 0 ? (int)Math.Ceiling((double)totalBatches / pageSize) : 1;

                return Ok(new
                {
                    items = response,
                    totalCount = totalBatches,
                    totalBatches = totalBatches,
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

        [HttpGet("Masters/{id}")]
        public async Task<ActionResult<SectionMaster>> GetSectionMaster(int id)
        {
            try
            {
                var master = await _context.SectionMasters.FindAsync(id);
                if (master == null)
                    return NotFound(new { success = false, message = "Section Master not found" });

                return Ok(master);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        private static decimal CalculateEffectiveSectionMarks(SectionMasterDto dto)
        {
            if (dto.Questions == null || !dto.Questions.Any())
                return 0m;

            var groupedByCode = new Dictionary<string, Dictionary<string, decimal>>(StringComparer.OrdinalIgnoreCase);
            var compulsoryByQNo = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
            var standaloneOptByQNo = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);

            int rowIdx = 0;
            foreach (var q in dto.Questions)
            {
                rowIdx++;
                string qKey = string.IsNullOrWhiteSpace(q.QuestionNo) ? $"__ROW_{rowIdx}" : q.QuestionNo.Trim();
                decimal marks = q.Marks;
                string groupCode = (q.OptionalGroupCode ?? string.Empty).Trim();

                if (!string.IsNullOrEmpty(groupCode))
                {
                    if (!groupedByCode.TryGetValue(groupCode, out var qMap))
                    {
                        qMap = new Dictionary<string, decimal>(StringComparer.OrdinalIgnoreCase);
                        groupedByCode[groupCode] = qMap;
                    }
                    qMap[qKey] = qMap.TryGetValue(qKey, out var cur) ? cur + marks : marks;
                }
                else if (q.IsOptional)
                {
                    standaloneOptByQNo[qKey] = standaloneOptByQNo.TryGetValue(qKey, out var cur) ? cur + marks : marks;
                }
                else
                {
                    compulsoryByQNo[qKey] = compulsoryByQNo.TryGetValue(qKey, out var cur) ? cur + marks : marks;
                }
            }

            decimal compulsorySum = compulsoryByQNo.Values.Sum();
            decimal groupSum = groupedByCode.Values.Sum(qMap => qMap.Values.Max());

            decimal standaloneSum = 0m;
            if (standaloneOptByQNo.Any())
            {
                int fixedUnits = compulsoryByQNo.Count + groupedByCode.Count;
                int allowedSlots = dto.MaxQuestionsToAttempt > 0
                    ? Math.Max(0, dto.MaxQuestionsToAttempt - fixedUnits)
                    : standaloneOptByQNo.Count;
                standaloneSum = standaloneOptByQNo.Values
                    .OrderByDescending(m => m)
                    .Take(allowedSlots)
                    .Sum();
            }

            return Math.Round(compulsorySum + groupSum + standaloneSum, 2, MidpointRounding.AwayFromZero);
        }

        private static string? ValidateSectionMasterMarks(SectionMasterDto dto)
        {
            if (dto.Questions == null || !dto.Questions.Any())
                return null;

            if (dto.Questions.Any(q => q.Marks < 0))
                return $"Question marks cannot be negative in section '{dto.Name}'";

            decimal effectiveMarks = CalculateEffectiveSectionMarks(dto);
            decimal sectionTotal = Math.Round(dto.TotalMarks, 2, MidpointRounding.AwayFromZero);
            if (effectiveMarks > sectionTotal + 0.01m)
                return $"Effective question marks ({effectiveMarks}) exceed section total marks ({sectionTotal}) in '{dto.Name}'";

            return null;
        }

        [HttpPost("Masters")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<ActionResult> CreateSectionMaster([FromBody] SectionMasterDto dto)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(dto.Name))
                    return BadRequest(new { success = false, message = "Section name is required" });

                var marksError = ValidateSectionMasterMarks(dto);
                if (marksError != null)
                    return BadRequest(new { success = false, message = marksError });

                int assignedBatchId = dto.BatchId > 0 ? dto.BatchId : (await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0) + 1;
                var exists = await _context.SectionMasters.AnyAsync(sm => sm.BatchId == assignedBatchId && sm.Name.ToLower() == dto.Name.Trim().ToLower());
                if (exists)
                    return BadRequest(new { success = false, message = $"A section with name '{dto.Name}' already exists in Batch {assignedBatchId}" });

                int totalQ = dto.TotalQuestions > 0 ? dto.TotalQuestions : (dto.EndQuestion >= dto.StartQuestion ? dto.EndQuestion - dto.StartQuestion + 1 : 1);
                var master = new SectionMaster
                {
                    BatchId = assignedBatchId,
                    Name = dto.Name.Trim(),
                    Description = dto.Description ?? "",
                    TotalQuestions = totalQ,
                    TotalMarks = Math.Round(dto.TotalMarks, 2, MidpointRounding.AwayFromZero),
                    StartQuestion = dto.StartQuestion,
                    EndQuestion = dto.EndQuestion,
                    MaxQuestionsToAttempt = dto.MaxQuestionsToAttempt > 0 ? dto.MaxQuestionsToAttempt : totalQ,
                    CreatedAt = DateTime.UtcNow
                };

                _context.SectionMasters.Add(master);

                // Auto-generate or save provided QuestionMasters for this section
                var initialQMs = new List<QuestionMaster>();
                if (dto.Questions != null && dto.Questions.Any())
                {
                    foreach (var q in dto.Questions)
                    {
                        var (resTypeId, resTypeName) = await ResolveQuestionTypeAsync(q.TypeId ?? q.QuestionTypeId, q.Type);
                        initialQMs.Add(new QuestionMaster
                        {
                            BatchId = assignedBatchId,
                            Section = master.Name,
                            Question = string.IsNullOrWhiteSpace(q.QuestionNo) ? "1" : q.QuestionNo.Trim(),
                            Marks = Math.Round(q.Marks, 2, MidpointRounding.AwayFromZero),
                            QuestionTypeId = resTypeId,
                            Group = !string.IsNullOrWhiteSpace(q.OptionalGroupCode) ? q.OptionalGroupCode.Trim() : null,
                            Part = !string.IsNullOrWhiteSpace(q.Part) ? q.Part.Trim() : null,
                            Status = true,
                            CreatedAt = DateTime.UtcNow
                        });
                    }
                }
                else
                {
                    decimal marksPerQ = totalQ > 0 ? Math.Round((decimal)master.TotalMarks / totalQ, 2) : 0;
                    var (defTypeId, defTypeName) = await ResolveQuestionTypeAsync(null, "MCQ");
                    for (int i = master.StartQuestion; i <= master.EndQuestion; i++)
                    {
                        initialQMs.Add(new QuestionMaster
                        {
                            BatchId        = assignedBatchId,
                            Section        = master.Name,
                            Question       = i.ToString(),
                            Marks          = marksPerQ,
                            QuestionTypeId = defTypeId,
                            Group          = null,
                            Status         = true,
                            CreatedAt      = DateTime.UtcNow
                        });
                    }
                }
                _context.QuestionMasters.AddRange(initialQMs);

                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Section Master created successfully", master, batchId = assignedBatchId });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("Masters/Batch")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<ActionResult> CreateSectionMastersBatch([FromBody] BatchSectionMasterDto dto)
        {
            try
            {
                if (dto == null || dto.Sections == null || !dto.Sections.Any())
                    return BadRequest(new { success = false, message = "At least one section is required" });

                int assignedBatchId = (dto.BatchId.HasValue && dto.BatchId.Value > 0)
                    ? dto.BatchId.Value
                    : (await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0) + 1;

                // Check for duplicates within the submitted list itself
                var duplicateInList = dto.Sections
                    .Where(s => !string.IsNullOrWhiteSpace(s.Name))
                    .GroupBy(m => m.Name.Trim().ToLower())
                    .FirstOrDefault(g => g.Count() > 1);

                if (duplicateInList != null)
                {
                    return BadRequest(new { success = false, message = $"Duplicate section name '{duplicateInList.Key}' found in the submitted batch" });
                }

                // Validate that questions sharing the same Optional Group have identical marks
                foreach (var s in dto.Sections)
                {
                    if (s.Questions != null && s.Questions.Any())
                    {
                        var grouped = s.Questions
                            .Where(q => !string.IsNullOrWhiteSpace(q.OptionalGroupCode))
                            .GroupBy(q => q.OptionalGroupCode.Trim().ToUpper());

                        foreach (var grp in grouped)
                        {
                            var questionAggregates = grp
                                .GroupBy(q => (q.QuestionNo ?? "").Trim().ToUpper())
                                .Select(g => new {
                                    QuestionNo = g.First().QuestionNo,
                                    TotalMarks = Math.Round(g.Sum(x => x.Marks), 2, MidpointRounding.AwayFromZero),
                                    Parts = g.Where(x => !string.IsNullOrWhiteSpace(x.Part) && x.Part != "Part").Select(x => x.Part).ToList()
                                })
                                .ToList();

                            if (questionAggregates.Count > 1)
                            {
                                var first = questionAggregates[0];
                                var second = questionAggregates.FirstOrDefault(x => Math.Abs(x.TotalMarks - first.TotalMarks) > 0.001m);
                                if (second != null)
                                {
                                    var q1Label = first.Parts.Any() ? $"Q{first.QuestionNo} ({string.Join(", ", first.Parts)})" : $"Q{first.QuestionNo}";
                                    var q2Label = second.Parts.Any() ? $"Q{second.QuestionNo} ({string.Join(", ", second.Parts)})" : $"Q{second.QuestionNo}";
                                    return BadRequest(new { 
                                        success = false, 
                                        message = $"Questions in Optional Group '{grp.Key}' in section '{s.Name}' must have the same total marks. {q1Label} has {first.TotalMarks}m, but {q2Label} has {second.TotalMarks}m." 
                                    });
                                }
                            }
                        }
                    }
                }

                // Check if an identical section batch with identical question masters already exists
                var allExistingMasters = await _context.SectionMasters.AsNoTracking().ToListAsync();
                var candidateBatchIds = allExistingMasters
                    .GroupBy(m => m.BatchId)
                    .Where(g => g.Count() == dto.Sections.Count)
                    .Select(g => g.Key)
                    .ToList();

                if (candidateBatchIds.Any())
                {
                    var candidateQMs = await _context.QuestionMasters
                        .AsNoTracking()
                        .Where(qm => candidateBatchIds.Contains(qm.BatchId))
                        .ToListAsync();

                    var allQTypes = await _context.QuestionTypes.AsNoTracking().ToListAsync();

                    foreach (var candidateId in candidateBatchIds)
                    {
                        var bMasters = allExistingMasters.Where(m => m.BatchId == candidateId).OrderBy(m => m.StartQuestion).ToList();
                        var dtoSections = dto.Sections.OrderBy(s => s.StartQuestion).ToList();

                        bool isMatch = true;
                        for (int i = 0; i < bMasters.Count; i++)
                        {
                            var bm = bMasters[i];
                            var ds = dtoSections[i];

                            if (!string.Equals(bm.Name.Trim(), ds.Name.Trim(), StringComparison.OrdinalIgnoreCase))
                            { isMatch = false; break; }
                            if (bm.StartQuestion != ds.StartQuestion || bm.EndQuestion != ds.EndQuestion)
                            { isMatch = false; break; }
                            if (Math.Abs(bm.TotalMarks - ds.TotalMarks) > 0.01m)
                            { isMatch = false; break; }

                            int dsTotalQ = ds.TotalQuestions > 0 ? ds.TotalQuestions : (ds.EndQuestion >= ds.StartQuestion ? ds.EndQuestion - ds.StartQuestion + 1 : 1);
                            if (bm.TotalQuestions != dsTotalQ)
                            { isMatch = false; break; }

                            int dsMaxAttempt = ds.MaxQuestionsToAttempt > 0 ? ds.MaxQuestionsToAttempt : dsTotalQ;
                            if (bm.MaxQuestionsToAttempt != dsMaxAttempt)
                            { isMatch = false; break; }

                            // Compare questions for this section sorted deterministically by (QuestionNo, Part)
                            var bmQuestions = candidateQMs
                                .Where(q => q.BatchId == candidateId && q.Section.Trim().Equals(bm.Name.Trim(), StringComparison.OrdinalIgnoreCase))
                                .OrderBy(q => (q.Question ?? "").Trim().TrimStart('Q', 'q'), StringComparer.OrdinalIgnoreCase)
                                .ThenBy(q => (q.Part ?? "").Trim(), StringComparer.OrdinalIgnoreCase)
                                .ThenBy(q => q.Id)
                                .ToList();
                            var dsQuestions = (ds.Questions ?? new List<QuestionMasterDto>())
                                .OrderBy(q => (q.QuestionNo ?? "").Trim().TrimStart('Q', 'q'), StringComparer.OrdinalIgnoreCase)
                                .ThenBy(q => (q.Part ?? "").Trim(), StringComparer.OrdinalIgnoreCase)
                                .ToList();

                            if (bmQuestions.Count != dsQuestions.Count)
                            { isMatch = false; break; }

                            for (int qIdx = 0; qIdx < bmQuestions.Count; qIdx++)
                            {
                                var bq = bmQuestions[qIdx];
                                var dq = dsQuestions[qIdx];

                                string bqNo = (bq.Question ?? "").Trim().TrimStart('Q', 'q');
                                string dqNo = (dq.QuestionNo ?? "").Trim().TrimStart('Q', 'q');
                                if (!string.Equals(bqNo, dqNo, StringComparison.OrdinalIgnoreCase))
                                { isMatch = false; break; }

                                string bqPart = (bq.Part ?? "").Trim();
                                string dqPart = (dq.Part ?? "").Trim();
                                if (!string.Equals(bqPart, dqPart, StringComparison.OrdinalIgnoreCase))
                                { isMatch = false; break; }

                                if (Math.Abs(bq.Marks - (decimal)dq.Marks) > 0.01m)
                                { isMatch = false; break; }

                                string bqType = bq.Type ?? allQTypes.FirstOrDefault(t => t.QuestionTypeId == bq.QuestionTypeId)?.QuestionTypeName ?? "MCQ";
                                string dqType = dq.Type ?? allQTypes.FirstOrDefault(t => t.QuestionTypeId == (dq.TypeId ?? dq.QuestionTypeId))?.QuestionTypeName ?? "MCQ";
                                if (!string.Equals(bqType.Trim(), dqType.Trim(), StringComparison.OrdinalIgnoreCase))
                                { isMatch = false; break; }

                                bool bqOpt = !string.IsNullOrEmpty(bq.Group);
                                bool dqOpt = dq.IsOptional || !string.IsNullOrEmpty(dq.OptionalGroupCode);
                                if (bqOpt != dqOpt)
                                { isMatch = false; break; }

                                string bqGrp = (bq.Group ?? "").Trim();
                                string dqGrp = (dq.OptionalGroupCode ?? "").Trim();
                                if (string.Equals(bqGrp, $"{bm.Name}-Optional", StringComparison.OrdinalIgnoreCase)) bqGrp = "";
                                if (string.Equals(dqGrp, $"{ds.Name}-Optional", StringComparison.OrdinalIgnoreCase)) dqGrp = "";
                                if (!string.Equals(bqGrp, dqGrp, StringComparison.OrdinalIgnoreCase))
                                { isMatch = false; break; }
                            }

                            if (!isMatch) break;
                        }

                        if (isMatch)
                        {
                            return Conflict(new
                            {
                                success = false,
                                message = $"Same section configuration batch already exists (Batch {candidateId})",
                                existingBatchId = candidateId
                            });
                        }
                    }
                }

                var newMasters = new List<SectionMaster>();

                foreach (var s in dto.Sections)
                {
                    if (string.IsNullOrWhiteSpace(s.Name))
                        return BadRequest(new { success = false, message = "All sections must have a valid name" });

                    var marksError = ValidateSectionMasterMarks(s);
                    if (marksError != null)
                        return BadRequest(new { success = false, message = marksError });

                    // Check for duplicate name within this batch in database
                    var existsInDb = await _context.SectionMasters.AnyAsync(sm => 
                        sm.BatchId == assignedBatchId && sm.Name.ToLower() == s.Name.Trim().ToLower());
                    if (existsInDb)
                        return BadRequest(new { success = false, message = $"Section '{s.Name}' already exists in Batch {assignedBatchId}" });

                    int totalQ = s.TotalQuestions > 0 ? s.TotalQuestions : (s.EndQuestion >= s.StartQuestion ? s.EndQuestion - s.StartQuestion + 1 : 1);

                    newMasters.Add(new SectionMaster
                    {
                        BatchId = assignedBatchId,
                        Name = s.Name.Trim(),
                        Description = s.Description ?? "",
                        TotalQuestions = totalQ,
                        TotalMarks = Math.Round(s.TotalMarks, 2, MidpointRounding.AwayFromZero),
                        StartQuestion = s.StartQuestion,
                        EndQuestion = s.EndQuestion,
                        MaxQuestionsToAttempt = s.MaxQuestionsToAttempt > 0 ? s.MaxQuestionsToAttempt : totalQ,
                        CreatedAt = DateTime.UtcNow
                    });
                }

                _context.SectionMasters.AddRange(newMasters);

                // Auto-generate or save provided QuestionMasters for all sections in this batch
                var (batchDefTypeId, batchDefTypeName) = await ResolveQuestionTypeAsync(null, "MCQ");
                var batchQMs = new List<QuestionMaster>();
                foreach (var nm in newMasters)
                {
                    var matchingSectionDto = dto.Sections.FirstOrDefault(s => s.Name.Trim().Equals(nm.Name, StringComparison.OrdinalIgnoreCase));
                    if (matchingSectionDto?.Questions != null && matchingSectionDto.Questions.Any())
                    {
                        foreach (var q in matchingSectionDto.Questions)
                        {
                            var (resTypeId, resTypeName) = await ResolveQuestionTypeAsync(q.TypeId ?? q.QuestionTypeId, q.Type);
                            batchQMs.Add(new QuestionMaster
                            {
                                BatchId = assignedBatchId,
                                Section = nm.Name,
                                Question = string.IsNullOrWhiteSpace(q.QuestionNo) ? "1" : q.QuestionNo.Trim(),
                                Marks = Math.Round(q.Marks, 2, MidpointRounding.AwayFromZero),
                                QuestionTypeId = resTypeId,
                                Group = !string.IsNullOrWhiteSpace(q.OptionalGroupCode) ? q.OptionalGroupCode.Trim() : null,
                                Part = !string.IsNullOrWhiteSpace(q.Part) ? q.Part.Trim() : null,
                                Status = true,
                                CreatedAt = DateTime.UtcNow
                            });
                        }
                    }
                    else
                    {
                        decimal qMarks = nm.TotalQuestions > 0 ? Math.Round((decimal)nm.TotalMarks / nm.TotalQuestions, 2) : 0;
                        for (int i = nm.StartQuestion; i <= nm.EndQuestion; i++)
                        {
                            batchQMs.Add(new QuestionMaster
                            {
                                BatchId        = assignedBatchId,
                                Section        = nm.Name,
                                Question       = i.ToString(),
                                Marks          = qMarks,
                                QuestionTypeId = batchDefTypeId,
                                Group          = null,
                                Status         = true,
                                CreatedAt      = DateTime.UtcNow
                            });
                        }
                    }
                }
                _context.QuestionMasters.AddRange(batchQMs);

                await _context.SaveChangesAsync();

                return Ok(new { 
                    success = true, 
                    message = $"Successfully created {newMasters.Count} section(s) for Batch {assignedBatchId}",
                    batchId = assignedBatchId,
                    sections = newMasters
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("Masters/{id}")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> UpdateSectionMaster(int id, [FromBody] SectionMasterDto dto)
        {
            try
            {
                var master = await _context.SectionMasters.FindAsync(id);
                if (master == null)
                    return NotFound(new { success = false, message = "Section Master not found" });

                if (string.IsNullOrWhiteSpace(dto.Name))
                    return BadRequest(new { success = false, message = "Section name is required" });

                int targetBatchId = dto.BatchId > 0 ? dto.BatchId : master.BatchId;
                var duplicate = await _context.SectionMasters.AnyAsync(sm => sm.Id != id && sm.BatchId == targetBatchId && sm.Name.ToLower() == dto.Name.Trim().ToLower());
                if (duplicate)
                    return BadRequest(new { success = false, message = $"Another section master with name '{dto.Name}' already exists in Batch {targetBatchId}" });

                int totalQ = dto.TotalQuestions > 0 ? dto.TotalQuestions : (dto.EndQuestion >= dto.StartQuestion ? dto.EndQuestion - dto.StartQuestion + 1 : 1);

                string oldSectionName = master.Name;
                int oldBatchId = master.BatchId;

                if (dto.BatchId > 0) { master.BatchId = dto.BatchId; }
                master.Name = dto.Name.Trim();
                master.Description = dto.Description ?? "";
                master.TotalQuestions = totalQ;
                master.TotalMarks = Math.Round(dto.TotalMarks, 2, MidpointRounding.AwayFromZero);
                master.StartQuestion = dto.StartQuestion;
                master.EndQuestion = dto.EndQuestion;
                master.MaxQuestionsToAttempt = dto.MaxQuestionsToAttempt > 0 ? dto.MaxQuestionsToAttempt : totalQ;

                _context.SectionMasters.Update(master);

                // If section name or batch changed, update existing QuestionMasters
                var existingQMs = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == oldBatchId && qm.Section == oldSectionName)
                    .ToListAsync();

                foreach (var qm in existingQMs)
                {
                    qm.BatchId = master.BatchId;
                    qm.Section = master.Name;
                }

                if (dto.Questions != null && dto.Questions.Any())
                {
                    var submittedQNos = dto.Questions
                        .Select(q => (q.QuestionNo ?? "").Trim())
                        .Where(no => !string.IsNullOrEmpty(no))
                        .ToHashSet(StringComparer.OrdinalIgnoreCase);

                    foreach (var qDto in dto.Questions)
                    {
                        string qNo = (qDto.QuestionNo ?? "").Trim();
                        if (string.IsNullOrEmpty(qNo)) continue;

                        var (resolvedTypeId, resolvedTypeName) = await ResolveQuestionTypeAsync(qDto.TypeId ?? qDto.QuestionTypeId, qDto.Type);

                        QuestionMaster? targetQm = null;
                        if (qDto.Id.HasValue && qDto.Id.Value > 0)
                        {
                            targetQm = existingQMs.FirstOrDefault(q => q.Id == qDto.Id.Value);
                        }
                        if (targetQm == null)
                        {
                            targetQm = existingQMs.FirstOrDefault(q => q.Question.Equals(qNo, StringComparison.OrdinalIgnoreCase));
                        }

                        if (targetQm != null)
                        {
                            targetQm.Question = qNo;
                            targetQm.Marks = Math.Round(qDto.Marks, 2, MidpointRounding.AwayFromZero);
                            targetQm.QuestionTypeId = resolvedTypeId;
                            targetQm.Group = !string.IsNullOrWhiteSpace(qDto.OptionalGroupCode) ? qDto.OptionalGroupCode.Trim() : null;
                            targetQm.Part = !string.IsNullOrWhiteSpace(qDto.Part) ? qDto.Part.Trim() : null;
                            _context.QuestionMasters.Update(targetQm);
                        }
                        else
                        {
                            var newQm = new QuestionMaster
                            {
                                BatchId = master.BatchId,
                                Section = master.Name,
                                Question = qNo,
                                Marks = Math.Round(qDto.Marks, 2, MidpointRounding.AwayFromZero),
                                QuestionTypeId = resolvedTypeId,
                                Group = !string.IsNullOrWhiteSpace(qDto.OptionalGroupCode) ? qDto.OptionalGroupCode.Trim() : null,
                                Part = !string.IsNullOrWhiteSpace(qDto.Part) ? qDto.Part.Trim() : null,
                                Status = true,
                                CreatedAt = DateTime.UtcNow
                            };
                            _context.QuestionMasters.Add(newQm);
                            existingQMs.Add(newQm);
                        }
                    }

                    // Remove orphaned questions if question range shrunk
                    var orphanedQMs = existingQMs.Where(q => !submittedQNos.Contains((q.Question ?? "").Trim())).ToList();
                    if (orphanedQMs.Any())
                    {
                        _context.QuestionMasters.RemoveRange(orphanedQMs);
                    }
                }

                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Section Master updated successfully", master });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("Masters/Batch/{batchId}")]
        [HttpPut("Masters/Batch")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> UpdateSectionMastersBatch([FromRoute] int? batchId, [FromBody] BatchSectionMasterDto dto)
        {
            try
            {
                int targetBatchId = (batchId.HasValue && batchId.Value > 0)
                    ? batchId.Value
                    : (dto.BatchId.HasValue && dto.BatchId.Value > 0 ? dto.BatchId.Value : 0);

                if (targetBatchId <= 0)
                    return BadRequest(new { success = false, message = "Valid Batch ID is required" });

                if (dto == null || dto.Sections == null || !dto.Sections.Any())
                    return BadRequest(new { success = false, message = "At least one section is required" });

                // Check for duplicate names in submitted sections
                var duplicateInList = dto.Sections
                    .Where(s => !string.IsNullOrWhiteSpace(s.Name))
                    .GroupBy(s => s.Name.Trim().ToLower())
                    .FirstOrDefault(g => g.Count() > 1);

                if (duplicateInList != null)
                    return BadRequest(new { success = false, message = $"Duplicate section name '{duplicateInList.Key}' found in the submitted batch" });

                // Validate that questions sharing the same Optional Group have identical marks
                foreach (var s in dto.Sections)
                {
                    if (s.Questions != null && s.Questions.Any())
                    {
                        var grouped = s.Questions
                            .Where(q => !string.IsNullOrWhiteSpace(q.OptionalGroupCode))
                            .GroupBy(q => q.OptionalGroupCode.Trim().ToUpper());

                        foreach (var grp in grouped)
                        {
                            var questionAggregates = grp
                                .GroupBy(q => (q.QuestionNo ?? "").Trim().ToUpper())
                                .Select(g => new {
                                    QuestionNo = g.First().QuestionNo,
                                    TotalMarks = Math.Round(g.Sum(x => x.Marks), 2, MidpointRounding.AwayFromZero),
                                    Parts = g.Where(x => !string.IsNullOrWhiteSpace(x.Part) && x.Part != "Part").Select(x => x.Part).ToList()
                                })
                                .ToList();

                            if (questionAggregates.Count > 1)
                            {
                                var first = questionAggregates[0];
                                var second = questionAggregates.FirstOrDefault(x => Math.Abs(x.TotalMarks - first.TotalMarks) > 0.001m);
                                if (second != null)
                                {
                                    var q1Label = first.Parts.Any() ? $"Q{first.QuestionNo} ({string.Join(", ", first.Parts)})" : $"Q{first.QuestionNo}";
                                    var q2Label = second.Parts.Any() ? $"Q{second.QuestionNo} ({string.Join(", ", second.Parts)})" : $"Q{second.QuestionNo}";
                                    return BadRequest(new { 
                                        success = false, 
                                        message = $"Questions in Optional Group '{grp.Key}' in section '{s.Name}' must have the same total marks. {q1Label} has {first.TotalMarks}m, but {q2Label} has {second.TotalMarks}m." 
                                    });
                                }
                            }
                        }
                    }
                }

                var existingMasters = await _context.SectionMasters
                    .Where(sm => sm.BatchId == targetBatchId)
                    .ToListAsync();

                var existingQMs = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == targetBatchId)
                    .ToListAsync();

                // 1. Process explicit deletions
                if (dto.DeletedSectionIds != null && dto.DeletedSectionIds.Any())
                {
                    foreach (var delId in dto.DeletedSectionIds)
                    {
                        var delMaster = existingMasters.FirstOrDefault(m => m.Id == delId);
                        if (delMaster != null)
                        {
                            var delQMs = existingQMs.Where(q => q.Section == delMaster.Name).ToList();
                            if (delQMs.Any())
                            {
                                _context.QuestionMasters.RemoveRange(delQMs);
                                existingQMs.RemoveAll(q => q.Section == delMaster.Name);
                            }
                            _context.SectionMasters.Remove(delMaster);
                            existingMasters.Remove(delMaster);
                        }
                    }
                }

                // 2. Process upsert of sections
                foreach (var s in dto.Sections)
                {
                    if (string.IsNullOrWhiteSpace(s.Name))
                        return BadRequest(new { success = false, message = "All sections must have a valid name" });

                    var marksError = ValidateSectionMasterMarks(s);
                    if (marksError != null)
                        return BadRequest(new { success = false, message = marksError });

                    int totalQ = s.TotalQuestions > 0 ? s.TotalQuestions : (s.EndQuestion >= s.StartQuestion ? s.EndQuestion - s.StartQuestion + 1 : 1);
                    decimal totalMarks = Math.Round(s.TotalMarks, 2, MidpointRounding.AwayFromZero);
                    int maxAttempts = s.MaxQuestionsToAttempt > 0 ? s.MaxQuestionsToAttempt : totalQ;

                    SectionMaster? smTarget = null;
                    if (s.Id > 0)
                    {
                        smTarget = existingMasters.FirstOrDefault(m => m.Id == s.Id);
                    }
                    if (smTarget == null)
                    {
                        smTarget = existingMasters.FirstOrDefault(m => m.Name.Equals(s.Name.Trim(), StringComparison.OrdinalIgnoreCase));
                    }

                    string? oldSectionName = smTarget?.Name;

                    if (smTarget != null)
                    {
                        smTarget.Name = s.Name.Trim();
                        smTarget.Description = s.Description ?? "";
                        smTarget.TotalQuestions = totalQ;
                        smTarget.TotalMarks = totalMarks;
                        smTarget.StartQuestion = s.StartQuestion;
                        smTarget.EndQuestion = s.EndQuestion;
                        smTarget.MaxQuestionsToAttempt = maxAttempts;
                        _context.SectionMasters.Update(smTarget);
                    }
                    else
                    {
                        smTarget = new SectionMaster
                        {
                            BatchId = targetBatchId,
                            Name = s.Name.Trim(),
                            Description = s.Description ?? "",
                            TotalQuestions = totalQ,
                            TotalMarks = totalMarks,
                            StartQuestion = s.StartQuestion,
                            EndQuestion = s.EndQuestion,
                            MaxQuestionsToAttempt = maxAttempts,
                            CreatedAt = DateTime.UtcNow
                        };
                        _context.SectionMasters.Add(smTarget);
                        existingMasters.Add(smTarget);
                    }

                    // Sync questions
                    var sectionQMs = existingQMs.Where(q => q.Section == (oldSectionName ?? smTarget.Name)).ToList();
                    if (!string.IsNullOrEmpty(oldSectionName) && !oldSectionName.Equals(smTarget.Name, StringComparison.OrdinalIgnoreCase))
                    {
                        foreach (var q in sectionQMs)
                        {
                            q.Section = smTarget.Name;
                        }
                    }

                    if (s.Questions != null && s.Questions.Any())
                    {
                        var submittedQNos = s.Questions
                            .Select(q => (q.QuestionNo ?? "").Trim())
                            .Where(no => !string.IsNullOrEmpty(no))
                            .ToHashSet(StringComparer.OrdinalIgnoreCase);

                        foreach (var qDto in s.Questions)
                        {
                            string qNo = (qDto.QuestionNo ?? "").Trim();
                            if (string.IsNullOrEmpty(qNo)) continue;

                            var (resolvedTypeId, resolvedTypeName) = await ResolveQuestionTypeAsync(qDto.TypeId ?? qDto.QuestionTypeId, qDto.Type);

                            QuestionMaster? targetQm = null;
                            if (qDto.Id.HasValue && qDto.Id.Value > 0)
                            {
                                targetQm = sectionQMs.FirstOrDefault(q => q.Id == qDto.Id.Value);
                            }
                            if (targetQm == null)
                            {
                                targetQm = sectionQMs.FirstOrDefault(q => q.Question.Equals(qNo, StringComparison.OrdinalIgnoreCase));
                            }

                            if (targetQm != null)
                            {
                                targetQm.Question = qNo;
                                targetQm.Marks = Math.Round(qDto.Marks, 2, MidpointRounding.AwayFromZero);
                                targetQm.QuestionTypeId = resolvedTypeId;
                                targetQm.Group = !string.IsNullOrWhiteSpace(qDto.OptionalGroupCode) ? qDto.OptionalGroupCode.Trim() : null;
                                targetQm.Part = !string.IsNullOrWhiteSpace(qDto.Part) ? qDto.Part.Trim() : null;
                                _context.QuestionMasters.Update(targetQm);
                            }
                            else
                            {
                                var newQm = new QuestionMaster
                                {
                                    BatchId = targetBatchId,
                                    Section = smTarget.Name,
                                    Question = qNo,
                                    Marks = Math.Round(qDto.Marks, 2, MidpointRounding.AwayFromZero),
                                    QuestionTypeId = resolvedTypeId,
                                    Group = !string.IsNullOrWhiteSpace(qDto.OptionalGroupCode) ? qDto.OptionalGroupCode.Trim() : null,
                                    Part = !string.IsNullOrWhiteSpace(qDto.Part) ? qDto.Part.Trim() : null,
                                    Status = true,
                                    CreatedAt = DateTime.UtcNow
                                };
                                _context.QuestionMasters.Add(newQm);
                                sectionQMs.Add(newQm);
                                existingQMs.Add(newQm);
                            }
                        }

                        // Remove orphaned questions outside submitted list
                        var orphanedQMs = sectionQMs.Where(q => !submittedQNos.Contains((q.Question ?? "").Trim())).ToList();
                        if (orphanedQMs.Any())
                        {
                            _context.QuestionMasters.RemoveRange(orphanedQMs);
                            existingQMs.RemoveAll(q => orphanedQMs.Contains(q));
                        }
                    }
                    else
                    {
                        // Auto-generate if no questions exist
                        decimal defaultMarksPerQ = totalQ > 0 ? Math.Round((decimal)totalMarks / totalQ, 2) : 0;
                        var (defTypeId, defTypeName) = await ResolveQuestionTypeAsync(null, "MCQ");
                        var currentQMap = sectionQMs.ToDictionary(q => q.Question.Trim(), StringComparer.OrdinalIgnoreCase);

                        for (int i = s.StartQuestion; i <= s.EndQuestion; i++)
                        {
                            string iStr = i.ToString();
                            if (!currentQMap.ContainsKey(iStr))
                            {
                                var newQm = new QuestionMaster
                                {
                                    BatchId = targetBatchId,
                                    Section = smTarget.Name,
                                    Question = iStr,
                                    Marks = defaultMarksPerQ,
                                    QuestionTypeId = defTypeId,
                                    Group = null,
                                    Status = true,
                                    CreatedAt = DateTime.UtcNow
                                };
                                _context.QuestionMasters.Add(newQm);
                                existingQMs.Add(newQm);
                            }
                        }
                    }
                }

                await _context.SaveChangesAsync();

                return Ok(new { 
                    success = true, 
                    message = $"Batch {targetBatchId} updated successfully", 
                    batchId = targetBatchId 
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = ex.Message });
            }
        }

        [HttpDelete("Masters/{id}")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> DeleteSectionMaster(int id)
        {
            try
            {
                var master = await _context.SectionMasters.FindAsync(id);
                if (master == null)
                    return NotFound(new { success = false, message = "Section Master not found" });

                var relatedQMs = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == master.BatchId && qm.Section == master.Name)
                    .ToListAsync();
                if (relatedQMs.Any())
                {
                    _context.QuestionMasters.RemoveRange(relatedQMs);
                }

                _context.SectionMasters.Remove(master);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Section Master deleted successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<Section>>> GetSections([FromQuery] int? paperId = null)
        {
            try
            {
                var query = _context.Sections.AsQueryable();

                if (paperId.HasValue)
                    query = query.Where(s => s.PaperId == paperId.Value);

                var sections = await query
                    .Include(s => s.Paper)
                    .Include(s => s.Questions)
                    .OrderBy(s => s.Id)
                    .ToListAsync();

                return Ok(sections);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<Section>> GetSection(int id)
        {
            try
            {
                var section = await _context.Sections
                    .Include(s => s.Paper)
                    .Include(s => s.Questions)
                    .FirstOrDefaultAsync(s => s.Id == id);

                if (section == null)
                    return NotFound(new { success = false, message = "Section not found" });

                return Ok(section);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<ActionResult<Section>> CreateSection([FromBody] SectionDto sectionDto)
        {
            try
            {
                if (string.IsNullOrEmpty(sectionDto.Name))
                    return BadRequest(new { success = false, message = "Section name is required" });

                if (sectionDto.PaperId <= 0)
                    return BadRequest(new { success = false, message = "Paper ID is required" });

                // Verify paper exists
                var paper = await _context.Papers.FindAsync(sectionDto.PaperId);
                if (paper == null)
                    return BadRequest(new { success = false, message = "Paper not found" });

                // Validate start and end question
                // Calculate total questions from range or list (distinct questions, so subparts 11a, 11b count as 1 question)
                int distinctQuestions = sectionDto.Questions != null && sectionDto.Questions.Count > 0
                    ? sectionDto.Questions.Select(q => q.QuestionNo?.Trim()).Where(q => !string.IsNullOrEmpty(q)).Distinct(StringComparer.OrdinalIgnoreCase).Count()
                    : 0;
                int calculatedTotalQuestions = distinctQuestions > 0
                    ? distinctQuestions
                    : (sectionDto.Questions != null && sectionDto.Questions.Count > 0
                        ? sectionDto.Questions.Count
                        : (sectionDto.EndQuestion >= sectionDto.StartQuestion ? sectionDto.EndQuestion - sectionDto.StartQuestion + 1 : 0));
                
                if (sectionDto.TotalQuestions <= 0)
                {
                    sectionDto.TotalQuestions = calculatedTotalQuestions;
                }

                // Validate questions in the same Optional Group have identical total marks per question number
                if (sectionDto.Questions != null && sectionDto.Questions.Any())
                {
                    var grouped = sectionDto.Questions
                        .Where(q => !string.IsNullOrWhiteSpace(q.OptionalGroupCode))
                        .GroupBy(q => q.OptionalGroupCode.Trim().ToUpper());

                    foreach (var grp in grouped)
                    {
                        var questionAggregates = grp
                            .GroupBy(q => (q.QuestionNo ?? "").Trim().ToUpper())
                            .Select(g => new {
                                QuestionNo = g.First().QuestionNo,
                                TotalMarks = Math.Round(g.Sum(x => x.Marks), 2, MidpointRounding.AwayFromZero),
                                Parts = g.Where(x => !string.IsNullOrWhiteSpace(x.Part) && x.Part != "Part").Select(x => x.Part).ToList()
                            })
                            .ToList();

                        if (questionAggregates.Count > 1)
                        {
                            var first = questionAggregates[0];
                            var second = questionAggregates.FirstOrDefault(x => Math.Abs(x.TotalMarks - first.TotalMarks) > 0.001m);
                            if (second != null)
                            {
                                var q1Label = first.Parts.Any() ? $"Q{first.QuestionNo} ({string.Join(", ", first.Parts)})" : $"Q{first.QuestionNo}";
                                var q2Label = second.Parts.Any() ? $"Q{second.QuestionNo} ({string.Join(", ", second.Parts)})" : $"Q{second.QuestionNo}";
                                return BadRequest(new { 
                                    success = false, 
                                    message = $"Questions in Optional Group '{grp.Key}' in section '{sectionDto.Name}' must have the same total marks. {q1Label} has {first.TotalMarks}m, but {q2Label} has {second.TotalMarks}m." 
                                });
                            }
                        }
                    }
                }

                // 1. Resolve BatchId for this paper:
                int finalBatchId = sectionDto.BatchId > 0 ? sectionDto.BatchId : 0;

                if (finalBatchId <= 0)
                {
                    // Check if paper already has existing sections
                    finalBatchId = await _context.Sections
                        .Where(s => s.PaperId == sectionDto.PaperId && s.BatchId > 0)
                        .OrderBy(s => s.Id)
                        .Select(s => s.BatchId)
                        .FirstOrDefaultAsync();
                }

                if (finalBatchId <= 0)
                {
                    // Check ProjectPapers for the same paper
                    finalBatchId = await _context.ProjectPapers
                        .Where(pp => pp.PaperId == sectionDto.PaperId && pp.BatchId.HasValue && pp.BatchId.Value > 0)
                        .Select(pp => pp.BatchId!.Value)
                        .FirstOrDefaultAsync();
                }

                if (finalBatchId <= 0)
                {
                    var maxSm = await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0;
                    var maxQm = await _context.QuestionMasters.MaxAsync(qm => (int?)qm.BatchId) ?? 0;
                    finalBatchId = Math.Max(maxSm, maxQm) + 1;
                }

                if (finalBatchId <= 0) finalBatchId = 1;

                // Link ProjectPapers and update Paper
                await _context.ProjectPapers
                    .Where(pp => pp.PaperId == sectionDto.PaperId)
                    .ExecuteUpdateAsync(setter => setter
                        .SetProperty(p => p.BatchId, finalBatchId)
                        .SetProperty(p => p.IsSectionConfigured, true)
                        .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                await SyncScriptsBatchIdForPaperAsync(sectionDto.PaperId, null, finalBatchId);

                await _context.Papers
                    .Where(p => p.PaperId == sectionDto.PaperId)
                    .ExecuteUpdateAsync(setter => setter
                        .SetProperty(p => p.BatchId, finalBatchId)
                        .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                // 2. Handle SectionMaster for this batch and section name
                var masterName = sectionDto.Name.Trim();
                var master = await _context.SectionMasters
                    .FirstOrDefaultAsync(sm => sm.BatchId == finalBatchId && sm.Name.ToLower() == masterName.ToLower());
                if (master == null)
                {
                    master = new SectionMaster
                    {
                        BatchId = finalBatchId,
                        Name = masterName,
                        Description = sectionDto.Description,
                        TotalQuestions = sectionDto.TotalQuestions,
                        TotalMarks = Math.Round(sectionDto.TotalMarks, 2, MidpointRounding.AwayFromZero),
                        StartQuestion = sectionDto.StartQuestion,
                        EndQuestion = sectionDto.EndQuestion,
                        MaxQuestionsToAttempt = sectionDto.MaxQuestionsToAttempt,
                        CreatedAt = DateTime.UtcNow
                    };
                    _context.SectionMasters.Add(master);
                }
                else
                {
                    master.Description = sectionDto.Description;
                    master.TotalQuestions = sectionDto.TotalQuestions;
                    master.TotalMarks = Math.Round(sectionDto.TotalMarks, 2, MidpointRounding.AwayFromZero);
                    master.StartQuestion = sectionDto.StartQuestion;
                    master.EndQuestion = sectionDto.EndQuestion;
                    master.MaxQuestionsToAttempt = sectionDto.MaxQuestionsToAttempt;
                    _context.SectionMasters.Update(master);
                }
                await _context.SaveChangesAsync();

                var section = new Section
                {
                    PaperId = sectionDto.PaperId,
                    BatchId = finalBatchId,
                    Name = sectionDto.Name,
                    Description = sectionDto.Description,
                    TotalQuestions = sectionDto.TotalQuestions,
                    TotalMarks = Math.Round(sectionDto.TotalMarks, 2, MidpointRounding.AwayFromZero),
                    StartQuestion = sectionDto.StartQuestion,
                    EndQuestion = sectionDto.EndQuestion,
                    MaxQuestionsToAttempt = sectionDto.MaxQuestionsToAttempt,
                    CreatedAt = DateTime.UtcNow
                };

                _context.Sections.Add(section);
                await _context.SaveChangesAsync();

                // Save questions from UI (if provided) or auto-create them
                var questions = new List<Question>();

                if (sectionDto.Questions != null && sectionDto.Questions.Count > 0)
                {
                    // Use questions from UI
                    foreach (var questionDto in sectionDto.Questions)
                    {
                        var (qTypeId, qTypeName) = await ResolveQuestionTypeAsync(questionDto.TypeId, questionDto.Type);

                        var question = new Question
                        {
                            SectionId = section.Id,
                            QuestionNo = questionDto.QuestionNo,
                            Marks = Math.Round(questionDto.Marks, 2, MidpointRounding.AwayFromZero),
                            TypeId = qTypeId,
                            Type = qTypeName,
                            IsOptional = questionDto.IsOptional,
                            OptionalGroupCode = questionDto.OptionalGroupCode,
                            Part = questionDto.Part,
                            CreatedAt = DateTime.UtcNow
                        };
                        questions.Add(question);
                    }
                }
                else
                {
                    // Auto-create questions with default values (fallback)
                    decimal marksPerQuestion = sectionDto.TotalQuestions > 0 ? Math.Round((decimal)sectionDto.TotalMarks / sectionDto.TotalQuestions, 2, MidpointRounding.AwayFromZero) : 0;

                    for (int i = sectionDto.StartQuestion; i <= sectionDto.EndQuestion; i++)
                    {
                        var (defTypeId, defTypeName) = await ResolveQuestionTypeAsync(null, "MCQ");
                        var question = new Question
                        {
                            SectionId = section.Id,
                            QuestionNo = i.ToString(),
                            Marks = marksPerQuestion,
                            TypeId = defTypeId,
                            Type = defTypeName,
                            IsOptional = false,
                            CreatedAt = DateTime.UtcNow
                        };
                        questions.Add(question);
                    }
                }

                // -- Sync to QuestionMasters ----------------------------------
                // Remove any existing QuestionMaster rows for this batch+section
                // then re-insert so the master stays in sync.
                var existingQMs = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == finalBatchId && qm.Section == section.Name)
                    .ToListAsync();
                if (existingQMs.Any())
                    _context.QuestionMasters.RemoveRange(existingQMs);

                var (syncDefTypeId, _) = await ResolveQuestionTypeAsync(null, "MCQ");
                var questionMasters = questions.Select(q => new QuestionMaster
                {
                    BatchId        = finalBatchId,
                    Section        = section.Name,
                    Question       = q.QuestionNo,
                    Marks          = q.Marks,
                    QuestionTypeId = q.TypeId ?? syncDefTypeId,
                    Group          = !string.IsNullOrWhiteSpace(q.OptionalGroupCode) ? q.OptionalGroupCode.Trim() : null,
                    Part           = !string.IsNullOrWhiteSpace(q.Part) ? q.Part.Trim() : null,
                    Status         = true,
                    CreatedAt      = DateTime.UtcNow
                }).ToList();
                _context.QuestionMasters.AddRange(questionMasters);
                await _context.SaveChangesAsync();
                // -------------------------------------------------------------

                return CreatedAtAction(nameof(GetSection), new { id = section.Id }, section);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("{id}")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> UpdateSection(int id, [FromBody] SectionDto sectionDto)
        {
            try
            {
                var section = await _context.Sections.FindAsync(id);
                if (section == null)
                    return NotFound(new { success = false, message = "Section not found" });

                // Validate questions in the same Optional Group have identical total marks per question number
                if (sectionDto.Questions != null && sectionDto.Questions.Any())
                {
                    var grouped = sectionDto.Questions
                        .Where(q => !string.IsNullOrWhiteSpace(q.OptionalGroupCode))
                        .GroupBy(q => q.OptionalGroupCode.Trim().ToUpper());

                    foreach (var grp in grouped)
                    {
                        var questionAggregates = grp
                            .GroupBy(q => (q.QuestionNo ?? "").Trim().ToUpper())
                            .Select(g => new {
                                QuestionNo = g.First().QuestionNo,
                                TotalMarks = Math.Round(g.Sum(x => x.Marks), 2, MidpointRounding.AwayFromZero),
                                Parts = g.Where(x => !string.IsNullOrWhiteSpace(x.Part) && x.Part != "Part").Select(x => x.Part).ToList()
                            })
                            .ToList();

                        if (questionAggregates.Count > 1)
                        {
                            var first = questionAggregates[0];
                            var second = questionAggregates.FirstOrDefault(x => Math.Abs(x.TotalMarks - first.TotalMarks) > 0.001m);
                            if (second != null)
                            {
                                var q1Label = first.Parts.Any() ? $"Q{first.QuestionNo} ({string.Join(", ", first.Parts)})" : $"Q{first.QuestionNo}";
                                var q2Label = second.Parts.Any() ? $"Q{second.QuestionNo} ({string.Join(", ", second.Parts)})" : $"Q{second.QuestionNo}";
                                return BadRequest(new { 
                                    success = false, 
                                    message = $"Questions in Optional Group '{grp.Key}' in section '{sectionDto.Name}' must have the same total marks. {q1Label} has {first.TotalMarks}m, but {q2Label} has {second.TotalMarks}m." 
                                });
                            }
                        }
                    }
                }

                // When editing and batchId is 0, create a new batch for this paper
                // This ensures edits don't affect other papers using the same batch
                int newBatchId = section.BatchId;
                if (sectionDto.BatchId == 0)
                {
                    // Generate new batch ID (max existing batch + 1)
                    newBatchId = await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0;
                    newBatchId = newBatchId + 1;
                    section.BatchId = newBatchId;
                }
                else if (sectionDto.BatchId > 0)
                {
                    section.BatchId = sectionDto.BatchId;
                }
                else
                {
                    if (section.BatchId <= 0) section.BatchId = 1;
                }

                section.Name = sectionDto.Name.Trim();
                section.Description = sectionDto.Description;
                int distinctUpdateQ = sectionDto.Questions != null && sectionDto.Questions.Count > 0
                    ? sectionDto.Questions.Select(q => q.QuestionNo?.Trim()).Where(q => !string.IsNullOrEmpty(q)).Distinct(StringComparer.OrdinalIgnoreCase).Count()
                    : 0;
                section.TotalQuestions = sectionDto.TotalQuestions > 0 
                    ? sectionDto.TotalQuestions 
                    : (distinctUpdateQ > 0 ? distinctUpdateQ : section.TotalQuestions);
                section.TotalMarks = Math.Round(sectionDto.TotalMarks, 2, MidpointRounding.AwayFromZero);
                section.StartQuestion = sectionDto.StartQuestion;
                section.EndQuestion = sectionDto.EndQuestion;
                section.MaxQuestionsToAttempt = sectionDto.MaxQuestionsToAttempt;

                _context.Sections.Update(section);
                await _context.SaveChangesAsync();

                // Also ensure Paper and ProjectPapers reflect this section's BatchId
                if (section.PaperId > 0 && section.BatchId > 0)
                {
                    await _context.Papers
                        .Where(p => p.PaperId == section.PaperId)
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, section.BatchId)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await _context.ProjectPapers
                        .Where(pp => pp.PaperId == section.PaperId)
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, section.BatchId)
                            .SetProperty(p => p.IsSectionConfigured, true)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await SyncScriptsBatchIdForPaperAsync(section.PaperId, null, section.BatchId);
                }

                // Handle SectionMaster updates
                var masterName = section.Name.Trim();
                var master = await _context.SectionMasters
                    .FirstOrDefaultAsync(sm => sm.BatchId == section.BatchId && sm.Name.ToLower() == masterName.ToLower());
                if (master != null)
                {
                    master.Description = section.Description ?? "";
                    master.TotalQuestions = section.TotalQuestions;
                    master.TotalMarks = section.TotalMarks;
                    master.StartQuestion = section.StartQuestion;
                    master.EndQuestion = section.EndQuestion;
                    master.MaxQuestionsToAttempt = section.MaxQuestionsToAttempt;
                    _context.SectionMasters.Update(master);
                }
                else
                {
                    master = new SectionMaster
                    {
                        BatchId = section.BatchId,
                        Name = masterName,
                        Description = section.Description ?? "",
                        TotalQuestions = section.TotalQuestions,
                        TotalMarks = section.TotalMarks,
                        StartQuestion = section.StartQuestion,
                        EndQuestion = section.EndQuestion,
                        MaxQuestionsToAttempt = section.MaxQuestionsToAttempt,
                        CreatedAt = DateTime.UtcNow
                    };
                    _context.SectionMasters.Add(master);
                }
                await _context.SaveChangesAsync();

                // Sync to QuestionMaster directly
                var existingQMs = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == section.BatchId && qm.Section == section.Name)
                    .ToListAsync();
                if (existingQMs.Any())
                {
                    _context.QuestionMasters.RemoveRange(existingQMs);
                }

                if (sectionDto.Questions != null && sectionDto.Questions.Count > 0)
                {
                    var qmList = new List<QuestionMaster>();
                    foreach (var q in sectionDto.Questions)
                    {
                        var (resolvedQTypeId, resolvedQTypeName) = await ResolveQuestionTypeAsync(q.TypeId ?? q.QuestionTypeId, q.Type);
                        qmList.Add(new QuestionMaster
                        {
                            BatchId        = section.BatchId,
                            Section        = section.Name,
                            Question       = q.QuestionNo,
                            Marks          = Math.Round(q.Marks, 2, MidpointRounding.AwayFromZero),
                            QuestionTypeId = resolvedQTypeId,
                            Group          = !string.IsNullOrWhiteSpace(q.OptionalGroupCode) ? q.OptionalGroupCode.Trim() : null,
                            Part           = !string.IsNullOrWhiteSpace(q.Part) ? q.Part.Trim() : null,
                            Status         = true,
                            CreatedAt      = DateTime.UtcNow
                        });
                    }

                    _context.QuestionMasters.AddRange(qmList);
                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = "Section updated successfully", batchId = section.BatchId });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpDelete("{id}")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> DeleteSection(int id)
        {
            try
            {
                var section = await _context.Sections.FindAsync(id);
                if (section == null)
                    return NotFound(new { success = false, message = "Section not found" });

                var secBatchId = section.BatchId;
                var secName = section.Name;

                _context.Sections.Remove(section);

                // Clean up QuestionMaster rows for this section
                var qmsToRemove = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == secBatchId && qm.Section == secName)
                    .ToListAsync();
                if (qmsToRemove.Any())
                {
                    _context.QuestionMasters.RemoveRange(qmsToRemove);
                }

                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Section deleted successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("bulk-create")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> BulkCreateSections([FromBody] BulkSectionDto request)
        {
            try
            {
                if (request.PaperIds == null || !request.PaperIds.Any())
                    return BadRequest(new { success = false, message = "At least one Paper ID is required" });

                if (string.IsNullOrEmpty(request.SectionDetails.Name))
                    return BadRequest(new { success = false, message = "Section name is required" });

                var createdSections = new List<Section>();

                foreach (var paperId in request.PaperIds)
                {
                    // Check if paper exists
                    var paper = await _context.Papers.FindAsync(paperId);
                    if (paper == null) continue;

                    int calculatedTotalQuestions = request.SectionDetails.Questions != null && request.SectionDetails.Questions.Count > 0
                        ? request.SectionDetails.Questions.Count
                        : (request.SectionDetails.EndQuestion >= request.SectionDetails.StartQuestion ? request.SectionDetails.EndQuestion - request.SectionDetails.StartQuestion + 1 : 0);

                    // Handle SectionMaster
                    var masterName = request.SectionDetails.Name.Trim();
                    var master = await _context.SectionMasters.FirstOrDefaultAsync(sm => sm.Name == masterName);
                    if (master == null)
                    {
                        int nextBatchId = request.SectionDetails.BatchId > 0 ? request.SectionDetails.BatchId : (await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0) + 1;
                        master = new SectionMaster
                        {
                            BatchId = nextBatchId,
                            Name = masterName,
                            Description = request.SectionDetails.Description,
                            TotalQuestions = request.SectionDetails.TotalQuestions > 0 ? request.SectionDetails.TotalQuestions : calculatedTotalQuestions,
                            TotalMarks = Math.Round(request.SectionDetails.TotalMarks, 2, MidpointRounding.AwayFromZero),
                            StartQuestion = request.SectionDetails.StartQuestion,
                            EndQuestion = request.SectionDetails.EndQuestion,
                            MaxQuestionsToAttempt = request.SectionDetails.MaxQuestionsToAttempt,
                            CreatedAt = DateTime.UtcNow
                        };
                        _context.SectionMasters.Add(master);
                        await _context.SaveChangesAsync();
                    }

                    int secBatchId = request.SectionDetails.BatchId > 0 ? request.SectionDetails.BatchId : master.BatchId;
                    if (secBatchId <= 0) secBatchId = 1;

                    var section = new Section
                    {
                        PaperId = paperId,
                        BatchId = secBatchId,
                        Name = request.SectionDetails.Name,
                        Description = request.SectionDetails.Description,
                        TotalQuestions = request.SectionDetails.TotalQuestions > 0 ? request.SectionDetails.TotalQuestions : calculatedTotalQuestions,
                        TotalMarks = Math.Round(request.SectionDetails.TotalMarks, 2, MidpointRounding.AwayFromZero),
                        StartQuestion = request.SectionDetails.StartQuestion,
                        EndQuestion = request.SectionDetails.EndQuestion,
                        MaxQuestionsToAttempt = request.SectionDetails.MaxQuestionsToAttempt,
                        CreatedAt = DateTime.UtcNow
                    };

                    _context.Sections.Add(section);
                    await _context.SaveChangesAsync();
                    createdSections.Add(section);

                    var questions = new List<Question>();

                    if (request.SectionDetails.Questions != null && request.SectionDetails.Questions.Count > 0)
                    {
                        foreach (var questionDto in request.SectionDetails.Questions)
                        {
                            questions.Add(new Question
                            {
                                SectionId = section.Id,
                                QuestionNo = questionDto.QuestionNo,
                                Marks = Math.Round(questionDto.Marks, 2, MidpointRounding.AwayFromZero),
                                Type = questionDto.Type ?? "MCQ",
                                IsOptional = questionDto.IsOptional,
                                OptionalGroupCode = questionDto.OptionalGroupCode,
                                Part = questionDto.Part,
                                CreatedAt = DateTime.UtcNow
                            });
                        }
                    }
                    else
                    {
                        decimal marksPerQuestion = section.TotalQuestions > 0 ? Math.Round((decimal)section.TotalMarks / section.TotalQuestions, 2, MidpointRounding.AwayFromZero) : 0;
                        for (int i = section.StartQuestion; i <= section.EndQuestion; i++)
                        {
                            questions.Add(new Question
                            {
                                SectionId = section.Id,
                                QuestionNo = i.ToString(),
                                Marks = marksPerQuestion,
                                Type = "MCQ",
                                IsOptional = false,
                                CreatedAt = DateTime.UtcNow
                            });
                        }
                    }

                    var (bulkDefTypeId, _) = await ResolveQuestionTypeAsync(null, "MCQ");
                    var qmBulk = questions.Select(q => new QuestionMaster
                    {
                        BatchId        = section.BatchId,
                        Section        = section.Name,
                        Question       = q.QuestionNo,
                        Marks          = q.Marks,
                        QuestionTypeId = q.TypeId ?? bulkDefTypeId,
                        Group          = !string.IsNullOrWhiteSpace(q.OptionalGroupCode) ? q.OptionalGroupCode.Trim() : null,
                        Part           = !string.IsNullOrWhiteSpace(q.Part) ? q.Part.Trim() : null,
                        Status         = true,
                        CreatedAt      = DateTime.UtcNow
                    }).ToList();
                    _context.QuestionMasters.AddRange(qmBulk);
                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = $"{createdSections.Count} sections created successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("import")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> ImportSections([FromBody] ImportSectionDto request)
        {
            try
            {
                if (request.TargetPaperIds == null || !request.TargetPaperIds.Any())
                    return BadRequest(new { success = false, message = "At least one target Paper ID is required" });

                var sourceSections = await _context.Sections
                    .Include(s => s.Questions)
                    .Where(s => s.PaperId == request.SourcePaperId)
                    .ToListAsync();

                if (!sourceSections.Any())
                    return BadRequest(new { success = false, message = "Source paper has no sections to import" });

                var targetIds = request.TargetPaperIds.Where(id => id != request.SourcePaperId).Distinct().ToList();
                var sourcePaper = await _context.Papers.FirstOrDefaultAsync(p => p.PaperId == request.SourcePaperId);
                var targetPapers = await _context.Papers.Where(p => targetIds.Contains(p.PaperId)).ToListAsync();

                if (targetPapers.Count > 1)
                {
                    var refPaper = targetPapers[0];
                    bool hasMismatch = targetPapers.Any(p =>
                        p.TotalQuestions != refPaper.TotalQuestions ||
                        Math.Abs(p.MaxMarks - refPaper.MaxMarks) > 0.01m);
                    if (hasMismatch)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = "Selected papers have different Total Questions or Max Marks. Only papers with the same Total Questions and Max Marks can be allocated sections together."
                        });
                    }
                }

                if (sourcePaper != null && targetPapers.Any(tp =>
                    tp.TotalQuestions != sourcePaper.TotalQuestions ||
                    Math.Abs(tp.MaxMarks - sourcePaper.MaxMarks) > 0.01m))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "Source paper and target papers must have the same Total Questions and Max Marks."
                    });
                }

                var targetPpQuery = _context.ProjectPapers
                    .Where(pp => targetIds.Contains(pp.PaperId));
                if (request.ProjectId.HasValue && request.ProjectId.Value > 0)
                {
                    targetPpQuery = targetPpQuery.Where(pp => pp.ProjectId == request.ProjectId.Value);
                }
                var targetPpIds = await targetPpQuery
                    .Select(pp => pp.Id)
                    .ToListAsync();

                var (allowed, guardError) = await _sectionBatchGuardService.ValidateAndCleanupDraftMarkingsAsync(targetPpIds);
                if (!allowed)
                {
                    return BadRequest(new { success = false, message = guardError });
                }

                int importedCount = 0;

                foreach (var targetPaperId in request.TargetPaperIds)
                {
                    if (targetPaperId == request.SourcePaperId) continue; // Skip if source = target

                    // OPTIONAL: Overwrite existing sections
                    var existingSections = await _context.Sections.Where(s => s.PaperId == targetPaperId).ToListAsync();
                    if (existingSections.Any())
                    {
                        _context.Sections.RemoveRange(existingSections);
                        await _context.SaveChangesAsync();
                    }

                    foreach (var sourceSection in sourceSections)
                    {
                        // Handle SectionMaster
                        var masterName = sourceSection.Name.Trim();
                        var master = await _context.SectionMasters.FirstOrDefaultAsync(sm => sm.Name == masterName);
                        if (master == null)
                        {
                            int nextBatchId = sourceSection.BatchId > 0 ? sourceSection.BatchId : (await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0) + 1;
                            master = new SectionMaster
                            {
                                BatchId = nextBatchId,
                                Name = masterName,
                                Description = sourceSection.Description,
                                TotalQuestions = sourceSection.TotalQuestions,
                                TotalMarks = Math.Round(sourceSection.TotalMarks, 2, MidpointRounding.AwayFromZero),
                                StartQuestion = sourceSection.StartQuestion,
                                EndQuestion = sourceSection.EndQuestion,
                                MaxQuestionsToAttempt = sourceSection.MaxQuestionsToAttempt,
                                CreatedAt = DateTime.UtcNow
                            };
                            _context.SectionMasters.Add(master);
                            await _context.SaveChangesAsync();
                        }

                        int cBatchId = sourceSection.BatchId > 0 ? sourceSection.BatchId : master.BatchId;
                        if (cBatchId <= 0) cBatchId = 1;

                        var newSection = new Section
                        {
                            PaperId = targetPaperId,
                            BatchId = cBatchId,
                            Name = sourceSection.Name,
                            Description = sourceSection.Description,
                            TotalQuestions = sourceSection.TotalQuestions,
                            TotalMarks = Math.Round(sourceSection.TotalMarks, 2, MidpointRounding.AwayFromZero),
                            StartQuestion = sourceSection.StartQuestion,
                            EndQuestion = sourceSection.EndQuestion,
                            MaxQuestionsToAttempt = sourceSection.MaxQuestionsToAttempt,
                            CreatedAt = DateTime.UtcNow
                        };

                        _context.Sections.Add(newSection);
                        await _context.SaveChangesAsync();

                        var newQuestions = sourceSection.Questions.Select(q => new Question
                        {
                            SectionId = newSection.Id,
                            QuestionNo = q.QuestionNo,
                            Marks = Math.Round(q.Marks, 2, MidpointRounding.AwayFromZero),
                            Type = q.Type,
                            IsOptional = q.IsOptional,
                            OptionalGroupCode = q.OptionalGroupCode,
                            Part = q.Part,
                            CreatedAt = DateTime.UtcNow
                        }).ToList();

                        var (importDefTypeId, _) = await ResolveQuestionTypeAsync(null, "MCQ");
                        var qmImport = newQuestions.Select(q => new QuestionMaster
                        {
                            BatchId        = newSection.BatchId,
                            Section        = newSection.Name,
                            Question       = q.QuestionNo,
                            Marks          = q.Marks,
                            QuestionTypeId = q.TypeId ?? importDefTypeId,
                            Group          = !string.IsNullOrWhiteSpace(q.OptionalGroupCode) ? q.OptionalGroupCode.Trim() : null,
                            Part           = !string.IsNullOrWhiteSpace(q.Part) ? q.Part.Trim() : null,
                            Status         = true,
                            CreatedAt      = DateTime.UtcNow
                        }).ToList();
                        _context.QuestionMasters.AddRange(qmImport);
                        await _context.SaveChangesAsync();
                    }

                    var firstSecBatch = sourceSections.FirstOrDefault(s => s.BatchId > 0)?.BatchId;
                    var targetPpUpdateQuery = _context.ProjectPapers.Where(pp => pp.PaperId == targetPaperId);
                    if (request.ProjectId.HasValue && request.ProjectId.Value > 0)
                    {
                        targetPpUpdateQuery = targetPpUpdateQuery.Where(pp => pp.ProjectId == request.ProjectId.Value);
                    }

                    if (firstSecBatch.HasValue && firstSecBatch.Value > 0)
                    {
                        await _context.Papers
                            .Where(p => p.PaperId == targetPaperId)
                            .ExecuteUpdateAsync(setter => setter
                                .SetProperty(p => p.BatchId, firstSecBatch.Value)
                                .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                        await targetPpUpdateQuery
                            .ExecuteUpdateAsync(setter => setter
                                .SetProperty(p => p.BatchId, firstSecBatch.Value)
                                .SetProperty(p => p.IsSectionConfigured, true)
                                .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                        await SyncScriptsBatchIdForPaperAsync(targetPaperId, request.ProjectId, firstSecBatch.Value);
                    }
                    else
                    {
                        await targetPpUpdateQuery
                            .ExecuteUpdateAsync(setter => setter
                                .SetProperty(p => p.IsSectionConfigured, true)
                                .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));
                    }
                    
                    importedCount++;
                }

                return Ok(new { success = true, message = $"Sections imported to {importedCount} papers successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpGet("{id}/questions")]
        public async Task<ActionResult<IEnumerable<object>>> GetSectionQuestions(int id)
        {
            try
            {
                var section = await _context.Sections.FindAsync(id);
                if (section == null)
                    return Ok(new List<object>());

                var questions = await _context.QuestionMasters
                    .Where(qm => qm.BatchId == section.BatchId && qm.Section == section.Name)
                    .OrderBy(qm => qm.Id)
                    .Select(qm => new
                    {
                        questionId        = qm.Id,
                        questionNo        = qm.Question,
                        marks             = qm.Marks,
                        typeId            = qm.QuestionTypeId,
                        questionTypeId    = qm.QuestionTypeId,
                        type              = qm.Type != null ? qm.Type : "MCQ",
                        isOptional        = !string.IsNullOrEmpty(qm.Group),
                        optionalGroupCode = qm.Group,
                        part              = qm.Part
                    })
                    .ToListAsync();

                return Ok(questions);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPut("question/{questionId}")]
        [HttpPut("questions/{questionId}")]
        [RequirePermission("MANAGE_QUESTIONS", "MANAGE_SECTIONS")]
        public async Task<IActionResult> UpdateQuestion(int questionId, [FromBody] QuestionDto questionDto)
        {
            try
            {
                var qm = await _context.QuestionMasters.FindAsync(questionId);
                if (qm == null)
                    return NotFound(new { success = false, message = "Question not found" });

                if (!string.IsNullOrWhiteSpace(questionDto.QuestionNo))
                    qm.Question = questionDto.QuestionNo.Trim();

                qm.Marks = Math.Round(questionDto.Marks, 2, MidpointRounding.AwayFromZero);
                var (resolvedTypeId, resolvedTypeName) = await ResolveQuestionTypeAsync(questionDto.TypeId ?? questionDto.QuestionTypeId, questionDto.Type);
                qm.QuestionTypeId = resolvedTypeId;
                qm.Group = !string.IsNullOrWhiteSpace(questionDto.OptionalGroupCode) ? questionDto.OptionalGroupCode.Trim() : null;
                qm.Part = !string.IsNullOrWhiteSpace(questionDto.Part) ? questionDto.Part.Trim() : null;

                _context.QuestionMasters.Update(qm);
                await _context.SaveChangesAsync();

                return Ok(new { success = true, message = "Question updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("import-masters")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> ImportMasterSections([FromBody] ImportMasterSectionsRequest request)
        {
            try
            {
                if (request == null || request.MasterSectionIds == null || !request.MasterSectionIds.Any())
                    return BadRequest(new { success = false, message = "At least one Master Section must be selected" });

                var targetPaperIds = new List<int>();
                if (request.TargetPaperIds != null && request.TargetPaperIds.Any())
                {
                    targetPaperIds.AddRange(request.TargetPaperIds);
                }
                else if (request.PaperId > 0)
                {
                    targetPaperIds.Add(request.PaperId);
                }

                if (!targetPaperIds.Any())
                    return BadRequest(new { success = false, message = "Target Paper ID is required" });

                var masters = await _context.SectionMasters
                    .Where(m => request.MasterSectionIds.Contains(m.Id))
                    .ToListAsync();

                if (!masters.Any())
                    return BadRequest(new { success = false, message = "No matching master sections found" });

                var distinctBatches = masters.Select(m => m.BatchId).Distinct().ToList();
                if (distinctBatches.Count > 1)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "All selected master sections must belong to the same batch."
                    });
                }

                int masterBatchId = distinctBatches.FirstOrDefault();
                var distinctPaperIds = targetPaperIds.Distinct().ToList();

                var targetPapers = await _context.Papers
                    .Where(p => distinctPaperIds.Contains(p.PaperId))
                    .ToListAsync();

                if (targetPapers.Count > 1)
                {
                    var refPaper = targetPapers[0];
                    bool hasPaperMismatch = targetPapers.Any(p =>
                        p.TotalQuestions != refPaper.TotalQuestions ||
                        Math.Abs(p.MaxMarks - refPaper.MaxMarks) > 0.01m);
                    if (hasPaperMismatch)
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = "Selected papers have different Total Questions or Max Marks. Only papers with the same Total Questions and Max Marks can be allocated sections together."
                        });
                    }
                }

                if (targetPapers.Any())
                {
                    var refPaper = targetPapers[0];
                    int masterTotalQuestions = masters.Sum(m => m.TotalQuestions > 0 ? m.TotalQuestions : Math.Max(1, m.EndQuestion - m.StartQuestion + 1));
                    decimal masterTotalMarks = masters.Sum(m => m.TotalMarks);

                    if ((refPaper.TotalQuestions > 0 && masterTotalQuestions != refPaper.TotalQuestions) ||
                        (refPaper.MaxMarks > 0 && Math.Abs(masterTotalMarks - refPaper.MaxMarks) > 0.01m))
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = $"Selected master sections ({masterTotalQuestions} Qs, {masterTotalMarks} Marks) do not match the paper configuration ({refPaper.TotalQuestions} Qs, {refPaper.MaxMarks} Marks)."
                        });
                    }
                }

                var candidatePpsQuery = _context.ProjectPapers
                    .Where(pp => distinctPaperIds.Contains(pp.PaperId));
                if (request.ProjectId.HasValue && request.ProjectId.Value > 0)
                {
                    candidatePpsQuery = candidatePpsQuery.Where(pp => pp.ProjectId == request.ProjectId.Value);
                }

                var candidatePps = await candidatePpsQuery.ToListAsync();
                var guardedPpIds = candidatePps
                    .Where(pp => pp.BatchId != masterBatchId || pp.IsSectionConfigured || request.OverwriteExisting)
                    .Select(pp => pp.Id)
                    .ToList();

                if (guardedPpIds.Any())
                {
                    var (allowed, guardError) = await _sectionBatchGuardService.ValidateAndCleanupDraftMarkingsAsync(guardedPpIds);
                    if (!allowed)
                    {
                        return BadRequest(new { success = false, message = guardError });
                    }
                }

                int importedCount = 0;

                foreach (var paperId in distinctPaperIds)
                {
                    var paper = await _context.Papers.FindAsync(paperId);
                    if (paper == null) continue;

                    if (request.OverwriteExisting)
                    {
                        var existing = await _context.Sections.Where(s => s.PaperId == paperId).ToListAsync();
                        if (existing.Any())
                        {
                            _context.Sections.RemoveRange(existing);
                            await _context.SaveChangesAsync();
                        }
                    }

                    int currentMaxQuestion = 0;
                    var currentSections = await _context.Sections.Where(s => s.PaperId == paperId).ToListAsync();
                    if (currentSections.Any())
                    {
                        currentMaxQuestion = currentSections.Max(s => s.EndQuestion);
                    }

                    foreach (var master in masters.OrderBy(m => m.StartQuestion).ThenBy(m => m.Id))
                    {
                        int startQ = request.OverwriteExisting ? master.StartQuestion : (currentMaxQuestion > 0 ? currentMaxQuestion + 1 : master.StartQuestion);
                        int totalQ = master.TotalQuestions > 0 ? master.TotalQuestions : (master.EndQuestion >= master.StartQuestion ? master.EndQuestion - master.StartQuestion + 1 : 1);
                        int endQ = startQ + totalQ - 1;
                        if (!request.OverwriteExisting)
                        {
                            currentMaxQuestion = endQ;
                        }

                        var newSection = new Section
                        {
                            PaperId = paperId,
                            BatchId = master.BatchId > 0 ? master.BatchId : 1,
                            Name = master.Name,
                            Description = master.Description ?? "",
                            TotalQuestions = totalQ,
                            TotalMarks = Math.Round(master.TotalMarks, 2, MidpointRounding.AwayFromZero),
                            StartQuestion = startQ,
                            EndQuestion = endQ,
                            MaxQuestionsToAttempt = master.MaxQuestionsToAttempt > 0 ? master.MaxQuestionsToAttempt : totalQ,
                            CreatedAt = DateTime.UtcNow
                        };

                        _context.Sections.Add(newSection);
                        await _context.SaveChangesAsync();

                        // Ensure QuestionMasters exist for this batch & section
                        var existingMasterQuestions = await _context.QuestionMasters
                            .Where(qm => qm.BatchId == master.BatchId && qm.Section == master.Name)
                            .OrderBy(qm => qm.Id)
                            .ToListAsync();

                        if (!existingMasterQuestions.Any())
                        {
                            decimal marksPerQ = totalQ > 0 ? Math.Round((decimal)master.TotalMarks / totalQ, 2, MidpointRounding.AwayFromZero) : 1;
                            var (importMsDefTypeId, _) = await ResolveQuestionTypeAsync(null, "MCQ");
                            for (int qNo = startQ; qNo <= endQ; qNo++)
                            {
                                var newQm = new QuestionMaster
                                {
                                    BatchId = master.BatchId,
                                    Section = master.Name,
                                    Question = qNo.ToString(),
                                    Marks = marksPerQ,
                                    QuestionTypeId = importMsDefTypeId,
                                    Type = "MCQ",
                                    Group = null,
                                    Part = null,
                                    Status = true,
                                    CreatedAt = DateTime.UtcNow
                                };
                                _context.QuestionMasters.Add(newQm);
                            }
                            await _context.SaveChangesAsync();
                        }

                        importedCount++;
                    }

                    // Update Paper BatchId
                    await _context.Papers
                        .Where(p => p.PaperId == paperId)
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, masterBatchId)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    // Update ProjectPapers BatchId and IsSectionConfigured
                    var ppQuery = _context.ProjectPapers.Where(pp => pp.PaperId == paperId);
                    if (request.ProjectId.HasValue && request.ProjectId.Value > 0)
                    {
                        ppQuery = ppQuery.Where(pp => pp.ProjectId == request.ProjectId.Value);
                    }

                    int affectedPps = await ppQuery.ExecuteUpdateAsync(setter => setter
                        .SetProperty(p => p.BatchId, masterBatchId)
                        .SetProperty(p => p.IsSectionConfigured, true)
                        .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await SyncScriptsBatchIdForPaperAsync(paperId, request.ProjectId, masterBatchId);

                    // If ProjectId was provided and no ProjectPaper exists yet, create one
                    if (affectedPps == 0 && request.ProjectId.HasValue && request.ProjectId.Value > 0)
                    {
                        var newPp = new ProjectPaper
                        {
                            ProjectId = request.ProjectId.Value,
                            PaperId = paperId,
                            BatchId = masterBatchId,
                            IsSectionConfigured = true,
                            IsActive = true,
                            CreatedAt = DateTime.UtcNow,
                            UpdatedAt = DateTime.UtcNow
                        };
                        _context.ProjectPapers.Add(newPp);
                        await _context.SaveChangesAsync();
                    }

                    if (paper?.UniversityId != null)
                    {
                        _dailyAllocationService?.TriggerAutoAllocationBackground(paper.UniversityId);
                    }
                }

                return Ok(new { success = true, message = $"Successfully imported {importedCount} sections" });
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[ImportMasterSections ERROR] {ex}");
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request: " + ex.Message });
            }
        }

        [HttpGet("paper-masters/{paperId}")]
        [Authorize]
        public async Task<IActionResult> GetPaperMasterSections(int paperId, [FromQuery] int? projectId = null)
        {
            try
            {
                var ppQuery = _context.ProjectPapers.Where(pp => pp.PaperId == paperId);
                if (projectId.HasValue && projectId.Value > 0)
                {
                    ppQuery = ppQuery.Where(pp => pp.ProjectId == projectId.Value);
                    var targetPp = await ppQuery.FirstOrDefaultAsync();
                    if (targetPp == null || !targetPp.IsSectionConfigured || !targetPp.BatchId.HasValue || targetPp.BatchId.Value <= 0)
                    {
                        return Ok(new List<SectionMaster>());
                    }
                }

                var batchIds = await ppQuery
                    .Where(pp => pp.BatchId.HasValue && pp.BatchId.Value > 0)
                    .Select(pp => pp.BatchId!.Value)
                    .Distinct()
                    .ToListAsync();

                if (!batchIds.Any() && (!projectId.HasValue || projectId.Value <= 0))
                {
                    batchIds = await _context.Sections
                        .Where(sec => sec.PaperId == paperId && sec.BatchId > 0)
                        .Select(sec => sec.BatchId)
                        .Distinct()
                        .ToListAsync();
                }

                var mappings = await _context.SectionMasters
                    .Where(sm => batchIds.Contains(sm.BatchId))
                    .OrderBy(sm => sm.StartQuestion)
                    .ToListAsync();

                return Ok(mappings);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("paper-masters")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> SavePaperMasterSections([FromBody] SavePaperMasterSectionsRequest request)
        {
            try
            {
                if (request == null || request.PaperId <= 0)
                    return BadRequest(new { success = false, message = "Valid Paper ID is required" });

                var paper = await _context.Papers.FindAsync(request.PaperId);
                if (paper == null)
                    return NotFound(new { success = false, message = "Paper not found" });

                List<SectionMaster> masterSections = new List<SectionMaster>();
                if (request.MasterSectionIds != null && request.MasterSectionIds.Any())
                {
                    masterSections = await _context.SectionMasters
                        .Where(sm => request.MasterSectionIds.Contains(sm.Id))
                        .OrderBy(sm => sm.StartQuestion)
                        .ThenBy(sm => sm.Id)
                        .ToListAsync();

                    var distinctMasterBatches = masterSections.Select(sm => sm.BatchId).Distinct().ToList();
                    if (distinctMasterBatches.Count > 1)
                    {
                        return BadRequest(new {
                            success = false,
                            message = "Selected master sections must belong to the same batch."
                        });
                    }

                    int sumQuestions = masterSections.Sum(sm => sm.TotalQuestions > 0 ? sm.TotalQuestions : Math.Max(1, sm.EndQuestion - sm.StartQuestion + 1));
                    decimal sumMarks = masterSections.Sum(sm => sm.TotalMarks);

                    if (paper.TotalQuestions > 0 && sumQuestions != paper.TotalQuestions)
                    {
                        return BadRequest(new { 
                            success = false, 
                            message = $"Selected batch has {sumQuestions} questions, but paper requires {paper.TotalQuestions} questions." 
                        });
                    }

                    if (paper.MaxMarks > 0 && Math.Abs(sumMarks - paper.MaxMarks) > 0.01m)
                    {
                        return BadRequest(new { 
                            success = false, 
                            message = $"Selected batch has {sumMarks} marks, but paper requires {paper.MaxMarks} max marks." 
                        });
                    }
                }

                int targetBatchId = masterSections.FirstOrDefault()?.BatchId ?? (request.BatchIds?.FirstOrDefault() ?? 0);

                var targetPpsQuery = _context.ProjectPapers.Where(pp => pp.PaperId == request.PaperId);
                if (request.ProjectId.HasValue && request.ProjectId.Value > 0)
                {
                    targetPpsQuery = targetPpsQuery.Where(pp => pp.ProjectId == request.ProjectId.Value);
                }

                var targetPps = await targetPpsQuery.ToListAsync();
                var changingPpIds = targetPps
                    .Where(pp => targetBatchId > 0
                        ? pp.BatchId != targetBatchId
                        : (pp.IsSectionConfigured || pp.BatchId.HasValue))
                    .Select(pp => pp.Id)
                    .ToList();

                if (changingPpIds.Any())
                {
                    var (allowed, guardError) = await _sectionBatchGuardService.ValidateAndCleanupDraftMarkingsAsync(changingPpIds);
                    if (!allowed)
                    {
                        return BadRequest(new { success = false, message = guardError });
                    }
                }

                var ppUpdateQuery = _context.ProjectPapers.Where(pp => pp.PaperId == request.PaperId);
                if (request.ProjectId.HasValue && request.ProjectId.Value > 0)
                {
                    ppUpdateQuery = ppUpdateQuery.Where(pp => pp.ProjectId == request.ProjectId.Value);
                }

                if (targetBatchId > 0)
                {
                    await _context.Papers
                        .Where(p => p.PaperId == request.PaperId)
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, targetBatchId)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await ppUpdateQuery
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, targetBatchId)
                            .SetProperty(p => p.IsSectionConfigured, true)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await SyncScriptsBatchIdForPaperAsync(request.PaperId, request.ProjectId, targetBatchId);
                }
                else
                {
                    await _context.Papers
                        .Where(p => p.PaperId == request.PaperId)
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, (int?)null)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await ppUpdateQuery
                        .ExecuteUpdateAsync(setter => setter
                            .SetProperty(p => p.BatchId, (int?)null)
                            .SetProperty(p => p.IsSectionConfigured, false)
                            .SetProperty(p => p.UpdatedAt, DateTime.UtcNow));

                    await SyncScriptsBatchIdForPaperAsync(request.PaperId, request.ProjectId, null);
                }
                return Ok(new { success = true, message = "Paper master section mapping updated successfully" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while processing your request." });
            }
        }

        [HttpPost("Masters/bulk-import")]
        [RequirePermission("MANAGE_SECTIONS")]
        public async Task<IActionResult> BulkImportSectionMasters([FromBody] SectionMasterBulkImportDto dto)
        {
            try
            {
                if (dto?.Items == null || dto.Items.Count == 0)
                    return BadRequest(new { success = false, message = "No rows found in uploaded file." });

                int nextBatchId = (await _context.SectionMasters.MaxAsync(sm => (int?)sm.BatchId) ?? 0) + 1;
                var grouped = new Dictionary<string, List<(int RowNo, SectionMasterImportItem Item)>>(StringComparer.OrdinalIgnoreCase);
                var errors = new List<string>();

                for (int i = 0; i < dto.Items.Count; i++)
                {
                    int rowNo = i + 2;
                    var item = dto.Items[i];
                    var batchKey = string.IsNullOrWhiteSpace(item.BatchKey) ? $"ROW_{rowNo}" : item.BatchKey.Trim();
                    var secName = item.SectionName?.Trim() ?? "";
                    if (string.IsNullOrWhiteSpace(secName))
                    {
                        errors.Add($"Row {rowNo}: SectionName is required.");
                        continue;
                    }
                    int startQ = item.StartQuestion ?? 0;
                    int endQ = item.EndQuestion ?? 0;
                    decimal marks = item.TotalMarks ?? 0;
                    if (startQ <= 0 || endQ < startQ || marks <= 0)
                    {
                        errors.Add($"Row {rowNo}: Valid StartQuestion, EndQuestion (>= StartQuestion), and TotalMarks (> 0) are required.");
                        continue;
                    }

                    if (!grouped.ContainsKey(batchKey))
                        grouped[batchKey] = new List<(int, SectionMasterImportItem)>();
                    grouped[batchKey].Add((rowNo, item));
                }

                int importedCount = 0;
                foreach (var kv in grouped)
                {
                    var rows = kv.Value;
                    var seenNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    var batchMasters = new List<SectionMaster>();
                    bool hasDup = false;

                    foreach (var (rowNo, item) in rows)
                    {
                        var secName = item.SectionName!.Trim();
                        if (!seenNames.Add(secName))
                        {
                            errors.Add($"Row {rowNo}: Duplicate SectionName '{secName}' inside BatchKey '{kv.Key}'.");
                            hasDup = true;
                            continue;
                        }

                        int startQ = item.StartQuestion!.Value;
                        int endQ = item.EndQuestion!.Value;
                        int totalQ = endQ - startQ + 1;
                        int maxAttempt = item.MaxQuestionsToAttempt.HasValue && item.MaxQuestionsToAttempt.Value > 0
                            ? Math.Min(item.MaxQuestionsToAttempt.Value, totalQ)
                            : totalQ;

                        batchMasters.Add(new SectionMaster
                        {
                            BatchId = nextBatchId,
                            Name = secName,
                            Description = item.Description?.Trim() ?? "",
                            StartQuestion = startQ,
                            EndQuestion = endQ,
                            TotalQuestions = totalQ,
                            TotalMarks = Math.Round(item.TotalMarks!.Value, 2, MidpointRounding.AwayFromZero),
                            MaxQuestionsToAttempt = maxAttempt,
                            CreatedAt = DateTime.UtcNow
                        });
                    }

                    if (hasDup && batchMasters.Count == 0) continue;
                    if (batchMasters.Count == 0) continue;

                    _context.SectionMasters.AddRange(batchMasters);

                    foreach (var sm in batchMasters)
                    {
                        var matchingRow = rows.First(r => r.Item.SectionName!.Trim().Equals(sm.Name, StringComparison.OrdinalIgnoreCase)).Item;
                        var (qTypeId, _) = await ResolveQuestionTypeAsync(null, matchingRow.QuestionType);
                        decimal perQ = sm.TotalQuestions > 0 ? Math.Round(sm.TotalMarks / sm.TotalQuestions, 2, MidpointRounding.AwayFromZero) : 0;
                        for (int qNo = sm.StartQuestion; qNo <= sm.EndQuestion; qNo++)
                        {
                            _context.QuestionMasters.Add(new QuestionMaster
                            {
                                BatchId = nextBatchId,
                                Section = sm.Name,
                                Question = qNo.ToString(),
                                Marks = perQ,
                                QuestionTypeId = qTypeId,
                                Status = true,
                                CreatedAt = DateTime.UtcNow
                            });
                        }
                    }

                    importedCount += batchMasters.Count;
                    nextBatchId++;
                }

                if (importedCount > 0)
                    await _context.SaveChangesAsync();

                return Ok(new
                {
                    success = true,
                    importedCount,
                    failedCount = errors.Count,
                    errors,
                    message = $"Imported {importedCount} section(s). Failed rows: {errors.Count}"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "An unexpected error occurred while importing section masters." });
            }
        }

        private async Task<int> SyncScriptsBatchIdForPaperAsync(int paperId, int? projectId, int? batchId)
        {
            var ppIdsQuery = _context.ProjectPapers.Where(pp => pp.PaperId == paperId);
            if (projectId.HasValue && projectId.Value > 0)
            {
                ppIdsQuery = ppIdsQuery.Where(pp => pp.ProjectId == projectId.Value);
            }
            var ppIds = await ppIdsQuery.Select(pp => pp.Id).ToListAsync();
            if (!ppIds.Any()) return 0;

            return await _context.Scripts
                .Where(s => ppIds.Contains(s.ProjectPaperId))
                .ExecuteUpdateAsync(setter => setter
                    .SetProperty(s => s.BatchId, batchId)
                    .SetProperty(s => s.UpdatedAt, DateTime.UtcNow));
        }
    }

    public class SavePaperMasterSectionsRequest
    {
        public int PaperId { get; set; }
        public int? ProjectId { get; set; }
        public List<int> MasterSectionIds { get; set; } = new List<int>();
        public List<int> BatchIds { get; set; } = new List<int>();
    }

    public class BulkSectionDto
    {
        public SectionDto SectionDetails { get; set; }
        public List<int> PaperIds { get; set; }
    }

    public class ImportSectionDto
    {
        public int SourcePaperId { get; set; }
        public List<int> TargetPaperIds { get; set; }
        public int? ProjectId { get; set; }
    }

    public class ImportMasterSectionsRequest
    {
        public int PaperId { get; set; }
        public int? ProjectId { get; set; }
        public List<int>? TargetPaperIds { get; set; }
        public List<int> MasterSectionIds { get; set; } = new List<int>();
        public bool OverwriteExisting { get; set; } = false;
    }

    public class BatchSectionMasterDto
    {
        public int? BatchId { get; set; }
        public List<SectionMasterDto> Sections { get; set; } = new List<SectionMasterDto>();
        public List<int>? DeletedSectionIds { get; set; }
    }

    public class SectionMasterDto
    {
        public int Id { get; set; } = 0;
        public int BatchId { get; set; } = 0;
        public string Name { get; set; } = string.Empty;
        public string? Description { get; set; }
        public int TotalQuestions { get; set; }
        public decimal TotalMarks { get; set; }
        public int StartQuestion { get; set; }
        public int EndQuestion { get; set; }
        public int MaxQuestionsToAttempt { get; set; }
        public List<QuestionMasterDto>? Questions { get; set; }
    }

    public class QuestionMasterDto
    {
        public int? Id { get; set; }
        public string? QuestionNo { get; set; }
        public string? Type { get; set; }
        public int? TypeId { get; set; }
        public int? QuestionTypeId { get; set; }
        public decimal Marks { get; set; }
        public bool IsOptional { get; set; }
        public string? OptionalGroupCode { get; set; }
        public string? Part { get; set; }
    }
}
