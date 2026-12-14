using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using API.Data;
using API.Models;

namespace API.Services
{
    public class DailyAllocationService : IDailyAllocationService
    {
        private static readonly SemaphoreSlim _distributionLock = new SemaphoreSlim(1, 1);
        private static readonly SemaphoreSlim _dailyAllocationLock = new SemaphoreSlim(1, 1);
        private static readonly System.Collections.Concurrent.ConcurrentDictionary<int, byte> _pendingAllocationTriggers = new();
        private static readonly System.Collections.Concurrent.ConcurrentDictionary<int, Task> _runningAllocationTasks = new();
        private static readonly object _coalesceLock = new();

        private readonly ApplicationDbContext _context;
        private readonly ILogger<DailyAllocationService> _logger;
        private readonly IServiceScopeFactory _scopeFactory;

        private async Task<bool> AcquireDistributedLockAsync(string lockName, int timeoutSeconds = 15)
        {
            try
            {
                var result = await _context.Database
                    .SqlQueryRaw<int>("SELECT GET_LOCK({0}, {1})", lockName, timeoutSeconds)
                    .ToListAsync();
                return result.FirstOrDefault() == 1;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to execute GET_LOCK for {LockName}. Proceeding with process semaphore.", lockName);
                return true;
            }
        }

        private async Task ReleaseDistributedLockAsync(string lockName)
        {
            try
            {
                await _context.Database.ExecuteSqlRawAsync("SELECT RELEASE_LOCK({0})", lockName);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to execute RELEASE_LOCK for {LockName}", lockName);
            }
        }

        public DailyAllocationService(
            ApplicationDbContext context, 
            ILogger<DailyAllocationService> logger,
            IServiceScopeFactory scopeFactory)
        {
            _context = context;
            _logger = logger;
            _scopeFactory = scopeFactory;
        }

