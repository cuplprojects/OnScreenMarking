using System.Collections.Generic;

namespace API.Models.DTOs
{
    public class UniversityBulkImportDto
    {
        public List<UniversityImportItem> Items { get; set; } = new();
    }

    public class UniversityImportItem
    {
        public string? UniversityName { get; set; }
        public bool? IsActive { get; set; }
        public bool? IsFaceDetectionEnabled { get; set; }
    }

    public class CollegeBulkImportDto
    {
        public List<CollegeImportItem> Items { get; set; } = new();
    }

    public class CollegeImportItem
    {
        public string? CollegeName { get; set; }
        public string? CollegeCode { get; set; }
        public string? CollegeType { get; set; }
        public string? Address { get; set; }
        public string? District { get; set; }
        public bool? IsActive { get; set; }
    }

    public class DepartmentBulkImportDto
    {
        public int? UniversityId { get; set; }
        public List<DepartmentImportItem> Items { get; set; } = new();
    }

    public class DepartmentImportItem
    {
        public string? DepartmentName { get; set; }
        public string? Name { get; set; }
        public bool? IsActive { get; set; }
    }

    public class CourseBulkImportDto
    {
        public int? UniversityId { get; set; }
        public List<CourseImportItem> Items { get; set; } = new();
    }

    public class CourseImportItem
    {
        public string? CourseName { get; set; }
        public string? Name { get; set; }
        public string? CourseType { get; set; }
        public string? Type { get; set; }
        public string? DepartmentName { get; set; }
        public string? SubjectCodes { get; set; }
        public bool? IsActive { get; set; }
    }

    public class SubjectBulkImportDto
    {
        public int? UniversityId { get; set; }
        public List<SubjectImportItem> Items { get; set; } = new();
    }

    public class SubjectImportItem
    {
        public string? SubjectName { get; set; }
        public string? SubName { get; set; }
        public string? SubjectCode { get; set; }
        public string? SubCode { get; set; }
        public string? DepartmentName { get; set; }
        public bool? IsActive { get; set; }
    }

    public class SessionBulkImportDto
    {
        public List<SessionImportItem> Items { get; set; } = new();
    }

    public class SessionImportItem
    {
        public int? FromYear { get; set; }
        public int? ToYear { get; set; }
        public string? SessionName { get; set; }
        public bool? IsActive { get; set; }
    }

    public class ProjectBulkImportDto
    {
        public int? UniversityId { get; set; }
        public List<ProjectImportItem> Items { get; set; } = new();
    }

    public class ProjectImportItem
    {
        public string? ProjectName { get; set; }
        public string? SessionName { get; set; }
        public bool? IsActive { get; set; }
    }

    public class PaperBulkImportDto
    {
        public int? UniversityId { get; set; }
        public List<PaperImportItem> Items { get; set; } = new();
    }

    public class PaperImportItem
    {
        public string? PaperCode { get; set; }
        public string? PaperName { get; set; }
        public int? PaperNumber { get; set; }
        public decimal? MaxMarks { get; set; }
        public int? TotalQuestions { get; set; }
        public string? SubjectCodes { get; set; }
        public int? SectionBatchId { get; set; }
        public string? Description { get; set; }
        public bool? IsActive { get; set; }
    }

    public class SectionMasterBulkImportDto
    {
        public List<SectionMasterImportItem> Items { get; set; } = new();
    }

    public class SectionMasterImportItem
    {
        public string? BatchKey { get; set; }
        public string? SectionName { get; set; }
        public string? Description { get; set; }
        public int? StartQuestion { get; set; }
        public int? EndQuestion { get; set; }
        public decimal? TotalMarks { get; set; }
        public int? MaxQuestionsToAttempt { get; set; }
        public string? QuestionType { get; set; }
    }

    public class QuestionTypeBulkImportDto
    {
        public List<QuestionTypeImportItem> Items { get; set; } = new();
    }

    public class QuestionTypeImportItem
    {
        public string? QuestionTypeName { get; set; }
    }
}
