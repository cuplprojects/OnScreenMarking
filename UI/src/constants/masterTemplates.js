export const MASTER_TEMPLATES = {
  universities: {
    fileName: 'universities_template.xlsx',
    sheetName: 'Universities',
    columns: [
      { key: 'universityName', header: 'UniversityName', required: true, type: 'string', width: 32, description: 'Unique name of the university', aliases: ['Name', 'University'] },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ],
    sampleRows: [
      { universityName: 'Example State University', isActive: 'True' },
    ],
    instructions: [
      'Download the Excel template and fill UniversityName for each row.',
      'University names must be unique; duplicate rows will be skipped.',
      'Save as .xlsx (or .xls/.csv) and upload.',
    ],
  },

  colleges: {
    fileName: 'colleges_template.xlsx',
    sheetName: 'Colleges',
    columns: [
      { key: 'collegeName', header: 'CollegeName', required: true, type: 'string', width: 34, description: 'Unique college name', aliases: ['Name'] },
      { key: 'collegeCode', header: 'CollegeCode', required: true, type: 'string', width: 18, description: 'Unique college code', aliases: ['Code'] },
      { key: 'collegeType', header: 'CollegeType', required: false, type: 'string', width: 20, description: 'e.g. Engineering, Arts & Science', aliases: ['Type'] },
      { key: 'address', header: 'Address', required: false, type: 'string', width: 30, description: 'College address' },
      { key: 'district', header: 'District', required: false, type: 'string', width: 18, description: 'District name' },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ]
  },

  departments: {
    fileName: 'departments_template.xlsx',
    sheetName: 'Departments',
    columns: [
      { key: 'departmentName', header: 'DepartmentName', required: true, type: 'string', width: 30, description: 'Unique department name within the selected university', aliases: ['Name', 'Department'] },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ]
  },

  courses: {
    fileName: 'courses_template.xlsx',
    sheetName: 'Courses',
    columns: [
      { key: 'courseName', header: 'CourseName', required: true, type: 'string', width: 28, description: 'Unique course name within the selected university', aliases: ['Name', 'Course'] },
      { key: 'courseType', header: 'CourseType', required: false, type: 'string', width: 14, description: 'e.g. UG, PG, Diploma (default: UG)', aliases: ['Type'] },
      { key: 'departmentName', header: 'DepartmentName', required: false, type: 'string', width: 24, description: 'Optional department name to link', aliases: ['Department'] },
      { key: 'subjectCodes', header: 'SubjectCodes', required: false, type: 'string', width: 28, description: 'Optional comma-separated subject codes or names', aliases: ['Subjects'] },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ]
  },

  subjects: {
    fileName: 'subjects_template.xlsx',
    sheetName: 'Subjects',
    columns: [
      { key: 'subjectName', header: 'SubjectName', required: true, type: 'string', width: 28, description: 'Unique subject name across the database', aliases: ['SubName', 'Name'] },
      { key: 'subjectCode', header: 'SubjectCode', required: true, type: 'string', width: 18, description: 'Unique subject code across the database', aliases: ['SubCode', 'Code'] },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ]
  },

  sessions: {
    fileName: 'sessions_template.xlsx',
    sheetName: 'Sessions',
    columns: [
      { key: 'fromYear', header: 'FromYear', required: true, type: 'int', width: 14, description: '4-digit start year (e.g. 2025)', aliases: ['StartYear', 'From'] },
      { key: 'toYear', header: 'ToYear', required: true, type: 'int', width: 14, description: '4-digit end year >= FromYear (e.g. 2026)', aliases: ['EndYear', 'To'] },
      { key: 'sessionName', header: 'SessionName', required: false, type: 'string', width: 20, description: 'Optional YYYY-YYYY (auto-built from FromYear-ToYear if blank)', aliases: ['Session'] },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: false, width: 12, description: 'True or False (only one session can remain active)', aliases: ['Status', 'Active'] },
    ]
  },

  projects: {
    fileName: 'projects_template.xlsx',
    sheetName: 'Projects',
    columns: [
      { key: 'projectName', header: 'ProjectName', required: true, type: 'string', width: 32, description: 'Unique project title within the selected university', aliases: ['Name', 'Project'] },
      { key: 'sessionName', header: 'SessionName', required: true, type: 'string', width: 18, description: 'Existing hyphen-separated session (e.g. 2026-2027)', aliases: ['Session'] },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ]
  },

  masterPapers: {
    fileName: 'master_papers_template.xlsx',
    sheetName: 'MasterPapers',
    columns: [
      { key: 'paperCode', header: 'PaperCode', required: true, type: 'string', width: 18, description: 'Unique paper code in the university', aliases: ['Code'] },
      { key: 'paperName', header: 'PaperName', required: true, type: 'string', width: 28, description: 'Unique paper name in the university', aliases: ['Name'] },
      { key: 'paperNumber', header: 'PaperNumber', required: false, type: 'int', width: 14, description: 'Paper number (default: 1)', aliases: ['PaperNo'] },
      { key: 'maxMarks', header: 'MaxMarks', required: true, type: 'decimal', width: 14, description: 'Maximum marks (> 0)' },
      { key: 'totalQuestions', header: 'TotalQuestions', required: true, type: 'int', width: 16, description: 'Total questions (> 0)', aliases: ['TotalQs'] },
      { key: 'subjectCodes', header: 'SubjectCodes', required: true, type: 'string', width: 26, description: 'Comma-separated subject code(s) or name(s)', aliases: ['Subjects', 'SubjectCode'] },
      { key: 'sectionBatchId', header: 'SectionBatchId', required: false, type: 'int', width: 16, description: 'Optional Section Master Batch No to link' },
      { key: 'description', header: 'Description', required: false, type: 'string', width: 28, description: 'Optional description' },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
    ]
  },

  sectionMasters: {
    fileName: 'section_masters_template.xlsx',
    sheetName: 'SectionMasters',
    columns: [
      { key: 'batchKey', header: 'BatchKey', required: true, type: 'string', width: 14, description: 'Rows sharing the same BatchKey are grouped into one batch (e.g. B1)', aliases: ['Batch'] },
      { key: 'sectionName', header: 'SectionName', required: true, type: 'string', width: 20, description: 'Unique section name within the batch (e.g. Section A)', aliases: ['Name', 'Section'] },
      { key: 'description', header: 'Description', required: false, type: 'string', width: 28, description: 'Optional section description' },
      { key: 'startQuestion', header: 'StartQuestion', required: true, type: 'int', width: 15, description: 'Starting question number (>= 1)' },
      { key: 'endQuestion', header: 'EndQuestion', required: true, type: 'int', width: 15, description: 'Ending question number (>= StartQuestion)' },
      { key: 'totalMarks', header: 'TotalMarks', required: true, type: 'decimal', width: 14, description: 'Total marks for this section (> 0)' },
      { key: 'maxQuestionsToAttempt', header: 'MaxQuestionsToAttempt', required: false, type: 'int', width: 22, description: 'Optional max questions to attempt (defaults to all in range)' },
      { key: 'questionType', header: 'QuestionType', required: false, type: 'string', width: 16, description: 'Question type tag e.g. MCQ, SA, LA (default: MCQ)', aliases: ['Type'] },
    ]
  },

  questionTypes: {
    fileName: 'question_types_template.xlsx',
    sheetName: 'QuestionTypes',
    columns: [
      { key: 'questionTypeName', header: 'QuestionTypeName', required: true, type: 'string', width: 28, description: 'Unique question type tag (e.g. MCQ, SA, LA)', aliases: ['Name', 'QuestionType', 'Type'] },
    ]
  },
};