        public async Task<int> PerformReassignmentForUniversityAsync(int universityId)
        {
            try
            {
                var assignType = await _context.AssignmentTypes
                    .Where(at => at.UniversityId == universityId)
                    .OrderByDescending(at => at.UpdatedAt)
                    .FirstOrDefaultAsync();

                if (assignType == null)
                {
                    assignType = await _context.AssignmentTypes
                        .Where(at => at.UniversityId == null)
                        .OrderByDescending(at => at.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                int reassignmentHours = (assignType?.ReassignmentHours.HasValue == true && assignType.ReassignmentHours.Value > 0) ? assignType.ReassignmentHours.Value : 24;
                var cutoffTime = DateTime.UtcNow.AddHours(-reassignmentHours);

                // Find active allocations (AssignmentStatus == true) for this university where:
                // 1. (Deadline.HasValue ? Deadline <= DateTime.UtcNow : AllocatedAt <= cutoffTime)
                // 2. Paper belongs to this university
                // 3. Script does NOT have any entry in Markings table (submitted or draft — keep all scripts where action was taken)
                var expiredAllocations = await _context.Allocations
                    .AsTracking()
                    .Include(a => a.Script)
                    .Where(a => a.AssignmentStatus &&
                                (a.Deadline.HasValue ? a.Deadline.Value <= DateTime.UtcNow : a.AllocatedAt <= cutoffTime) &&
                                ((a.Script.ProjectPaper.Paper != null && a.Script.ProjectPaper.Paper.UniversityId == universityId) ||
                                 (a.Script.ProjectPaper.Project != null && a.Script.ProjectPaper.Project.UniversityId == universityId)) &&
                                (a.Script.ProjectPaper.Project != null && a.Script.ProjectPaper.Project.AutoAllocationEnabled) &&
                                !_context.Markings.Any(m => m.ScriptId == a.ScriptId || m.AllocationId == a.AllocationId) &&
                                a.Script.Status != ScriptStatus.completed)
                    .ToListAsync();

                if (!expiredAllocations.Any()) return 0;

                foreach (var alloc in expiredAllocations)
                {
                    // Deactivate allocation: set AssignmentStatus to false (0) and Status to cancelled
                    alloc.AssignmentStatus = false;
                    alloc.Status = AllocationStatus.cancelled;

                    // Reset script to pending so it can be re-allocated
                    if (alloc.Script != null)
                    {
                        alloc.Script.Status = ScriptStatus.pending;
                        alloc.Script.UpdatedAt = DateTime.UtcNow;
                    }
                }

                await _context.SaveChangesAsync();
                _logger.LogInformation("Reassigned {Count} overdue daily allocations for university {UniversityId}", expiredAllocations.Count, universityId);
                return expiredAllocations.Count;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error while performing reassignment for university {UniversityId}", universityId);
                return 0;
            }
        }

        public async Task<(bool success, int allocatedCount, int reassignedCount, string message)> PerformDailyAllocationForUniversityAsync(int universityId)
        {
            string lockKey = $"osm_daily_alloc_{universityId}";
            await _dailyAllocationLock.WaitAsync();
            bool dbLockAcquired = false;
            try
            {
                dbLockAcquired = await AcquireDistributedLockAsync(lockKey, 15);
                using var transaction = await _context.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead);

                var assignType = await _context.AssignmentTypes
                    .Where(at => at.UniversityId == universityId)
                    .OrderByDescending(at => at.UpdatedAt)
                    .FirstOrDefaultAsync();

                if (assignType == null)
                {
                    assignType = await _context.AssignmentTypes
                        .Where(at => at.UniversityId == null)
                        .OrderByDescending(at => at.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                if (assignType == null)
                {
                    return (false, 0, 0, $"No AssignmentType configuration found for university ID {universityId}.");
                }

                if (string.IsNullOrWhiteSpace(assignType.Type) ||
                    (!assignType.Type.Contains("Daily", StringComparison.OrdinalIgnoreCase) &&
                     !assignType.Type.Contains("daily", StringComparison.OrdinalIgnoreCase)))
                {
                    return (false, 0, 0, $"University ID {universityId} assignment type is '{assignType.Type}', not 'Daily allocation'.");
                }

                int dailyLimit = assignType.DailyLimit > 0 ? assignType.DailyLimit : 30;
                int reassignmentHours = (assignType.ReassignmentHours.HasValue && assignType.ReassignmentHours.Value > 0) ? assignType.ReassignmentHours.Value : 24;

                // 1. Reassign expired allocations first (after reassignment hours have elapsed)
                int reassignedCount = await PerformReassignmentForUniversityAsync(universityId);

                // 2. Find pending unassigned & unmarked scripts belonging to active papers & projects of this university
                var pendingScripts = await _context.Scripts
                    .AsTracking()
                    .Include(s => s.ProjectPaper)
                        .ThenInclude(pp => pp.Paper)
                    .Include(s => s.ProjectPaper)
                        .ThenInclude(pp => pp.Project)
                    .Where(s => s.ProjectPaper != null &&
                                s.ProjectPaper.IsActive &&
                                s.ProjectPaper.Project != null &&
                                s.ProjectPaper.Project.IsActive &&
                                s.ProjectPaper.Project.AutoAllocationEnabled &&
                                ((s.ProjectPaper.Paper != null && s.ProjectPaper.Paper.UniversityId == universityId) ||
                                 (s.ProjectPaper.Project != null && s.ProjectPaper.Project.UniversityId == universityId)) &&
                                (s.Status == ScriptStatus.pending || (s.Status != ScriptStatus.completed && !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus))) &&
                                !_context.Markings.Any(m => m.ScriptId == s.Id && m.Status == MarkingStatus.submitted) &&
                                !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus))
                    .ToListAsync();

                if (!pendingScripts.Any())
                {
                    if (reassignedCount > 0)
                    {
                        await transaction.CommitAsync();
                    }
                    return (true, 0, reassignedCount, reassignedCount > 0 
                        ? $"Reassigned {reassignedCount} expired allocation(s). No pending scripts found for university {universityId}. No allocation performed."
                        : $"No pending scripts found for university {universityId}. No allocation performed.");
                }

                // 3. Evaluate readiness strictly per ProjectPaperId (sections configured + BatchId, QP PDF uploaded, examiners assigned)
                var candidateProjectPapers = pendingScripts
                    .Where(s => s.ProjectPaper != null && s.ProjectPaper.ProjectId > 0)
                    .Select(s => s.ProjectPaper!)
                    .DistinctBy(pp => pp.Id)
                    .ToList();

                var candidatePaperIds = candidateProjectPapers.Select(pp => pp.Id).ToList();
                var assignedPaperIds = await _context.PaperExaminers
                    .Where(pe => candidatePaperIds.Contains(pe.ProjectPaperId) && pe.IsActive && pe.Examiner != null && pe.Examiner.IsActive)
                    .Select(pe => pe.ProjectPaperId)
                    .Distinct()
                    .ToListAsync();

                var assignedPaperIdSet = new HashSet<int>(assignedPaperIds);
                var readyProjectPaperIds = new HashSet<int>();
                var unreadyPapersInfo = new List<string>();

                foreach (var pp in candidateProjectPapers)
                {
                    var missingReasons = GetMissingReadinessReasons(pp, assignedPaperIdSet);
                    if (missingReasons.Any())
                    {
                        string label = FormatProjectPaperLabel(pp);
                        string reasonText = string.Join(", ", missingReasons);
                        unreadyPapersInfo.Add($"{label}: {reasonText}");
                        _logger.LogInformation("Daily allocation skipped for {PaperLabel}: missing {Missing}",
                            label, reasonText);
                        continue;
                    }

                    readyProjectPaperIds.Add(pp.Id);
                }

                var eligibleScripts = pendingScripts
                    .Where(s => readyProjectPaperIds.Contains(s.ProjectPaperId))
                    .ToList();

                if (!eligibleScripts.Any())
                {
                    if (reassignedCount > 0)
                    {
                        await transaction.CommitAsync();
                    }
                    string info = unreadyPapersInfo.Any()
                        ? $" Cannot allocate: each paper must have sections configured with a batch, a question paper PDF uploaded, and active examiners assigned. Unready papers: {string.Join("; ", unreadyPapersInfo)}."
                        : " No eligible project papers found with configured sections/batch, question paper PDF, and assigned examiners.";
                    return (false, 0, reassignedCount, $"No scripts allocated for university {universityId}.{info}");
                }

                // 4. Group eligible scripts by ProjectPaperId
                var scriptsByProjectPaper = eligibleScripts
                    .Where(s => s.ProjectPaperId > 0)
                    .GroupBy(s => s.ProjectPaperId)
                    .ToDictionary(g => g.Key, g => g.ToList());

                var eligibleProjectPaperIds = scriptsByProjectPaper.Keys.ToList();

                // 5. Look up assigned examiners for these project papers from PaperExaminers table
                var paperExaminersEntries = await _context.PaperExaminers
                    .Include(pe => pe.Examiner)
                    .Where(pe => eligibleProjectPaperIds.Contains(pe.ProjectPaperId) && pe.IsActive && pe.Examiner != null && pe.Examiner.IsActive)
                    .ToListAsync();

                var paperExaminersMap = paperExaminersEntries
                    .GroupBy(pe => pe.ProjectPaperId)
                    .ToDictionary(g => g.Key, g => g.Select(pe => pe.Examiner).DistinctBy(e => e.Id).ToList());

                var allAssignedExaminers = paperExaminersMap.Values.SelectMany(list => list).DistinctBy(e => e.Id).ToList();
                if (!allAssignedExaminers.Any())
                {
                    if (reassignedCount > 0)
                    {
                        await transaction.CommitAsync();
                    }
                    return (false, 0, reassignedCount, $"No active examiners assigned in PaperExaminers table for the eligible project papers of university {universityId}. Please assign examiners to papers first.");
                }

                var examinerIds = allAssignedExaminers.Select(e => e.Id).ToList();
                var examinerActiveAllocCounts = await _context.Allocations
                    .Where(a => examinerIds.Contains(a.ExaminerId) && 
                                a.AssignmentStatus && 
                                !_context.Markings.Any(m => m.AllocationId == a.AllocationId && m.Status == MarkingStatus.submitted))
                    .GroupBy(a => a.ExaminerId)
                    .Select(g => new { ExaminerId = g.Key, Count = g.Count() })
                    .ToDictionaryAsync(g => g.ExaminerId, g => g.Count);

                var examinerCapacity = allAssignedExaminers.ToDictionary(
                    e => e.Id,
                    e => Math.Max(0, dailyLimit - (examinerActiveAllocCounts.ContainsKey(e.Id) ? examinerActiveAllocCounts[e.Id] : 0))
                );

                int totalAllocated = 0;
                var newAllocations = new List<Allocation>();
                var updatedScripts = new List<Script>();

                // 6. For each ProjectPaperId, allocate its scripts ONLY to examiners assigned to this ProjectPaperId in PaperExaminers
                foreach (var kvp in scriptsByProjectPaper)
                {
                    int projectPaperId = kvp.Key;
                    var paperScripts = kvp.Value;

                    if (!paperExaminersMap.TryGetValue(projectPaperId, out var paperExaminers) || !paperExaminers.Any())
                    {
                        continue;
                    }

                    DistributeDailyForPaper(
                        paperScripts,
                        paperExaminers,
                        examinerCapacity,
                        dailyLimit,
                        reassignmentHours,
                        newAllocations,
                        updatedScripts,
                        ref totalAllocated);
                }

                if (newAllocations.Any())
                {
                    await _context.Allocations.AddRangeAsync(newAllocations);
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();

                string msg = $"Successfully allocated {totalAllocated} script(s) to examiners from PaperExaminers with daily limit {dailyLimit} and reassigned {reassignedCount} expired allocations (after {reassignmentHours}h limit).";
                if (unreadyPapersInfo.Any())
                {
                    msg += $" Note: {unreadyPapersInfo.Count} project paper(s) skipped because readiness requirements are incomplete: {string.Join("; ", unreadyPapersInfo)}.";
                }

                return (true, totalAllocated, reassignedCount, msg);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error executing Daily Allocation for university {UniversityId}", universityId);
                return (false, 0, 0, ex.Message);
            }
            finally
            {
                if (dbLockAcquired)
                {
                    await ReleaseDistributedLockAsync(lockKey);
                }
                _dailyAllocationLock.Release();
            }
        }

        public async Task<(bool success, int allocatedCount, string message)> PerformEqualDistributionForUniversityAsync(int universityId)
        {
            string lockKey = $"osm_equal_alloc_{universityId}";
            await _distributionLock.WaitAsync();
            bool dbLockAcquired = false;
            try
            {
                dbLockAcquired = await AcquireDistributedLockAsync(lockKey, 15);
                using var transaction = await _context.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead);

                var assignType = await _context.AssignmentTypes
                    .Where(at => at.UniversityId == universityId)
                    .OrderByDescending(at => at.UpdatedAt)
                    .FirstOrDefaultAsync();

                if (assignType == null)
                {
                    assignType = await _context.AssignmentTypes
                        .Where(at => at.UniversityId == null)
                        .OrderByDescending(at => at.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                if (assignType == null)
                {
                    return (false, 0, $"No AssignmentType configuration found for university ID {universityId}.");
                }

                if (string.IsNullOrWhiteSpace(assignType.Type) ||
                    (!assignType.Type.Contains("Equal", StringComparison.OrdinalIgnoreCase) &&
                     !assignType.Type.Contains("equal", StringComparison.OrdinalIgnoreCase)))
                {
                    return (false, 0, $"University ID {universityId} assignment type is '{assignType.Type}', not 'Equal Distribution'.");
                }

                var deadline = assignType.CompletionDate.HasValue
                    ? (assignType.CompletionDate.Value.TimeOfDay == TimeSpan.Zero
                        ? assignType.CompletionDate.Value.Date.AddDays(1).AddTicks(-1)
                        : assignType.CompletionDate.Value)
                    : DateTime.UtcNow.AddDays(7);

                bool crossedCompletionDate = DateTime.UtcNow > deadline;
                int reassignedCount = 0;

                if (crossedCompletionDate)
                {
                    // Equal distribution crossed completion date:
                    // 1. Set assignmentstatus in allocation table as 0 (false) for scripts NOT in markings table
                    var expiredAllocations = await _context.Allocations
                        .AsTracking()
                        .Include(a => a.Script)
                        .Where(a => a.AssignmentStatus &&
                                    (a.Deadline.HasValue ? a.Deadline.Value <= DateTime.UtcNow : a.AllocatedAt <= deadline) &&
                                    ((a.Script.ProjectPaper.Paper != null && a.Script.ProjectPaper.Paper.UniversityId == universityId) ||
                                     (a.Script.ProjectPaper.Project != null && a.Script.ProjectPaper.Project.UniversityId == universityId)) &&
                                    !_context.Markings.Any(m => m.ScriptId == a.ScriptId) &&
                                    a.Script.Status != ScriptStatus.completed)
                        .ToListAsync();

                    if (expiredAllocations.Any())
                    {
                        foreach (var alloc in expiredAllocations)
                        {
                            alloc.AssignmentStatus = false;
                            alloc.Status = AllocationStatus.cancelled;

                            if (alloc.Script != null)
                            {
                                alloc.Script.Status = ScriptStatus.pending;
                                alloc.Script.UpdatedAt = DateTime.UtcNow;
                            }
                        }

                        await _context.SaveChangesAsync();
                        reassignedCount = expiredAllocations.Count;
                        _logger.LogInformation("Equal distribution crossed completion date {Deadline:yyyy-MM-dd}. Deactivated {Count} incomplete allocation(s) for university {UniversityId}",
                            deadline, reassignedCount, universityId);
                    }

                    // 2. Extend completion date for next cycle
                    int cycleDays = 7;
                    if (assignType.CompletionDate.HasValue)
                    {
                        var duration = (assignType.CompletionDate.Value.Date - assignType.CreatedAt.Date).TotalDays;
                        if (duration >= 1)
                        {
                            cycleDays = (int)Math.Round(duration);
                        }
                    }

                    var newCompletionDate = DateTime.UtcNow.Date.AddDays(cycleDays).AddDays(1).AddTicks(-1);
                    assignType.CompletionDate = newCompletionDate;
                    assignType.UpdatedAt = DateTime.UtcNow;
                    _context.AssignmentTypes.Update(assignType);
                    await _context.SaveChangesAsync();

                    deadline = newCompletionDate;
                }

                // 3. Find all active project papers in active projects for this university
                var allProjectPapers = await _context.ProjectPapers
                    .Include(pp => pp.Paper)
                    .Include(pp => pp.Project)
                    .Where(pp => pp.IsActive &&
                                 pp.Project != null &&
                                 pp.Project.IsActive &&
                                 pp.Project.AutoAllocationEnabled &&
                                 ((pp.Paper != null && pp.Paper.UniversityId == universityId) ||
                                  (pp.Project != null && pp.Project.UniversityId == universityId)))
                    .ToListAsync();

                if (!allProjectPapers.Any())
                {
                    if (crossedCompletionDate)
                    {
                        await transaction.CommitAsync();
                    }
                    return (true, 0, $"No active project papers found for university {universityId}.");
                }

                var allProjectPaperIds = allProjectPapers.Select(pp => pp.Id).ToList();
                var assignedPaperIds = await _context.PaperExaminers
                    .Where(pe => allProjectPaperIds.Contains(pe.ProjectPaperId) && pe.IsActive && pe.Examiner != null && pe.Examiner.IsActive)
                    .Select(pe => pe.ProjectPaperId)
                    .Distinct()
                    .ToListAsync();

                var assignedPaperIdSet = new HashSet<int>(assignedPaperIds);
                var eligibleProjectPaperIds = new List<int>();
                var unreadyPapersInfo = new List<string>();

                // Evaluate readiness strictly per ProjectPaperId (sections configured + BatchId, QP PDF uploaded, examiners assigned)
                foreach (var pp in allProjectPapers)
                {
                    var missingReasons = GetMissingReadinessReasons(pp, assignedPaperIdSet);
                    if (missingReasons.Any())
                    {
                        string label = FormatProjectPaperLabel(pp);
                        string reasonText = string.Join(", ", missingReasons);
                        unreadyPapersInfo.Add($"{label}: {reasonText}");
                        _logger.LogInformation("Equal distribution skipped for {PaperLabel}: missing {Missing}",
                            label, reasonText);
                        continue;
                    }

                    eligibleProjectPaperIds.Add(pp.Id);
                }

                if (!eligibleProjectPaperIds.Any())
                {
                    if (crossedCompletionDate)
                    {
                        await transaction.CommitAsync();
                    }
                    string info = unreadyPapersInfo.Any()
                        ? $" Cannot allocate: each paper must have sections configured with a batch, a question paper PDF uploaded, and active examiners assigned. Unready papers: {string.Join("; ", unreadyPapersInfo)}."
                        : " No eligible project papers found with configured sections/batch, question paper PDF, and assigned examiners.";
                    return (false, 0, $"No scripts distributed for university {universityId}.{info}");
                }

                // 4. Look up assigned examiners for eligible project papers from PaperExaminers
                var paperExaminersEntries = await _context.PaperExaminers
                    .Include(pe => pe.Examiner)
                    .Where(pe => eligibleProjectPaperIds.Contains(pe.ProjectPaperId) && pe.IsActive && pe.Examiner != null && pe.Examiner.IsActive)
                    .ToListAsync();

                var paperExaminersMap = paperExaminersEntries
                    .GroupBy(pe => pe.ProjectPaperId)
                    .ToDictionary(g => g.Key, g => g.Select(pe => pe.Examiner).DistinctBy(e => e.Id).ToList());

                int totalAllocated = 0;
                int totalRebalanced = 0;
                var newAllocations = new List<Allocation>();
                var allocationsToCancel = new List<Allocation>();
                var updatedScripts = new List<Script>();

                // 5. For each eligible ProjectPaperId, distribute its scripts equally among examiners assigned to this ProjectPaperId
                foreach (var projectPaperId in eligibleProjectPaperIds)
                {
                    if (!paperExaminersMap.TryGetValue(projectPaperId, out var paperExaminers) || !paperExaminers.Any())
                    {
                        continue;
                    }

                    var (paperAllocated, paperRebalanced) = await DistributeEquallyForPaperAsync(
                        projectPaperId,
                        paperExaminers,
                        deadline,
                        newAllocations,
                        allocationsToCancel,
                        updatedScripts);

                    totalAllocated += paperAllocated;
                    totalRebalanced += paperRebalanced;
                }

                if (newAllocations.Any())
                {
                    await _context.Allocations.AddRangeAsync(newAllocations);
                }

                if (allocationsToCancel.Any() || newAllocations.Any() || updatedScripts.Any() || _context.ChangeTracker.HasChanges())
                {
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();

                if (totalAllocated == 0 && totalRebalanced == 0)
                {
                    string noChangeMsg = $"Equal distribution is active until {deadline:yyyy-MM-dd}. All scripts for eligible project papers are already equally distributed among assigned examiners.";
                    if (unreadyPapersInfo.Any())
                    {
                        noChangeMsg += $" Note: {unreadyPapersInfo.Count} project paper(s) skipped because readiness requirements are incomplete: {string.Join("; ", unreadyPapersInfo)}.";
                    }
                    return (true, 0, noChangeMsg);
                }

                string msg = $"Successfully equally distributed {totalAllocated} script(s) (with {totalRebalanced} rebalanced) across assigned examiners with deadline {deadline:yyyy-MM-dd}.";
                if (reassignedCount > 0)
                {
                    msg += $" (Reassigned {reassignedCount} expired allocations from crossed completion date).";
                }
                if (unreadyPapersInfo.Any())
                {
                    msg += $" Note: {unreadyPapersInfo.Count} project paper(s) skipped because readiness requirements are incomplete: {string.Join("; ", unreadyPapersInfo)}.";
                }

                return (true, totalAllocated, msg);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error executing Equal Distribution for university {UniversityId}", universityId);
                return (false, 0, ex.Message);
            }
            finally
            {
                if (dbLockAcquired)
                {
                    await ReleaseDistributedLockAsync(lockKey);
                }
                _distributionLock.Release();
            }
        }

        private async Task<(int allocatedCount, int rebalancedCount)> DistributeEquallyForPaperAsync(
            int projectPaperId,
            List<User> examiners,
            DateTime deadline,
            List<Allocation> newAllocations,
            List<Allocation> allocationsToCancel,
            List<Script> updatedScripts)
        {
            if (!examiners.Any()) return (0, 0);

            int localAllocated = 0;
            int localRebalanced = 0;

            // 1. Fetch uncompleted scripts for this paper (include ProjectPaper so ProjectId and BatchId are available)
            var paperScripts = await _context.Scripts
                .AsTracking()
                .Include(s => s.ProjectPaper)
                .Where(s => s.ProjectPaperId == projectPaperId && s.Status != ScriptStatus.completed)
                .ToListAsync();

            if (!paperScripts.Any()) return (0, 0);

            foreach (var ps in paperScripts)
            {
                if (!ps.BatchId.HasValue && ps.ProjectPaper?.BatchId != null)
                {
                    ps.BatchId = ps.ProjectPaper.BatchId;
                    ps.UpdatedAt = DateTime.UtcNow;
                }
            }

            var scriptIds = paperScripts.Select(s => s.Id).ToList();

            // 2. Exclude scripts that are already submitted in Markings (evaluations finalized)
            var submittedScriptIds = await _context.Markings
                .Where(m => scriptIds.Contains(m.ScriptId) && m.Status == MarkingStatus.submitted)
                .Select(m => m.ScriptId)
                .Distinct()
                .ToListAsync();

            var submittedSet = new HashSet<int>(submittedScriptIds);
            var availableScripts = paperScripts.Where(s => !submittedSet.Contains(s.Id)).ToList();

            if (!availableScripts.Any()) return (0, 0);

            // 3. Markings in progress (draft / not submitted yet) — keep with examiner who started marking
            var inProgressMarkings = await _context.Markings
                .Where(m => scriptIds.Contains(m.ScriptId) && m.Status != MarkingStatus.submitted)
                .Select(m => new { m.ScriptId, m.ExaminerId })
                .ToListAsync();
            var inProgressExaminerMap = inProgressMarkings
                .GroupBy(m => m.ScriptId)
                .ToDictionary(g => g.Key, g => g.First().ExaminerId);

            // 4. Calculate target shares per examiner
            // Odd numbers are handled cleanly:
            // e.g. 11 scripts / 2 examiners => baseShare = 5, remainder = 1 => 6, 5
            // e.g. 13 scripts / 2 examiners => baseShare = 6, remainder = 1 => 7, 6
            // e.g. 11 scripts / 3 examiners => baseShare = 3, remainder = 2 => 4, 4, 3
            // e.g. 1 script / 2 examiners => 1, 0
            int n = availableScripts.Count;
            int m = examiners.Count;
            int baseShare = n / m;
            int remainder = n % m;

            var targetMap = new Dictionary<int, int>();
            for (int i = 0; i < m; i++)
            {
                targetMap[examiners[i].Id] = baseShare + (i < remainder ? 1 : 0);
            }

            // 5. Query active allocations for this paper
            var activeAllocations = await _context.Allocations
                .AsTracking()
                .Include(a => a.Script)
                .Where(a => scriptIds.Contains(a.ScriptId) && a.AssignmentStatus)
                .ToListAsync();

            // De-duplicate if multiple active allocations exist for a script
            var activeByScript = new Dictionary<int, Allocation>();
            foreach (var alloc in activeAllocations)
            {
                if (activeByScript.TryGetValue(alloc.ScriptId, out var existing))
                {
                    bool allocInProgress = inProgressExaminerMap.TryGetValue(alloc.ScriptId, out var ex1) && alloc.ExaminerId == ex1;
                    bool existingInProgress = inProgressExaminerMap.TryGetValue(existing.ScriptId, out var ex2) && existing.ExaminerId == ex2;

                    Allocation toKeep, toDeactivate;
                    if (allocInProgress && !existingInProgress)
                    {
                        toKeep = alloc;
                        toDeactivate = existing;
                    }
                    else if (existingInProgress && !allocInProgress)
                    {
                        toKeep = existing;
                        toDeactivate = alloc;
                    }
                    else if (alloc.AllocatedAt > existing.AllocatedAt)
                    {
                        toKeep = alloc;
                        toDeactivate = existing;
                    }
                    else
                    {
                        toKeep = existing;
                        toDeactivate = alloc;
                    }

                    toDeactivate.AssignmentStatus = false;
                    toDeactivate.Status = AllocationStatus.cancelled;
                    allocationsToCancel.Add(toDeactivate);
                    activeByScript[alloc.ScriptId] = toKeep;
                }
                else
                {
                    activeByScript[alloc.ScriptId] = alloc;
                }
            }

            var assignedExaminerIds = examiners.Select(e => e.Id).ToHashSet();
            var retainedScriptIds = new HashSet<int>();
            var examinerRetainedCount = examiners.ToDictionary(e => e.Id, _ => 0);
            var excessAllocationsToReassign = new List<Allocation>();

            // A: Retain allocations for currently assigned examiners up to their target
            foreach (var examiner in examiners)
            {
                int target = targetMap[examiner.Id];
                var exAllocs = activeByScript.Values
                    .Where(a => a.AssignmentStatus && a.ExaminerId == examiner.Id)
                    .OrderByDescending(a => inProgressExaminerMap.ContainsKey(a.ScriptId)) // Prioritize keeping in-progress evaluations
                    .ThenBy(a => a.AllocatedAt)
                    .ToList();

                // Keep in-progress first, and keep up to target
                int inProgressCount = exAllocs.Count(a => inProgressExaminerMap.ContainsKey(a.ScriptId));
                int keepCount = Math.Min(exAllocs.Count, Math.Max(target, inProgressCount));

                var kept = exAllocs.Take(keepCount).ToList();
                var excess = exAllocs.Skip(keepCount).ToList();

                foreach (var alloc in kept)
                {
                    retainedScriptIds.Add(alloc.ScriptId);
                }
                examinerRetainedCount[examiner.Id] = kept.Count;

                // Collect excess allocations for reassigning directly in-place to other examiners
                excessAllocationsToReassign.AddRange(excess);
            }

            // B: Collect allocations belonging to examiners NO LONGER assigned to this paper
            var foreignAllocs = activeByScript.Values
                .Where(a => a.AssignmentStatus && !assignedExaminerIds.Contains(a.ExaminerId))
                .ToList();

            excessAllocationsToReassign.AddRange(foreignAllocs);

            // C: Find scripts that have NO active allocation in the database at all
            var unallocatedScripts = availableScripts
                .Where(s => !activeByScript.ContainsKey(s.Id))
                .ToList();

            // 6. Allocate to examiners that are below target:
            // First REUSE & REASSIGN existing excess allocation rows in-place (updates ExaminerId without creating ghost cancelled rows)
            // Then allocate truly unallocated scripts with new Allocation rows
            int excessIndex = 0;
            int unallocatedIndex = 0;
            var now = DateTime.UtcNow;

            foreach (var examiner in examiners)
            {
                int currentCount = examinerRetainedCount[examiner.Id];
                int target = targetMap[examiner.Id];
                int needed = Math.Max(0, target - currentCount);

                for (int k = 0; k < needed; k++)
                {
                    if (excessIndex < excessAllocationsToReassign.Count)
                    {
                        // In-place transfer: update existing allocation row to new examiner
                        var allocToReassign = excessAllocationsToReassign[excessIndex++];
                        allocToReassign.ExaminerId = examiner.Id;
                        allocToReassign.AllocatedAt = now;
                        allocToReassign.Deadline = deadline;
                        allocToReassign.Status = AllocationStatus.allocated;
                        allocToReassign.AssignmentStatus = true;

                        if (allocToReassign.Script != null)
                        {
                            allocToReassign.Script.Status = ScriptStatus.allocated;
                            allocToReassign.Script.UpdatedAt = now;
                            updatedScripts.Add(allocToReassign.Script);
                        }

                        allocationsToCancel.Add(allocToReassign); // UpdateRange will update this row in DB
                        examinerRetainedCount[examiner.Id]++;
                        localRebalanced++;
                    }
                    else if (unallocatedIndex < unallocatedScripts.Count)
                    {
                        // Brand new allocation for a previously unallocated script
                        var script = unallocatedScripts[unallocatedIndex++];
                        var newAlloc = new Allocation
                        {
                            ScriptId = script.Id,
                            ExaminerId = examiner.Id,
                            ProjectId = script.ProjectId ?? script.ProjectPaper?.ProjectId,
                            AllocatedAt = now,
                            Deadline = deadline,
                            Status = AllocationStatus.allocated,
                            AssignmentStatus = true
                        };

                        newAllocations.Add(newAlloc);
                        if (!script.BatchId.HasValue && script.ProjectPaper?.BatchId != null)
                        {
                            script.BatchId = script.ProjectPaper.BatchId;
                        }
                        script.Status = ScriptStatus.allocated;
                        script.UpdatedAt = now;
                        updatedScripts.Add(script);
                        examinerRetainedCount[examiner.Id]++;
                        localAllocated++;
                    }
                }
            }

            // 7. If any excess allocation could not be reassigned (e.g. paper scripts reduced or 0 examiners left):
            // Only then deactivate/cancel them
            while (excessIndex < excessAllocationsToReassign.Count)
            {
                var leftover = excessAllocationsToReassign[excessIndex++];
                leftover.AssignmentStatus = false;
                leftover.Status = AllocationStatus.cancelled;

                if (leftover.Script != null)
                {
                    leftover.Script.Status = ScriptStatus.pending;
                    leftover.Script.UpdatedAt = now;
                    updatedScripts.Add(leftover.Script);
                }

                allocationsToCancel.Add(leftover);
                localRebalanced++;
            }

            // 8. Fail-safe: if any unallocated script remains, round-robin to examiners with lowest count
            while (unallocatedIndex < unallocatedScripts.Count)
            {
                var script = unallocatedScripts[unallocatedIndex++];
                var examiner = examiners
                    .OrderBy(e => examinerRetainedCount[e.Id])
                    .First();

                var newAlloc = new Allocation
                {
                    ScriptId = script.Id,
                    ExaminerId = examiner.Id,
                    ProjectId = script.ProjectId ?? script.ProjectPaper?.ProjectId,
                    AllocatedAt = now,
                    Deadline = deadline,
                    Status = AllocationStatus.allocated,
                    AssignmentStatus = true
                };

                newAllocations.Add(newAlloc);
                if (!script.BatchId.HasValue && script.ProjectPaper?.BatchId != null)
                {
                    script.BatchId = script.ProjectPaper.BatchId;
                }
                script.Status = ScriptStatus.allocated;
                script.UpdatedAt = now;
                updatedScripts.Add(script);
                examinerRetainedCount[examiner.Id]++;
                localAllocated++;
            }

            return (localAllocated, localRebalanced);
        }

        private static void DistributeDailyForPaper(
            List<Script> paperScripts,
            List<User> paperExaminers,
            Dictionary<int, int> examinerCapacity,
            int dailyLimit,
            int reassignmentHours,
            List<Allocation> newAllocations,
            List<Script> updatedScripts,
            ref int totalAllocated)
        {
            if (!paperExaminers.Any() || !paperScripts.Any()) return;

            // Examiners with remaining daily capacity, ordered by who has received fewest today
            var eligibleExaminers = paperExaminers
                .Where(e => examinerCapacity.ContainsKey(e.Id) && examinerCapacity[e.Id] > 0)
                .OrderBy(e => dailyLimit - examinerCapacity[e.Id])
                .ToList();

            if (!eligibleExaminers.Any()) return;

            int totalCapacity = eligibleExaminers.Sum(e => examinerCapacity[e.Id]);
            int countToAllocate = Math.Min(paperScripts.Count, totalCapacity);
            if (countToAllocate <= 0) return;

            int examinerCount = eligibleExaminers.Count;
            int baseShare = countToAllocate / examinerCount;
            int remainder = countToAllocate % examinerCount;

            // Remainder distribution: e.g., 11 scripts / 3 examiners => 4, 4, 3
            var assignedShares = new int[examinerCount];
            for (int i = 0; i < examinerCount; i++)
            {
                assignedShares[i] = baseShare + (i < remainder ? 1 : 0);
            }

            // Cap by each examiner's remaining capacity and redistribute any excess
            for (int i = 0; i < examinerCount; i++)
            {
                var examiner = eligibleExaminers[i];
                if (assignedShares[i] > examinerCapacity[examiner.Id])
                {
                    int overflow = assignedShares[i] - examinerCapacity[examiner.Id];
                    assignedShares[i] = examinerCapacity[examiner.Id];

                    for (int j = 0; j < examinerCount && overflow > 0; j++)
                    {
                        if (j != i && assignedShares[j] < examinerCapacity[eligibleExaminers[j].Id])
                        {
                            int space = examinerCapacity[eligibleExaminers[j].Id] - assignedShares[j];
                            int add = Math.Min(space, overflow);
                            assignedShares[j] += add;
                            overflow -= add;
                        }
                    }
                }
            }

            int scriptIndex = 0;
            for (int i = 0; i < examinerCount; i++)
            {
                var examiner = eligibleExaminers[i];
                int share = assignedShares[i];

                for (int j = 0; j < share; j++)
                {
                    if (scriptIndex >= paperScripts.Count) break;

                    var script = paperScripts[scriptIndex++];
                    var allocation = new Allocation
                    {
                        ScriptId = script.Id,
                        ExaminerId = examiner.Id,
                        ProjectId = script.ProjectId ?? script.ProjectPaper?.ProjectId,
                        AllocatedAt = DateTime.UtcNow,
                        Deadline = DateTime.UtcNow.AddHours(reassignmentHours),
                        Status = AllocationStatus.allocated,
                        AssignmentStatus = true
                    };

                    newAllocations.Add(allocation);
                    if (!script.BatchId.HasValue && script.ProjectPaper?.BatchId != null)
                    {
                        script.BatchId = script.ProjectPaper.BatchId;
                    }
                    script.Status = ScriptStatus.allocated;
                    script.UpdatedAt = DateTime.UtcNow;
                    updatedScripts.Add(script);

                    examinerCapacity[examiner.Id]--;
                    totalAllocated++;
                }
            }

            // Fail-safe guarantee for daily allocation: assign any remaining unallocated count to examiners with remaining capacity
            while (scriptIndex < countToAllocate)
            {
                var examiner = eligibleExaminers.FirstOrDefault(e => examinerCapacity[e.Id] > 0);
                if (examiner == null) break;

                var script = paperScripts[scriptIndex++];
                var allocation = new Allocation
                {
                    ScriptId = script.Id,
                    ExaminerId = examiner.Id,
                    ProjectId = script.ProjectId ?? script.ProjectPaper?.ProjectId,
                    AllocatedAt = DateTime.UtcNow,
                    Deadline = DateTime.UtcNow.AddHours(reassignmentHours),
                    Status = AllocationStatus.allocated,
                    AssignmentStatus = true
                };

                newAllocations.Add(allocation);
                if (!script.BatchId.HasValue && script.ProjectPaper?.BatchId != null)
                {
                    script.BatchId = script.ProjectPaper.BatchId;
                }
                script.Status = ScriptStatus.allocated;
                script.UpdatedAt = DateTime.UtcNow;
                updatedScripts.Add(script);

                examinerCapacity[examiner.Id]--;
                totalAllocated++;
            }
        }

        public async Task<(int totalAllocated, int totalReassigned)> PerformDailyAllocationForAllUniversitiesAsync()
        {
            int totalAllocated = 0;
            int totalReassigned = 0;

            try
            {
                // Early check: run checks whenever pending scripts exist OR untouched active allocations are overdue / missing a Deadline
                bool hasPendingScripts = await _context.Scripts
                    .AnyAsync(s => s.Status == ScriptStatus.pending || 
                                  (s.Status != ScriptStatus.completed && !_context.Allocations.Any(a => a.ScriptId == s.Id && a.AssignmentStatus)));
                bool hasOverdueOrNullDeadlineAllocations = await _context.Allocations
                    .AnyAsync(a => a.AssignmentStatus &&
                                   a.Script.Status != ScriptStatus.completed &&
                                   !_context.Markings.Any(m => m.ScriptId == a.ScriptId || m.AllocationId == a.AllocationId) &&
                                   (!a.Deadline.HasValue || a.Deadline.Value <= DateTime.UtcNow));

                if (!hasPendingScripts && !hasOverdueOrNullDeadlineAllocations)
                {
                    _logger.LogDebug("Auto-allocation check: No pending scripts or overdue/unbounded untouched allocations. Skipping cycle.");
                    return (0, 0);
                }

                var allConfigs = await _context.AssignmentTypes
                    .ToListAsync();

                var latestConfigs = allConfigs
                    .Where(at => at.UniversityId.HasValue)
                    .GroupBy(at => at.UniversityId.Value)
                    .Select(g => g.OrderByDescending(at => at.UpdatedAt).First())
                    .ToList();

                var processedUniIds = new HashSet<int>();

                foreach (var config in latestConfigs)
                {
                    int uniId = config.UniversityId.Value;
                    processedUniIds.Add(uniId);

                    if (config.Type != null && config.Type.ToLower().Contains("equal"))
                    {
                        var res = await PerformEqualDistributionForUniversityAsync(uniId);
                        if (!res.success) _logger.LogWarning("Equal distribution did not allocate for university {UniversityId}: {Message}", uniId, res.message);
                        totalAllocated += res.allocatedCount;
                    }
                    else if (config.Type != null && config.Type.ToLower().Contains("daily"))
                    {
                        var res = await PerformDailyAllocationForUniversityAsync(uniId);
                        if (!res.success) _logger.LogWarning("Daily allocation did not allocate for university {UniversityId}: {Message}", uniId, res.message);
                        totalAllocated += res.allocatedCount;
                        totalReassigned += res.reassignedCount;
                    }
                }

                // Check universities using global configuration if present
                var globalConfig = allConfigs
                    .Where(at => at.UniversityId == null)
                    .OrderByDescending(at => at.UpdatedAt)
                    .FirstOrDefault();

                if (globalConfig != null)
                {
                    var otherUniIds = await _context.Universities
                        .Where(u => !processedUniIds.Contains(u.UniversityId))
                        .Select(u => u.UniversityId)
                        .ToListAsync();

                    foreach (var uniId in otherUniIds)
                    {
                        if (globalConfig.Type != null && globalConfig.Type.ToLower().Contains("equal"))
                        {
                            var res = await PerformEqualDistributionForUniversityAsync(uniId);
                            totalAllocated += res.allocatedCount;
                        }
                        else if (globalConfig.Type != null && globalConfig.Type.ToLower().Contains("daily"))
                        {
                            var res = await PerformDailyAllocationForUniversityAsync(uniId);
                            totalAllocated += res.allocatedCount;
                            totalReassigned += res.reassignedCount;
                        }
                    }
                }

                _logger.LogInformation("Automatic allocation cycle completed. Total allocated: {Allocated}, Total reassigned: {Reassigned}", totalAllocated, totalReassigned);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error running Automatic allocation cycle across all universities.");
            }

            return (totalAllocated, totalReassigned);
        }

        public async Task<(bool success, int allocatedCount, string message)> TriggerAutoAllocationForUniversityAsync(int universityId)
        {
            try
            {
                var config = await _context.AssignmentTypes
                    .Where(at => at.UniversityId == universityId)
                    .OrderByDescending(at => at.UpdatedAt)
                    .FirstOrDefaultAsync();

                if (config == null)
                {
                    config = await _context.AssignmentTypes
                        .Where(at => at.UniversityId == null)
                        .OrderByDescending(at => at.UpdatedAt)
                        .FirstOrDefaultAsync();
                }

                if (config == null)
                {
                    return (false, 0, $"No AssignmentType configuration found for university ID {universityId}.");
                }

                if (config.Type != null && config.Type.ToLower().Contains("equal"))
                {
                    var res = await PerformEqualDistributionForUniversityAsync(universityId);
                    return (res.success, res.allocatedCount, res.message);
                }
                else if (config.Type != null && config.Type.ToLower().Contains("daily"))
                {
                    var res = await PerformDailyAllocationForUniversityAsync(universityId);
                    return (res.success, res.allocatedCount, res.message);
                }
                else
                {
                    return (false, 0, $"Unknown assignment type '{config.Type}' for university {universityId}.");
                }
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error running TriggerAutoAllocationForUniversityAsync for university {UniversityId}", universityId);
                return (false, 0, ex.Message);
            }
        }

        public void TriggerAutoAllocationBackground(int? universityId)
        {
            if (!universityId.HasValue || universityId.Value <= 0) return;
            int uniId = universityId.Value;

            // Mark trigger as pending for this university
            _pendingAllocationTriggers[uniId] = 1;

            lock (_coalesceLock)
            {
                if (_runningAllocationTasks.TryGetValue(uniId, out var existingTask) && !existingTask.IsCompleted)
                {
                    // Existing worker is running/debouncing; it will process the queued trigger on its next iteration
                    return;
                }

                _runningAllocationTasks[uniId] = Task.Run(async () =>
                {
                    // Coalesce / debounce rapid sequential triggers (e.g. multi-file bulk uploads)
                    await Task.Delay(500);

                    while (_pendingAllocationTriggers.TryRemove(uniId, out _))
                    {
                        try
                        {
                            using var scope = _scopeFactory.CreateScope();
                            var allocService = scope.ServiceProvider.GetRequiredService<IDailyAllocationService>();
                            await allocService.TriggerAutoAllocationForUniversityAsync(uniId);
                        }
                        catch (Exception ex)
                        {
                            _logger.LogError(ex, "Background auto-allocation failed for university {UniversityId}", uniId);
                        }
                    }
                });
            }
        }

        private static List<string> GetMissingReadinessReasons(ProjectPaper pp, HashSet<int> assignedPaperIdSet)
        {
            var reasons = new List<string>();
            if (!pp.IsSectionConfigured)
                reasons.Add("sections not configured");
            if (!pp.BatchId.HasValue || pp.BatchId.Value <= 0)
                reasons.Add("batch not assigned (BatchId missing)");
            if (string.IsNullOrWhiteSpace(pp.QuestionPaperPdfUrl))
                reasons.Add("question paper PDF not uploaded");
            if (!pp.IsExaminerAssigned || !assignedPaperIdSet.Contains(pp.Id))
                reasons.Add("examiners not assigned");
            return reasons;
        }

        private static string FormatProjectPaperLabel(ProjectPaper pp)
        {
            string paperName = pp.Paper?.PaperName ?? pp.Paper?.PaperCode ?? $"Paper #{pp.PaperId}";
            return $"ProjectPaper #{pp.Id} (Project #{pp.ProjectId}, {paperName})";
        }
    }
}
