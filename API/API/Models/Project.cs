using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System;
using System.Collections.Generic;

namespace API.Models
{
    public class Project
    {
        [Key]
        [DatabaseGenerated(DatabaseGeneratedOption.Identity)]
        public int ProjectId { get; set; }
        [MaxLength(255)]
        public string ProjectName { get; set; }
        public int SessionId { get; set; }
        public Session Session { get; set; }
        public int UniversityId { get; set; }
        public University University { get; set; }
        public bool IsActive { get; set; } = true;
        public bool AutoAllocationEnabled { get; set; } = false;
        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
        public ICollection<ProjectPaper> ProjectPapers { get; set; } = new List<ProjectPaper>();
        public ICollection<Script> Scripts { get; set; } = new List<Script>();
        public ICollection<Allocation> Allocations { get; set; } = new List<Allocation>();
        public ICollection<Marking> Markings { get; set; } = new List<Marking>();
        public ICollection<PaperExaminer> PaperExaminers { get; set; } = new List<PaperExaminer>();
    }
}
