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

  subjects: {
    fileName: 'subjects_template.xlsx',
    sheetName: 'Subjects',
    columns: [
      { key: 'subjectName', header: 'SubjectName', required: true, type: 'string', width: 28, description: 'Name of the subject', aliases: ['SubName', 'Name'] },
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
      { key: 'paperCode', header: 'PaperCode', required: true, type: 'string', width: 18, description: 'Unique paper code across the database', aliases: ['Code'] },
      { key: 'paperName', header: 'PaperName', required: true, type: 'string', width: 28, description: 'Name of the paper', aliases: ['Name'] },
      { key: 'paperNumber', header: 'PaperNumber', required: false, type: 'int', width: 14, description: 'Paper number (default: 1)', aliases: ['PaperNo'] },
      { key: 'maxMarks', header: 'MaxMarks', required: true, type: 'decimal', width: 14, description: 'Maximum marks (> 0)' },
      { key: 'totalQuestions', header: 'TotalQuestions', required: true, type: 'int', width: 16, description: 'Total questions (> 0)', aliases: ['TotalQs'] },
      { key: 'subjectCodes', header: 'SubjectCodes', required: true, type: 'string', width: 26, description: 'Comma-separated subject code(s) or name(s)', aliases: ['Subjects', 'SubjectCode'] },
      { key: 'sectionBatchId', header: 'SectionBatchId', required: false, type: 'int', width: 16, description: 'Optional Section Master Batch No to link' },
      { key: 'description', header: 'Description', required: false, type: 'string', width: 28, description: 'Optional description' },
      { key: 'isActive', header: 'IsActive', required: false, type: 'boolean', defaultValue: true, width: 12, description: 'True or False (default: True)', aliases: ['Status', 'Active'] },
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
