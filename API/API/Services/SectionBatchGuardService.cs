using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using API.Data;
using API.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Distributed;

namespace API.Services
{
    public interface ISectionBatchGuardService
    {
        /// <summary>
        /// Validates whether section batch or configuration updates are allowed for the given ProjectPaper IDs.
        /// Blocks when any script has a submitted marking in Markings, returning the count message.
        /// Otherwise cleans up draft markings (and their QuestionMarks + Redis draft cache) so the new batch applies cleanly.
        /// </summary>
        Task<(bool Allowed, string? ErrorMessage)> ValidateAndCleanupDraftMarkingsAsync(IEnumerable<int> projectPaperIds);
    }

    public class SectionBatchGuardService : ISectionBatchGuardService
    {
        private readonly ApplicationDbContext _context;
        private readonly IDistributedCache _cache;

        public SectionBatchGuardService(ApplicationDbContext context, IDistributedCache cache)
        {
            _context = context;
            _cache = cache;
        }

        public async Task<(bool Allowed, string? ErrorMessage)> ValidateAndCleanupDraftMarkingsAsync(IEnumerable<int> projectPaperIds)
        {
            var ppIds = projectPaperIds?.Where(id => id > 0).Distinct().ToList() ?? new List<int>();
            if (!ppIds.Any())
            {
                return (true, null);
            }

            var markings = await _context.Markings
                .AsNoTracking()
                .Where(m => m.Script != null && ppIds.Contains(m.Script.ProjectPaperId))
                .Select(m => new
                {
                    m.Id,
                    m.ScriptId,
                    m.ExaminerId,
                    m.Status
                })
                .ToListAsync();

            if (!markings.Any())
            {
                return (true, null);
            }

            int submittedCount = markings.Count(m => m.Status == MarkingStatus.submitted);
            if (submittedCount > 0)
            {
                return (false, $"{submittedCount} copie(s) are already evaluated. Cannot update section batch.");
            }

            var draftMarkings = markings
                .Where(m => m.Status == MarkingStatus.draft)
                .ToList();

            if (draftMarkings.Any())
            {
                var draftMarkingIds = draftMarkings.Select(m => m.Id).ToList();
                var draftScriptIds = draftMarkings.Select(m => m.ScriptId).Distinct().ToList();

                // Delete QuestionMarks for these draft markings first, then delete the Marking rows
                await _context.QuestionMarks
                    .Where(qm => draftMarkingIds.Contains(qm.MarkingId))
                    .ExecuteDeleteAsync();

                await _context.Markings
                    .Where(m => draftMarkingIds.Contains(m.Id))
                    .ExecuteDeleteAsync();

                // Reset script mark totals so stale draft totals do not linger
                await _context.Scripts
                    .Where(s => draftScriptIds.Contains(s.Id) && s.Status != ScriptStatus.completed)
                    .ExecuteUpdateAsync(setter => setter
                        .SetProperty(s => s.TotalMarks, 0m)
                        .SetProperty(s => s.Percentage, 0m)
                        .SetProperty(s => s.UpdatedAt, DateTime.UtcNow));

                // Clear cached draft marks & draft annotations for each deleted draft marking
                foreach (var dm in draftMarkings)
                {
                    try
                    {
                        await _cache.RemoveAsync($"draft_marks_{dm.ScriptId}_{dm.ExaminerId}");
                        await _cache.RemoveAsync($"draft_annotations_{dm.ScriptId}_{dm.ExaminerId}");
                        var annoDraftPath = Path.Combine(
                            Directory.GetCurrentDirectory(),
                            "Uploads",
                            "DraftAnnotations",
                            $"{dm.ScriptId}_{dm.ExaminerId}.json");
                        if (File.Exists(annoDraftPath))
                        {
                            File.Delete(annoDraftPath);
                        }
                    }
                    catch
                    {
                        // Ignore cache/file cleanup errors so DB cleanup always succeeds
                    }
                }
            }

            return (true, null);
        }
    }
}
