import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useSearchParams, Link, useNavigate } from "react-router-dom";
import {
  FileText, Plus, Edit2, UserPlus, X, Search, CheckCircle2, XCircle, Trash2,
  ChevronRight, ChevronDown, Filter, Users, User, BookOpen, Layers, Folder, AlertCircle, Copy, Upload, Info, Settings, Loader, FileCheck, Eye, UserCheck, Check, Download, AlertTriangle, Flag, SlidersHorizontal, Hash, Columns, ExternalLink
} from "lucide-react";
import * as XLSX from "xlsx";
import { useAuth } from "../context/AuthContext";
import { setContextId, useContextId } from "../utils/urlContext";
import { useBreadcrumb } from "../context/BreadcrumbContext";
import { decryptId, encryptId } from "../utils/encryption";
import apiCall from "../services/api";
import ProjectConfigHeader from "../components/ProjectConfigHeader";
import subjectService from "../services/subjectService";
import projectService from "../services/projectService";
import paperService from "../services/paperService";
import sectionService from "../services/sectionService";
import message from '../services/messageService';
import { useTable } from "../services/tableService";
import TablePagination from "../components/TablePagination";
import ColumnFilter from "../components/ColumnFilter";

const getInitialsAvatar = (name) => {
  const initial = (name || 'U').trim().charAt(0).toUpperCase() || 'U';
  return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" fill="%230D9488"/><text x="50%" y="54%" font-size="28" font-family="sans-serif" font-weight="600" fill="%23ffffff" dominant-baseline="middle" text-anchor="middle">${encodeURIComponent(initial)}</text></svg>`;
};

const COLUMN_DEFINITIONS = [
  { key: 'paperCode', label: 'Paper Code', default: true },
  { key: 'paperName', label: 'Paper Name', default: true },
  { key: 'catchNo', label: 'Catch No', default: true },
  { key: 'paperNumber', label: 'Paper No', default: true },
  { key: 'subjectName', label: 'Subject', default: true },
  { key: 'totalQuestions', label: 'Total Qs', default: true },
  { key: 'maxMarks', label: 'Max Marks', default: true },
  { key: 'questionPaper', label: 'Question Paper', default: true },
  { key: 'assignedExaminers', label: 'Allotted Examiners', default: true }
];

const DEFAULT_VISIBLE_COLUMNS = COLUMN_DEFINITIONS.reduce((acc, col) => {
  acc[col.key] = col.default;
  return acc;
}, {});

const getSecQuestionsCount = (s) => {
  if (Array.isArray(s?.questions) && s.questions.length > 0) {
    const distinctQ = new Set(s.questions.map(q => String(q.questionNo || '').trim()).filter(Boolean)).size;
    if (distinctQ > 0) return distinctQ;
    return s.questions.length;
  }
  const tq = parseInt(s?.totalQuestions, 10);
  if (!isNaN(tq) && tq > 0) return tq;
  const start = parseInt(s?.startQuestion, 10) || 0;
  const end = parseInt(s?.endQuestion, 10) || 0;
  if (end >= start && end > 0) return end - start + 1;
  return 0;
};

const getSecTotalMarks = (s) => {
  const tm = parseFloat(s?.totalMarks);
  if (!isNaN(tm) && tm > 0) return tm;
  if (Array.isArray(s?.questions) && s.questions.length > 0) {
    const sumMarks = s.questions.reduce((sum, q) => sum + (parseFloat(q.marks) || 0), 0);
    if (sumMarks > 0) return sumMarks;
  }
  return 0;
};

const getBatchSummaryHeadline = (bSections = []) => {
  const sorted = [...(bSections || [])].sort((a, b) => {
    const diff = (parseInt(a.startQuestion, 10) || 0) - (parseInt(b.startQuestion, 10) || 0);
    return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '');
  });

  return sorted.map((s) => {
    const qCount = getSecQuestionsCount(s);
    const totalM = getSecTotalMarks(s);
    const maxAttempt = parseInt(s?.maxQuestionsToAttempt, 10) || qCount;
    const qs = Array.isArray(s?.questions) ? s.questions : [];
    const secShort = s.name || 'Section';

    const distinctPartQNos = new Set();
    const groupsSet = new Set();
    qs.forEach((q) => {
      const qNo = String(q.questionNo || '').trim();
      const partVal = q.part ? String(q.part).trim() : '';
      if (partVal && partVal.toLowerCase() !== 'part' && qNo) {
        distinctPartQNos.add(qNo);
      }
      const gCode = q.optionalGroupCode ? String(q.optionalGroupCode).trim().toUpperCase() : '';
      if (gCode) groupsSet.add(gCode);
    });

    const hasParts = distinctPartQNos.size > 0 || (qs.length > qCount && qCount > 0);
    const hasAttemptLimit = maxAttempt > 0 && qCount > 0 && maxAttempt < qCount;
    const qPart = hasAttemptLimit
      ? `Any ${maxAttempt}/${qCount}`
      : hasParts
        ? `${qCount}Q/${qs.length}pts`
        : `${qCount}Q`;
    const gSuffix = groupsSet.size > 0 ? ` • ${groupsSet.size}G` : '';
    return `${secShort} (${qPart}${gSuffix} • ${totalM}m)`;
  }).join(', ');
};

const SubjectMultiSelect = ({ subjects, selectedSubjects, toggleSubject }) => {
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const selectedCount = selectedSubjects.length;

  return (
    <div className="relative" ref={wrapperRef}>
      <div
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between text-sm font-semibold border border-gray-200 rounded-xl px-3 py-2 bg-gray-50 hover:bg-white focus:bg-white focus:ring-2 focus:ring-teal-500 cursor-pointer outline-none transition-colors"
      >
        <span className={selectedCount === 0 ? "text-gray-400" : "text-gray-900"}>
          {selectedCount === 0 ? "Select Subjects..." : `${selectedCount} subject(s) selected`}
        </span>
        <ChevronDown size={14} className="text-gray-500" />
      </div>

      {isOpen && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-100 rounded-xl shadow-xl z-50 max-h-48 overflow-y-auto custom-scrollbar py-1">
          {subjects.length === 0 ? (
            <div className="px-4 py-3 text-xs text-gray-500 text-center font-semibold">No subjects available</div>
          ) : (
            subjects.map(s => (
              <label key={s.subjectId} className="flex items-center gap-3 cursor-pointer hover:bg-teal-50 px-4 py-2 transition-colors">
                <input
                  type="checkbox"
                  checked={selectedSubjects.includes(s.subjectId)}
                  onChange={() => toggleSubject(s.subjectId)}
                  className="w-3.5 h-3.5 rounded border-gray-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
                />
                <span className="text-gray-700 text-xs font-semibold">{s.subjectName}</span>
              </label>
            ))
          )}
        </div>
      )}
    </div>
  );
};

const formatBytes = (bytes, decimals = 1) => {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

const detectCatchHint = (filename) => {
  if (!filename) return '—';
  const withoutExt = filename.replace(/\.[^/.]+$/, '').trim();
  const cleaned = withoutExt.replace(/^(catch|paper|qp)[_\-\s]*/i, '').trim();
  return cleaned || withoutExt;
};

export default function PapersManagement({ isTab = false }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const projectId = useContextId("projectId");
  const subjectId = useContextId("subjectId");
  const paperIdFromUrl = useContextId("paperId");
  const universityId = useContextId("universityId");
  const editPaperIdFromCtx = useContextId("editPaperId");
  const statusFilterFromUrl = searchParams.get("statusFilter");
  const { userType, universityId: userUniversityId, hasPermission } = useAuth();
  const { setBreadcrumb } = useBreadcrumb();
  const activeUniversityId = userType === "coordinator" ? userUniversityId : universityId;
  const navigate = useNavigate();

  useEffect(() => {
    if (!isTab) {
      const papersPath = userType === 'admin' ? '/admin/papers' : '/papers';
      setBreadcrumb([
        { label: 'Paper Management', path: papersPath, icon: 'FileText' }
      ]);
    }
  }, [userType, isTab, setBreadcrumb]);

  const [subjects, setSubjects] = useState([]);
  const [projects, setProjects] = useState([]);
  const [paperCodeCatch, setPaperCodeCatch] = useState(false);

  useEffect(() => {
    if (!activeUniversityId) return;
    let cancelled = false;
    apiCall(`/Universities/${activeUniversityId}`)
      .then((res) => {
        if (!cancelled) setPaperCodeCatch(Boolean(res?.paperCodeCatch));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeUniversityId]);
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [subjectFilter, setSubjectFilter] = useState("");

  const currentProject = useMemo(() => {
    if (!projectId) return null;
    return projects.find(p => String(p.projectId) === String(projectId));
  }, [projectId, projects]);

  const isProjectInactive = currentProject ? !currentProject.isActive : false;

  // Table state & fetch fn
  const fetchFn = useCallback((params) => {
    if (projectId || activeUniversityId) {
      const searchVal = params.search || '';
      const pageVal = params.page || 1;
      const pageSizeVal = params.pageSize || 10;
      const sortFieldVal = params.sortField || '';
      const sortOrderVal = params.sortOrder || '';
      const statusFilterVal = params.statusFilter || '';
      // We will use the dashboard stats endpoint if projectId exists, otherwise we fallback to getAllPapers
      if (projectId) {
        let url = `/papers/dashboard-stats?projectId=${projectId}&page=${pageVal}&pageSize=${pageSizeVal}&search=${encodeURIComponent(searchVal)}&sortField=${sortFieldVal}&sortOrder=${sortOrderVal}&statusFilter=${statusFilterVal}`;
        const codeFilterVal = params.paperCode || '';
        if (codeFilterVal) url += `&paperCode=${encodeURIComponent(codeFilterVal)}`;
        const nameFilterVal = params.paperName || '';
        if (nameFilterVal) url += `&paperName=${encodeURIComponent(nameFilterVal)}`;
        const catchFilterVal = params.catchNo || '';
        if (catchFilterVal) url += `&catchNo=${encodeURIComponent(catchFilterVal)}`;
        const subjectFilterVal = params.subjectName || '';
        if (subjectFilterVal) {
          if (/^\d+$/.test(subjectFilterVal.trim())) {
            url += `&subjectId=${subjectFilterVal.trim()}`;
          } else {
            url += `&subjectName=${encodeURIComponent(subjectFilterVal.trim())}`;
          }
        }
        const qpStatusVal = params.qpStatus || '';
        if (qpStatusVal) url += `&qpStatus=${encodeURIComponent(qpStatusVal)}`;
        const examinerFilterVal = params.examinerFilter || '';
        if (examinerFilterVal) url += `&examinerFilter=${encodeURIComponent(examinerFilterVal)}`;
        return apiCall(url);
      }
    }
    return Promise.resolve({ items: [], totalCount: 0, page: 1, pageSize: 10, totalPages: 1 });
  }, [projectId, activeUniversityId]);

  const {
    items: papers,
    setItems: setPapers,
    totalCount,
    totalPages,
    page,
    setPage,
    pageSize,
    setPageSize,
    search: tableSearch,
    setSearch: setTableSearch,
    sortField,
    sortOrder,
    handleSort,
    filters,
    setFilter,
    loading: tableLoading,
    refresh: refreshTable
  } = useTable({
    fetchFn,
    initialParams: {
      pageSize: 10,
      filters: { statusFilter: statusFilterFromUrl || '' }
    }
  });

  const [selectedPaperIds, setSelectedPaperIds] = useState([]);
  const [selectionRefSpecs, setSelectionRefSpecs] = useState(null);
  const [activeInnerTab, setActiveInnerTab] = useState('papers-sections'); // 'papers-sections' | 'import-papers' | 'bulk-import'

  // Import functionality state
  const [importProjects, setImportProjects] = useState([]);
  const [selectedSourceProject, setSelectedSourceProject] = useState('');
  const [importPapers, setImportPapers] = useState([]);
  const [selectedImportPaperIds, setSelectedImportPaperIds] = useState([]);
  const [loadingImportProjects, setLoadingImportProjects] = useState(false);
  const [loadingImportPapers, setLoadingImportPapers] = useState(false);
  const [importing, setImporting] = useState(false);

  // Pagination state for import papers
  const [importPage, setImportPage] = useState(1);
  const [importPageSize, setImportPageSize] = useState(10);
  const [importSearchTerm, setImportSearchTerm] = useState('');

  // Bulk import state
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [isUploading, setIsUploading] = useState(false);

  const totalQueueSize = useMemo(() => {
    return selectedFiles.reduce((acc, f) => acc + (f.size || 0), 0);
  }, [selectedFiles]);

  // Bulk Assign Examiner state
  const [bulkPapers, setBulkPapers] = useState([]);
  const [bulkExaminers, setBulkExaminers] = useState([]);
  const [assignedExaminersMap, setAssignedExaminersMap] = useState({}); // { [paperId]: [examinerId, ...] }
  const [catchNoMap, setCatchNoMap] = useState({}); // { [paperId]: catchNo }
  const [initialCatchNoMap, setInitialCatchNoMap] = useState({});
  const [bulkPaperSearch, setBulkPaperSearch] = useState('');
  const [bulkSubjectFilter, setBulkSubjectFilter] = useState('');
  const [bulkPage, setBulkPage] = useState(1);
  const [bulkPageSize, setBulkPageSize] = useState(10);
  const [loadingBulkData, setLoadingBulkData] = useState(false);
  const [isBulkAssigning, setIsBulkAssigning] = useState(false);
  const [openDropdownPaperId, setOpenDropdownPaperId] = useState(null);
  const [dropdownSearch, setDropdownSearch] = useState('');
  const [quickAssignExaminerId, setQuickAssignExaminerId] = useState('');

  // Excel bulk assignment state
  const [excelPreviewData, setExcelPreviewData] = useState(null);
  const [excelPreviewFilter, setExcelPreviewFilter] = useState('all'); // 'all' | 'matched' | 'multiple' | 'not_found'
  const [excelFileName, setExcelFileName] = useState('');
  const [isUploadingExcel, setIsUploadingExcel] = useState(false);
  const [openPreviewDropdownKey, setOpenPreviewDropdownKey] = useState(null);
  const [previewDropdownSearch, setPreviewDropdownSearch] = useState('');
  const excelFileInputRef = useRef(null);
  const [previewSubjectFilter, setPreviewSubjectFilter] = useState('');


  // Column visibility state
  const [visibleColumns, setVisibleColumns] = useState(() => {
    try {
      const saved = localStorage.getItem('papers_sections_visible_columns_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        return { ...DEFAULT_VISIBLE_COLUMNS, ...parsed };
      }
    } catch (e) {
      // ignore
    }
    return DEFAULT_VISIBLE_COLUMNS;
  });
  const [showColumnDropdown, setShowColumnDropdown] = useState(false);
  const columnDropdownRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (columnDropdownRef.current && !columnDropdownRef.current.contains(event.target)) {
        setShowColumnDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const toggleColumnVisibility = (key) => {
    setVisibleColumns(prev => {
      const currentActiveCount = Object.values(prev).filter(Boolean).length;
      if (prev[key] && currentActiveCount <= 1) {
        return prev;
      }
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('papers_sections_visible_columns_v1', JSON.stringify(next));
      } catch (e) { }
      return next;
    });
  };

  const resetColumnsToDefault = () => {
    setVisibleColumns(DEFAULT_VISIBLE_COLUMNS);
    try {
      localStorage.setItem('papers_sections_visible_columns_v1', JSON.stringify(DEFAULT_VISIBLE_COLUMNS));
    } catch (e) { }
  };

  // Modals state
  const [showForm, setShowForm] = useState(false);
  const [showBulkConfigModal, setShowBulkConfigModal] = useState(false);
  const [showImportSectionsModal, setShowImportSectionsModal] = useState(false);
  const [previewBatchId, setPreviewBatchId] = useState(null);

  // Paper Preview State (Open same side drawer in read-only mode)
  const [isReadOnlyPreview, setIsReadOnlyPreview] = useState(false);

  // Form State
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({
    paperCode: "", paperName: "", paperNumber: "", maxMarks: "",
    totalQuestions: "", description: "", catchNo: "", projectId: projectId || "",
    isActive: true, questionPaperPdfUrl: "",
  });
  const [uploading, setUploading] = useState(false);

  // Subject Dropdown State
  const [isSubjectDropdownOpen, setIsSubjectDropdownOpen] = useState(false);
  const [subjectSearchText, setSubjectSearchText] = useState("");
  const subjectDropdownRef = React.useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (subjectDropdownRef.current && !subjectDropdownRef.current.contains(event.target)) {
        setIsSubjectDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Inline Edit State
  const [inlineEditingId, setInlineEditingId] = useState(null);
  const [inlineFormData, setInlineFormData] = useState({
    paperCode: "", paperName: "", paperNumber: 1, maxMarks: 100,
    totalQuestions: 0, description: "", catchNo: "", projectId: projectId || "",
    isActive: true, subjectIds: []
  });
  const [isSavingInline, setIsSavingInline] = useState(false);
  const [inlineSubjectOpen, setInlineSubjectOpen] = useState(false);

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (inlineSubjectOpen && !e.target.closest('.inline-subject-dropdown')) {
        setInlineSubjectOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [inlineSubjectOpen]);

  // Examiner Allocation State
  const [showExaminerModal, setShowExaminerModal] = useState(false);
  const [selectedPaper, setSelectedPaper] = useState(null);
  const [availableExaminers, setAvailableExaminers] = useState([]);
  const [assignedExaminers, setAssignedExaminers] = useState([]);
  const [examinerSearchQuery, setExaminerSearchQuery] = useState("");
  const [allocationLoading, setAllocationLoading] = useState(false);
  const [pendingRemovals, setPendingRemovals] = useState([]);

  // Import Sections State
  const [sourcePaperId, setSourcePaperId] = useState("");
  const [importingSections, setImportingSections] = useState(false);
  const [sectionMasters, setSectionMasters] = useState([]);
  const safeSectionMasters = useMemo(() => {
    return Array.isArray(sectionMasters) ? sectionMasters : (sectionMasters?.items || []);
  }, [sectionMasters]);
  const [importSectionMode, setImportSectionMode] = useState('master'); // 'master' | 'paper'
  const [selectedMasterSectionIds, setSelectedMasterSectionIds] = useState([]);
  const [overwriteExistingSections, setOverwriteExistingSections] = useState(true);
  const [previewAllocateBatchId, setPreviewAllocateBatchId] = useState(null);

  // Table Level Question Paper Upload State
  const [uploadingPaperId, setUploadingPaperId] = useState(null);
  const [activePaperForUpload, setActivePaperForUpload] = useState(null);
  const [pendingUploadFile, setPendingUploadFile] = useState(null);
  const [showUploadConfirmModal, setShowUploadConfirmModal] = useState(false);
  const [isConfirmUploading, setIsConfirmUploading] = useState(false);
  const [showBulkConfirmModal, setShowBulkConfirmModal] = useState(false);
  const tableFileInputRef = React.useRef(null);

  // Configurable Import Options State
  const [importConfig, setImportConfig] = useState({
    importCatchNo: true,
    importSections: true,
    importExaminers: true
  });

  // Edit Panel Additional State (Question Paper PDF & Examiners)
  const [editingPaper, setEditingPaper] = useState(null);
  const [editAssignedExaminers, setEditAssignedExaminers] = useState([]);
  const [editAvailableExaminers, setEditAvailableExaminers] = useState([]);
  const [editExaminerSearch, setEditExaminerSearch] = useState("");
  const [editPendingRemovals, setEditPendingRemovals] = useState([]);
  const [loadingEditExaminers, setLoadingEditExaminers] = useState(false);
  const [isEditExaminerDropdownOpen, setIsEditExaminerDropdownOpen] = useState(false);
  const [isUploadingEditPdf, setIsUploadingEditPdf] = useState(false);
  const [selectedEditFileName, setSelectedEditFileName] = useState("");
  const [pendingAddPdfFile, setPendingAddPdfFile] = useState(null);
  const editPdfInputRef = React.useRef(null);
  const editExaminerDropdownRef = React.useRef(null);
  const [isBatchDropdownOpen, setIsBatchDropdownOpen] = useState(false);
  const batchDropdownRef = React.useRef(null);

  useEffect(() => {
    const handleOutsideMouseDown = (event) => {
      if (editExaminerDropdownRef.current && !editExaminerDropdownRef.current.contains(event.target)) {
        setIsEditExaminerDropdownOpen(false);
      }
    };
    const handleOutsideClick = (event) => {
      if (batchDropdownRef.current && !batchDropdownRef.current.contains(event.target)) {
        setIsBatchDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideMouseDown);
    document.addEventListener("click", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideMouseDown);
      document.removeEventListener("click", handleOutsideClick);
    };
  }, []);

  useEffect(() => {
    fetchInitialData();
  }, [subjectId, projectId, activeUniversityId]);

  // Load import projects when switching to import tab
  useEffect(() => {
    const loadImportProjects = async () => {
      if (activeInnerTab !== 'import-papers') return;

      try {
        setLoadingImportProjects(true);
        const projs = await projectService.getAllProjects(activeUniversityId, { pageSize: 0 });
        const projectsData = projs?.items || projs || [];

        // Filter out current project and add master option
        const filteredProjects = projectsData.filter(p => String(p.projectId) !== String(projectId));
        const projectsWithMaster = [
          { projectId: 'master', projectName: 'Master Papers', isMaster: true },
          ...filteredProjects
        ];

        setImportProjects(projectsWithMaster);
      } catch (err) {
        console.error('Failed to load import projects:', err);
        setImportProjects([]);
      } finally {
        setLoadingImportProjects(false);
      }
    };

    if (activeInnerTab === 'import-papers') {
      loadImportProjects();
    }
  }, [activeInnerTab, activeUniversityId, projectId]);

  // Load papers from selected import project
  useEffect(() => {
    const loadImportPapers = async () => {
      if (!selectedSourceProject) {
        setImportPapers([]);
        return;
      }

      try {
        setLoadingImportPapers(true);
        let papersData = [];

        if (selectedSourceProject === 'master') {
          const res = await paperService.getPapers({
            universityId: activeUniversityId,
            isMaster: true,
            pageSize: 0,
            excludeProjectId: projectId
          });
          papersData = res.items || res;
        } else {
          const res = await paperService.getPapers({
            projectId: selectedSourceProject,
            pageSize: 0,
            excludeProjectId: projectId
          });
          papersData = res.items || res;
        }

        setImportPapers(papersData || []);
        setSelectedImportPaperIds([]);
      } catch (err) {
        console.error('Failed to load import papers:', err);
        setImportPapers([]);
      } finally {
        setLoadingImportPapers(false);
      }
    };

    if (activeInnerTab === 'import-papers') {
      loadImportPapers();
    }
  }, [selectedSourceProject, activeUniversityId, projectId, activeInnerTab]);

  const fetchInitialData = async () => {
    try {
      const projs = await projectService.getAllProjects(activeUniversityId, { pageSize: 0 });
      setProjects(projs?.items || projs || []);

      if (activeUniversityId) {
        const subs = await subjectService.getSubjectByUniversity(activeUniversityId, { pageSize: 0 });
        const subjectsArray = Array.isArray(subs) ? subs : (subs?.items || []);
        const mappedSubs = subjectsArray.map(s => ({ ...s, subjectName: s.subName || s.subjectName || '' }));
        setSubjects(mappedSubs);
      }

      try {
        const masters = await sectionService.getSectionMasters({ all: true });
        const masterList = Array.isArray(masters) ? masters : (masters?.items || []);
        setSectionMasters(masterList);
      } catch (masterErr) {
        console.error("Failed to load section masters", masterErr);
        setSectionMasters([]);
      }

      refreshTable();
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (searchParams.get("add") === "true") {
      setFormData({
        paperCode: "", paperName: "", paperNumber: "", maxMarks: "", totalQuestions: "", description: "",
        catchNo: "", projectId: projectId || "", isActive: true, questionPaperPdfUrl: "",
      });
      setSelectedSubjects([]);
      setSelectedMasterSectionIds([]);
      setPendingAddPdfFile(null);
      setSelectedEditFileName("");
      setEditAssignedExaminers([]);
      setEditPendingRemovals([]);
      setEditingPaper(null);
      setEditingId(null);
      setShowForm(true);
    }
    if (subjectId) setSelectedSubjects([parseInt(subjectId, 10)]);
  }, [searchParams]);

  // Bulk Selection (enforce matching Total Questions & Max Marks once a paper is checked)
  useEffect(() => {
    if (selectedPaperIds.length === 0) {
      if (selectionRefSpecs !== null) setSelectionRefSpecs(null);
    } else if (!selectionRefSpecs) {
      const firstMatch = papers.find(p => selectedPaperIds.includes(p.paperId));
      if (firstMatch) {
        setSelectionRefSpecs({
          totalQuestions: Number(firstMatch.totalQuestions ?? 0),
          maxMarks: parseFloat(firstMatch.maxMarks ?? 0) || 0
        });
      }
    }
  }, [selectedPaperIds, papers, selectionRefSpecs]);

  const activeSelectionSpecs = useMemo(() => {
    if (selectedPaperIds.length === 0) return null;
    if (selectionRefSpecs) return selectionRefSpecs;
    const firstMatch = papers.find(p => selectedPaperIds.includes(p.paperId));
    if (!firstMatch) return null;
    return {
      totalQuestions: Number(firstMatch.totalQuestions ?? 0),
      maxMarks: parseFloat(firstMatch.maxMarks ?? 0) || 0
    };
  }, [selectedPaperIds, selectionRefSpecs, papers]);

  const isPaperSelectable = useCallback((paper) => {
    if (!activeSelectionSpecs) return true;
    const pQ = Number(paper.totalQuestions ?? 0);
    const pM = parseFloat(paper.maxMarks ?? 0) || 0;
    return pQ === activeSelectionSpecs.totalQuestions && Math.abs(pM - activeSelectionSpecs.maxMarks) <= 0.01;
  }, [activeSelectionSpecs]);

  const hasMixedSpecsOnPage = useMemo(() => {
    if (papers.length <= 1) return false;
    const refQ = Number(papers[0].totalQuestions ?? 0);
    const refM = parseFloat(papers[0].maxMarks ?? 0) || 0;
    return papers.some(p => Number(p.totalQuestions ?? 0) !== refQ || Math.abs((parseFloat(p.maxMarks ?? 0) || 0) - refM) > 0.01);
  }, [papers]);

  const eligiblePagePaperIds = useMemo(
    () => papers.filter(isPaperSelectable).map(p => p.paperId),
    [papers, isPaperSelectable]
  );

  const isAllEligibleSelected = useMemo(
    () => eligiblePagePaperIds.length > 0 && eligiblePagePaperIds.every(id => selectedPaperIds.includes(id)),
    [eligiblePagePaperIds, selectedPaperIds]
  );

  const toggleSelectAll = () => {
    if (selectedPaperIds.length > 0) {
      if (isAllEligibleSelected) {
        setSelectedPaperIds(prev => prev.filter(id => !eligiblePagePaperIds.includes(id)));
      } else {
        setSelectedPaperIds(prev => Array.from(new Set([...prev, ...eligiblePagePaperIds])));
      }
      return;
    }

    if (hasMixedSpecsOnPage) {
      message.warning("Papers on this page have different Total Questions or Max Marks. Select one paper first to select matching papers.");
      return;
    }

    setSelectedPaperIds(papers.map(p => p.paperId));
    if (papers.length > 0) {
      setSelectionRefSpecs({
        totalQuestions: Number(papers[0].totalQuestions ?? 0),
        maxMarks: parseFloat(papers[0].maxMarks ?? 0) || 0
      });
    }
  };

  const toggleSelectPaper = (id) => {
    const targetPaper = papers.find(p => p.paperId === id);
    if (selectedPaperIds.includes(id)) {
      const next = selectedPaperIds.filter(pId => pId !== id);
      setSelectedPaperIds(next);
      if (next.length === 0) {
        setSelectionRefSpecs(null);
      }
      return;
    }

    if (selectedPaperIds.length === 0) {
      if (targetPaper) {
        setSelectionRefSpecs({
          totalQuestions: Number(targetPaper.totalQuestions ?? 0),
          maxMarks: parseFloat(targetPaper.maxMarks ?? 0) || 0
        });
      }
      setSelectedPaperIds([id]);
      return;
    }

    if (targetPaper && !isPaperSelectable(targetPaper)) {
      message.warning("Only papers with the same Total Questions and Max Marks can be selected together.");
      return;
    }

    setSelectedPaperIds(prev => (prev.includes(id) ? prev : [...prev, id]));
  };

  const toggleSubject = (id) => {
    setSelectedSubjects(prev =>
      prev.includes(id) ? prev.filter(sId => sId !== id) : [...prev, id]
    );
  };

  const handleProjectChange = (id) => {
    setFormData(prev => ({ ...prev, projectId: id }));
  };


  // -------------------------------------------------------------
  // Import Sections
  // -------------------------------------------------------------
  const handleImportSectionsSubmit = async (e) => {
    e.preventDefault();
    if (isProjectInactive) {
      return message.warning("This project is inactive. Configuring sections is not permitted.");
    }
    if (selectedPaperIds.length === 0) return message.error("Select target papers first");

    const selectedPapersList = papers.filter(p => selectedPaperIds.includes(p.paperId));
    if (selectedPapersList.length > 1) {
      const refQ = Number(selectedPapersList[0].totalQuestions ?? 0);
      const refM = parseFloat(selectedPapersList[0].maxMarks ?? 0) || 0;
      const hasMismatch = selectedPapersList.some(
        p => Number(p.totalQuestions ?? 0) !== refQ || Math.abs((parseFloat(p.maxMarks ?? 0) || 0) - refM) > 0.01
      );
      if (hasMismatch) {
        return message.error("Selected papers have different Total Questions or Max Marks. Only papers with the same Total Questions and Max Marks can be allocated sections together.");
      }
    }

    const evaluatedSelectedPapers = selectedPapersList.filter(
      p => Number(p.evaluatedCopiesCount ?? 0) > 0
    );
    if (evaluatedSelectedPapers.length > 0) {
      const evalCount = evaluatedSelectedPapers.reduce((sum, p) => sum + Number(p.evaluatedCopiesCount || 0), 0);
      return message.error(`${evalCount} copie(s) are already evaluated. Cannot update section batch.`);
    }

    const commonTotalQ = selectedPapersList.length > 0 ? Number(selectedPapersList[0].totalQuestions ?? 0) : 0;
    const commonMaxMarks = selectedPapersList.length > 0 ? (parseFloat(selectedPapersList[0].maxMarks ?? 0) || 0) : 0;

    setImportingSections(true);
    try {
      if (importSectionMode === 'master') {
        if (selectedMasterSectionIds.length === 0) {
          message.error("Please select at least one Master Section to import");
          setImportingSections(false);
          return;
        }
        const selectedMasters = safeSectionMasters.filter(m => selectedMasterSectionIds.includes(m.id));
        const masterTotalQ = selectedMasters.reduce((sum, m) => sum + getSecQuestionsCount(m), 0);
        const masterTotalM = selectedMasters.reduce((sum, m) => sum + getSecTotalMarks(m), 0);
        if ((commonTotalQ > 0 && masterTotalQ !== commonTotalQ) || (commonMaxMarks > 0 && Math.abs(masterTotalM - commonMaxMarks) > 0.01)) {
          message.error(`Selected batch (${masterTotalQ} Qs, ${masterTotalM} Marks) must match the selected paper(s) (${commonTotalQ} Qs, ${commonMaxMarks} Marks).`);
          setImportingSections(false);
          return;
        }
        await sectionService.importMasterSections({
          projectId: projectId ? parseInt(projectId, 10) : null,
          targetPaperIds: selectedPaperIds,
          masterSectionIds: selectedMasterSectionIds,
          overwriteExisting: overwriteExistingSections
        });
        message.success("Master sections imported successfully");
      } else {
        if (!sourcePaperId) {
          message.error("Select a source paper");
          setImportingSections(false);
          return;
        }
        const sourcePaperObj = papers.find(p => p.paperId === parseInt(sourcePaperId, 10));
        if (sourcePaperObj) {
          const srcQ = Number(sourcePaperObj.totalQuestions ?? 0);
          const srcM = parseFloat(sourcePaperObj.maxMarks ?? 0) || 0;
          if ((commonTotalQ > 0 && srcQ !== commonTotalQ) || (commonMaxMarks > 0 && Math.abs(srcM - commonMaxMarks) > 0.01)) {
            message.error(`Source paper (${srcQ} Qs, ${srcM} Marks) must have the same Total Questions and Max Marks as the target paper(s) (${commonTotalQ} Qs, ${commonMaxMarks} Marks).`);
            setImportingSections(false);
            return;
          }
        }
        await sectionService.importSections({
          projectId: projectId ? parseInt(projectId, 10) : null,
          sourcePaperId: parseInt(sourcePaperId, 10),
          targetPaperIds: selectedPaperIds
        });
        message.success("Sections imported successfully");
      }

      setShowImportSectionsModal(false);
      setSelectedPaperIds([]);
      setSelectedMasterSectionIds([]);
      setSourcePaperId("");
      refreshTable();
    } catch (err) {
      if (!err?.message) {
        message.error("Failed to import sections");
      }
    } finally {
      setImportingSections(false);
    }
  };

  // -------------------------------------------------------------
  // Table-Level Question Paper Upload Handlers with Confirmation Modal
  // -------------------------------------------------------------
  const triggerTableUpload = (paper) => {
    setActivePaperForUpload(paper);
    if (tableFileInputRef.current) {
      tableFileInputRef.current.value = "";
      tableFileInputRef.current.click();
    }
  };

  const handleTableFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file || !activePaperForUpload) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      message.error("Please select a valid PDF file.");
      if (tableFileInputRef.current) tableFileInputRef.current.value = "";
      return;
    }

    setPendingUploadFile(file);
    setShowUploadConfirmModal(true);
    if (tableFileInputRef.current) tableFileInputRef.current.value = "";
  };


  const handleConfirmUpload = async () => {
    if (!pendingUploadFile || !activePaperForUpload) return;

    const currentPaperId = activePaperForUpload.paperId;
    const currentProjectId = activePaperForUpload.projectId || projectId;

    setIsConfirmUploading(true);
    setUploadingPaperId(currentPaperId);
    try {
      await paperService.uploadQuestionPaper(
        currentPaperId,
        currentProjectId,
        pendingUploadFile
      );
      message.success(`Question paper PDF uploaded successfully for ${activePaperForUpload.paperCode}!`);
      setShowUploadConfirmModal(false);
      setPendingUploadFile(null);
      setActivePaperForUpload(null);
      refreshTable();
    } catch (err) {
      message.error("Failed to upload question paper: " + (err.response?.data?.message || err.message));
    } finally {
      setIsConfirmUploading(false);
      setUploadingPaperId(null);
    }
  };

  const handleCancelUploadConfirm = () => {
    if (isConfirmUploading) return;
    setShowUploadConfirmModal(false);
    setPendingUploadFile(null);
    setActivePaperForUpload(null);
  };

  // -------------------------------------------------------------
  // Paper Creation/Editing
  // -------------------------------------------------------------
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isReadOnlyPreview) return;
    if (isProjectInactive) {
      return message.warning("This project is inactive. Modifying or adding papers is not permitted.");
    }
    if (paperCodeCatch) {
      if (!formData.paperCode || !formData.paperCode.trim()) {
        return message.error("Paper Code is required");
      }
    } else if (!formData.catchNo || !formData.catchNo.trim()) {
      return message.error("Catch Number is required");
    }
    if (selectedSubjects.length === 0) return message.error("Please select at least one subject");

    const targetProjectId = formData.projectId || projectId || (projects.length > 0 ? projects[0].projectId : null);
    if (!targetProjectId) return message.error("Please select a project");

    const totalQ = parseInt(formData.totalQuestions, 10);
    if (!formData.totalQuestions || isNaN(totalQ) || totalQ <= 0) {
      return message.error("Total Questions must be greater than 0");
    }

    const paperNum = formData.paperNumber ? parseInt(formData.paperNumber, 10) : 1;
    const maxM = formData.maxMarks ? parseFloat(formData.maxMarks) : 0;
    if (maxM <= 0) {
      return message.error("Max Marks must be greater than 0");
    }

    // Strictly validate that selected Master Sections / Batch match BOTH Total Questions and Max Marks
    const selectedMastersForCheck = (selectedMasterSectionIds && selectedMasterSectionIds.length > 0)
      ? safeSectionMasters.filter(m => selectedMasterSectionIds.includes(m.id))
      : (formData.batchId ? safeSectionMasters.filter(m => Number(m.batchId) === Number(formData.batchId)) : []);

    if (selectedMastersForCheck.length > 0) {
      const masterTotalQuestions = selectedMastersForCheck.reduce((sum, m) => sum + getSecQuestionsCount(m), 0);
      const masterTotalMarks = selectedMastersForCheck.reduce((sum, m) => sum + getSecTotalMarks(m), 0);
      if (totalQ !== masterTotalQuestions || Math.abs(maxM - masterTotalMarks) > 0.01) {
        return message.error(
          `Incorrect Configuration: Selected batch has ${masterTotalQuestions} questions and ${masterTotalMarks} marks, but paper is set to ${totalQ} questions and ${maxM} marks. Both must match.`
        );
      }
    }

    try {
      const newCatchNo = (formData.catchNo || "").trim();
      const originalBatchId = editingPaper?.batchId ? parseInt(editingPaper.batchId, 10) : null;
      const newBatchId = formData.batchId ? parseInt(formData.batchId, 10) : null;
      const wasConfigured = Boolean(
        editingPaper?.isSectionsConfigured ?? editingPaper?.isSectionConfigured ?? originalBatchId
      );
      const isClearedSections = Boolean(
        editingId && wasConfigured && !newBatchId && (!selectedMasterSectionIds || selectedMasterSectionIds.length === 0)
      );
      const hasSectionBatchChanged =
        !editingId ||
        isClearedSections ||
        (newBatchId !== null && newBatchId !== originalBatchId) ||
        (!wasConfigured && selectedMasterSectionIds && selectedMasterSectionIds.length > 0);

      const payload = {
        paperId: editingId ? parseInt(editingId, 10) : undefined,
        paperCode: formData.paperCode?.trim(),
        paperName: formData.paperName?.trim(),
        catchNo: newCatchNo,
        description: formData.description || "",
        isActive: formData.isActive ?? true,
        questionPaperPdfUrl: formData.questionPaperPdfUrl || "",
        subjectIds: selectedSubjects.map(id => parseInt(id, 10)),
        masterSectionIds: selectedMasterSectionIds || [],
        batchId: newBatchId ?? undefined,
        clearSections: isClearedSections,
        projectId: parseInt(targetProjectId, 10),
        universityId: activeUniversityId ? parseInt(activeUniversityId, 10) : undefined,
        paperNumber: paperNum,
        maxMarks: maxM,
        totalQuestions: totalQ,
      };

      let savedPaperId = editingId;
      if (editingId) {
        await paperService.updatePaper(editingId, payload);
        // Optimistically update the catchNo in the table immediately
        setPapers(prev => prev.map(p =>
          p.paperId === editingId
            ? { ...p, catchNo: newCatchNo }
            : p
        ));
      } else {
        const res = await paperService.createPaper(payload);
        savedPaperId = res?.paperId || res?.id || res;
      }

      const targetProjId = targetProjectId || projectId;

      if (!editingId && pendingAddPdfFile && savedPaperId) {
        try {
          await paperService.uploadQuestionPaper(
            parseInt(savedPaperId, 10),
            parseInt(targetProjId, 10),
            pendingAddPdfFile
          );
        } catch (qpErr) {
          console.error("Failed to upload Question Paper PDF while adding paper:", qpErr);
          message.warning("Paper created, but Question Paper PDF upload failed: " + (qpErr?.message || "Please upload it from Edit."));
        }
      }

      if (savedPaperId && hasSectionBatchChanged && selectedMasterSectionIds && selectedMasterSectionIds.length > 0) {
        await sectionService.savePaperMasterSections(
          savedPaperId,
          selectedMasterSectionIds,
          parseInt(targetProjectId, 10)
        );
        await sectionService.importMasterSections({
          projectId: parseInt(targetProjectId, 10),
          targetPaperIds: [parseInt(savedPaperId, 10)],
          masterSectionIds: selectedMasterSectionIds,
          overwriteExisting: true
        });
      }

      // Save examiner assignments (for both Add Paper and Edit Paper)
      if (savedPaperId) {
        try {
          // 1. Process removals (Edit mode only)
          if (editingId) {
            for (const remId of editPendingRemovals) {
              try {
                await apiCall(`/PaperExaminers/remove/${remId}`, { method: 'DELETE' });
              } catch (delErr) {
                console.warn("Failed to delete examiner assignment:", delErr);
              }
            }
          }

          // 2. Process additions / all currently selected examiners
          const currentExaminerIds = editAssignedExaminers
            .map(a => a.examinerId || (a.examiner && a.examiner.id) || a.id)
            .filter(id => id && !String(id).startsWith('temp-'))
            .map(id => parseInt(id, 10))
            .filter(id => !isNaN(id) && id > 0);

          if (currentExaminerIds.length > 0) {
            await apiCall('/paperexaminers/bulk-assign', {
              method: 'POST',
              body: {
                paperIds: [parseInt(savedPaperId, 10)],
                examinerIds: currentExaminerIds,
                projectId: targetProjId ? parseInt(targetProjId, 10) : null
              }
            });
          }

          // Optimistically update the table row in Edit mode
          if (editingId) {
            setPapers(prev => prev.map(p => {
              if (p.paperId === parseInt(savedPaperId, 10)) {
                const updatedExaminers = editAssignedExaminers.map(a => ({
                  id: a.examinerId || (a.examiner && a.examiner.id) || a.id,
                  name: a.examiner?.name || a.name || 'Examiner',
                  email: a.examiner?.email || a.email || ''
                }));
                return {
                  ...p,
                  catchNo: newCatchNo,
                  assignedExaminers: updatedExaminers,
                  isExaminerAssigned: updatedExaminers.length > 0,
                  expertsCount: updatedExaminers.length
                };
              }
              return p;
            }));
          }
        } catch (exErr) {
          console.error("Failed to persist examiner assignments:", exErr);
          if (!editingId) {
            message.warning("Paper created, but assigning examiners failed. You can assign them from Edit.");
          }
        }
      }

      handleCancel();
      await refreshTable();
      loadAllottedExaminers();
      message.success(editingId ? "Paper configuration updated successfully" : "Paper created successfully");
    } catch (err) {
      console.error("Error saving paper:", err);
      // Revert unsaved batch/section selection back to original configured batch if update failed
      if (editingId && editingPaper) {
        const origBatch = editingPaper.batchId ? Number(editingPaper.batchId) : null;
        const origSecIds = origBatch
          ? safeSectionMasters.filter(m => m.batchId === origBatch).map(m => m.id)
          : [];
        setFormData(prev => ({
          ...prev,
          batchId: origBatch,
          totalQuestions: String(editingPaper.totalQuestions ?? prev.totalQuestions ?? ''),
          maxMarks: String(editingPaper.maxMarks ?? prev.maxMarks ?? '')
        }));
        setSelectedMasterSectionIds(origSecIds);
        setPreviewBatchId(null);
        setIsBatchDropdownOpen(false);
      }
      const errMsg = err.response?.data?.message || err.message || "Error saving paper";
      if (!err?.message) {
        message.error(errMsg);
      }
    }
  };

  const handleStartInlineEdit = (paper) => {
    if (isProjectInactive) {
      return message.warning("This project is inactive. Modifying papers is not permitted.");
    }
    setInlineEditingId(paper.paperId);
    setInlineSubjectOpen(false);

    let initialSubIds = [];
    if (paper.subjectIds && paper.subjectIds.length > 0) {
      initialSubIds = paper.subjectIds;
    } else if (paper.subjectId) {
      initialSubIds = [paper.subjectId];
    }

    setInlineFormData({
      paperCode: paper.paperCode || "",
      paperName: paper.paperName || "",
      catchNo: paper.catchNo || "",
      paperNumber: paper.paperNumber ?? 1,
      subjectIds: initialSubIds,
      totalQuestions: paper.totalQuestions ?? 0,
      maxMarks: paper.maxMarks ?? 100,
      description: paper.description || "",
      projectId: paper.projectId ? String(paper.projectId) : (projectId || ""),
      isActive: paper.isActive ?? true,
    });
  };

  const handleCancelInlineEdit = () => {
    setInlineEditingId(null);
    setInlineSubjectOpen(false);
  };

  const handleSaveInlineEdit = async (paperId) => {
    if (isProjectInactive) {
      return message.warning("This project is inactive. Modifying papers is not permitted.");
    }
    if (!inlineFormData.paperCode || !inlineFormData.paperCode.trim()) {
      return message.error("Paper Code is required");
    }
    if (!inlineFormData.paperName || !inlineFormData.paperName.trim()) {
      return message.error("Paper Name is required");
    }
    if (!inlineFormData.catchNo || !inlineFormData.catchNo.trim()) {
      return message.error("Catch Number is required");
    }
    if (!inlineFormData.subjectIds || inlineFormData.subjectIds.length === 0) {
      return message.error("Please select at least one subject");
    }
    const totalQ = parseInt(inlineFormData.totalQuestions, 10);
    if (!inlineFormData.totalQuestions || isNaN(totalQ) || totalQ <= 0) {
      return message.error("Total Questions must be greater than 0");
    }
    const maxM = inlineFormData.maxMarks ? parseFloat(inlineFormData.maxMarks) : 0;
    if (maxM <= 0) {
      return message.error("Max Marks must be greater than 0");
    }

    setIsSavingInline(true);
    try {
      const payload = {
        paperId: paperId,
        paperCode: inlineFormData.paperCode.trim(),
        paperName: inlineFormData.paperName.trim(),
        catchNo: inlineFormData.catchNo.trim(),
        paperNumber: inlineFormData.paperNumber || 1,
        subjectIds: inlineFormData.subjectIds.map(id => parseInt(id, 10)),
        totalQuestions: totalQ,
        maxMarks: maxM,
        description: inlineFormData.description || "",
        projectId: projectId ? parseInt(projectId, 10) : undefined,
        universityId: activeUniversityId ? parseInt(activeUniversityId, 10) : undefined,
        isActive: inlineFormData.isActive ?? true,
      };

      await paperService.updatePaper(paperId, payload);
      message.success("Paper updated successfully");
      setInlineEditingId(null);
      setInlineSubjectOpen(false);
      refreshTable();
    } catch (err) {
      console.error("Failed to save inline paper edit:", err);
      const errMsg = err.response?.data?.message || err.message || "Failed to update paper";
      message.error(errMsg);
    } finally {
      setIsSavingInline(false);
    }
  };

  const fetchAvailableExaminersForSubjects = useCallback(async (subIds = [], projIdOverride = null, paperUniId = null, fallbackSubjectId = null) => {
    setLoadingEditExaminers(true);
    try {
      const targetProjId = projIdOverride || formData.projectId || projectId;
      const project = projects.find(p => String(p.projectId) === String(targetProjId));
      const projUniversityId = project?.universityId || paperUniId || activeUniversityId;

      const normalizedSubIds = (subIds || []).map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0);
      let allExaminers = [];
      if (normalizedSubIds.length > 0) {
        const examinerSets = await Promise.all(
          normalizedSubIds.map(sId => apiCall(`/users/examiners?subjectId=${sId}${projUniversityId ? `&universityId=${projUniversityId}` : ''}`))
        );
        const examinerMap = new Map();
        examinerSets.forEach(examList => {
          if (Array.isArray(examList)) {
            examList.forEach(ex => {
              if (!examinerMap.has(ex.id)) examinerMap.set(ex.id, ex);
            });
          }
        });
        allExaminers = Array.from(examinerMap.values());
      } else {
        allExaminers = await apiCall(`/users/examiners${projUniversityId ? `?universityId=${projUniversityId}` : ''}`);
      }

      const filteredExaminers = (Array.isArray(allExaminers) ? allExaminers : []).filter(ex => {
        const matchesUni = !projUniversityId || ex.universityId === parseInt(projUniversityId, 10);
        const exSubjectIds = [ex.subjectId1, ex.subjectId2, ex.subjectId3].filter(Boolean).map(id => parseInt(id, 10));
        const matchesSub = normalizedSubIds.length > 0
          ? exSubjectIds.some(sid => normalizedSubIds.includes(sid))
          : (fallbackSubjectId ? exSubjectIds.includes(parseInt(fallbackSubjectId, 10)) : true);
        return matchesUni && matchesSub;
      });

      setEditAvailableExaminers(filteredExaminers);
      return filteredExaminers;
    } catch (e) {
      console.error("Failed to load available examiners:", e);
      setEditAvailableExaminers([]);
      return [];
    } finally {
      setLoadingEditExaminers(false);
    }
  }, [projects, formData.projectId, projectId, activeUniversityId]);

  useEffect(() => {
    if (!showForm || editingId) return;
    fetchAvailableExaminersForSubjects(selectedSubjects).then((filtered) => {
      if (selectedSubjects.length > 0) {
        const allowedIds = new Set((filtered || []).map(ex => ex.id));
        setEditAssignedExaminers(prev =>
          prev.filter(a => allowedIds.has(a.examinerId || a.examiner?.id || a.id))
        );
      }
    });
  }, [showForm, editingId, selectedSubjects, fetchAvailableExaminersForSubjects]);

  const loadExaminersForEdit = async (paper, fullPaper) => {
    setLoadingEditExaminers(true);
    try {
      const subIds = (fullPaper?.subjectIds && fullPaper.subjectIds.length > 0)
        ? fullPaper.subjectIds
        : (paper.subjectId ? [paper.subjectId] : (fullPaper?.subjectPapers?.map(sp => sp.subjectId) || []));

      await fetchAvailableExaminersForSubjects(
        subIds,
        paper.projectId || projectId,
        paper.universityId,
        paper.subjectId
      );

      const targetProjId = paper.projectId || projectId;
      let assigned = [];
      if (paper.projectPaperId) {
        assigned = await apiCall(`/PaperExaminers/project-paper/${paper.projectPaperId}`);
      } else if (targetProjId) {
        assigned = await apiCall(`/PaperExaminers/paper/${paper.paperId}?projectId=${targetProjId}`);
      } else {
        assigned = await apiCall(`/PaperExaminers/paper/${paper.paperId}`);
      }
      setEditAssignedExaminers(Array.isArray(assigned) ? assigned : []);
      setEditPendingRemovals([]);
    } catch (e) {
      console.error("Failed to load examiners in edit panel:", e);
    } finally {
      setLoadingEditExaminers(false);
    }
  };

  const handleAddExaminerInEdit = (examiner) => {
    if (!examiner) return;
    if (editAssignedExaminers.some(a => a.examinerId === examiner.id || a.examiner?.id === examiner.id)) {
      return;
    }
    setEditAssignedExaminers(prev => [
      ...prev,
      {
        id: `temp-${Date.now()}-${Math.random()}`,
        examinerId: examiner.id,
        examiner: examiner,
        name: examiner.name,
        profileImage: examiner.profileImage,
        isNew: true
      }
    ]);
  };

  const handleRemoveExaminerInEdit = (assignment) => {
    if (assignment.id && !assignment.id.toString().startsWith('temp-')) {
      setEditPendingRemovals(prev => [...prev, assignment.id]);
    }
    setEditAssignedExaminers(prev => prev.filter(item => item !== assignment && item.id !== assignment.id));
  };

  const toggleExaminerInEdit = (ex) => {
    const existing = editAssignedExaminers.find(a => a.examinerId === ex.id || a.examiner?.id === ex.id);
    if (existing) {
      handleRemoveExaminerInEdit(existing);
    } else {
      handleAddExaminerInEdit(ex);
    }
  };

  const handleSelectAllExaminersInEdit = () => {
    editAvailableExaminers.forEach(ex => {
      const already = editAssignedExaminers.some(a => a.examinerId === ex.id || a.examiner?.id === ex.id);
      if (!already) {
        handleAddExaminerInEdit(ex);
      }
    });
  };

  const handleClearAllExaminersInEdit = () => {
    editAssignedExaminers.forEach(a => {
      handleRemoveExaminerInEdit(a);
    });
  };

  const handleUploadEditFile = async (file) => {
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      message.error("Please select a valid PDF file.");
      if (editPdfInputRef.current) editPdfInputRef.current.value = "";
      return;
    }
    if (!editingId) {
      setPendingAddPdfFile(file);
      setSelectedEditFileName(file.name);
      if (editPdfInputRef.current) editPdfInputRef.current.value = "";
      return;
    }
    setSelectedEditFileName(file.name);
    setIsUploadingEditPdf(true);
    try {
      const targetProjId = formData.projectId || projectId;
      const res = await paperService.uploadQuestionPaper(editingId, targetProjId, file);
      const newPdfUrl = res?.fileUrl || res?.url || (typeof res === 'string' ? res : '');
      const finalUrl = newPdfUrl || `/osm/${targetProjId}/${editingId}/questionpaperpdf/${file.name}`;
      setFormData(prev => ({
        ...prev,
        questionPaperPdfUrl: finalUrl
      }));
      setPapers(prev => prev.map(p =>
        p.paperId === editingId
          ? { ...p, questionPaperPdfUrl: finalUrl }
          : p
      ));
      message.success("Question Paper PDF uploaded successfully!");
      refreshTable();
    } catch (err) {
      message.error("Failed to upload Question Paper PDF: " + (err.response?.data?.message || err.message));
    } finally {
      setIsUploadingEditPdf(false);
      if (editPdfInputRef.current) editPdfInputRef.current.value = "";
    }
  };

  const handleEditPdfChange = (e) => {
    const file = e.target.files?.[0];
    if (file) handleUploadEditFile(file);
  };

  const handleEditDrop = (e) => {
    e.preventDefault();
    if (isReadOnlyPreview || isUploadingEditPdf) return;
    const file = e.dataTransfer.files?.[0];
    if (file) handleUploadEditFile(file);
  };

  const handleEdit = async (paper, isReadOnly = false) => {
    try {
      setIsReadOnlyPreview(Boolean(isReadOnly));
      const fullPaper = await paperService.getPaperById(paper.paperId, projectId);
      // Strictly match what is displayed in the table for this selected project:
      // If paper.catchNo in the table is null/empty, keep it empty in the edit panel.
      const effectiveCatchNo = (paper.catchNo !== undefined && paper.catchNo !== null)
        ? paper.catchNo
        : (fullPaper.catchNo || "");

      const isConfigured = Boolean(
        paper.isSectionsConfigured ??
        paper.isSectionConfigured ??
        fullPaper.isSectionsConfigured ??
        fullPaper.isSectionConfigured
      );

      setEditingPaper({
        ...fullPaper,
        ...paper,
        evaluatedCopiesCount: fullPaper.evaluatedCopiesCount ?? paper.evaluatedCopiesCount ?? 0,
        isSectionsConfigured: isConfigured
      });
      loadExaminersForEdit(paper, fullPaper);

      const paperBatchId = fullPaper.batchId ?? paper.batchId ?? null;
      const effectiveQpUrl = (paper.questionPaperPdfUrl !== undefined && paper.questionPaperPdfUrl !== null) ? paper.questionPaperPdfUrl : (fullPaper.questionPaperPdfUrl || "");
      setSelectedEditFileName(effectiveQpUrl ? effectiveQpUrl.split('/').pop() : "");

      setFormData({
        paperCode: fullPaper.paperCode || paper.paperCode || "",
        paperName: fullPaper.paperName || paper.paperName || "",
        paperNumber: paper.paperNumber ?? fullPaper.paperNumber ?? 1,
        maxMarks: paper.maxMarks ?? fullPaper.maxMarks,
        totalQuestions: paper.totalQuestions ?? fullPaper.totalQuestions,
        description: paper.description ?? fullPaper.description ?? "",
        catchNo: effectiveCatchNo,
        projectId: projectId ? String(projectId) : (fullPaper.projectId ? String(fullPaper.projectId) : ""),
        isActive: paper.isActive !== undefined ? paper.isActive : fullPaper.isActive,
        questionPaperPdfUrl: effectiveQpUrl,
        batchId: isConfigured ? paperBatchId : null,
      });
      if (Array.isArray(fullPaper.subjectIds)) {
        setSelectedSubjects(fullPaper.subjectIds);
      } else if (Array.isArray(paper.subjectIds) && paper.subjectIds.length > 0) {
        setSelectedSubjects(paper.subjectIds);
      } else if (fullPaper.subjectPapers && fullPaper.subjectPapers.length > 0) {
        setSelectedSubjects(fullPaper.subjectPapers.map(sp => sp.subjectId));
      } else if (paper.subjectId) {
        setSelectedSubjects([paper.subjectId]);
      } else if (fullPaper.subjectId) {
        setSelectedSubjects([fullPaper.subjectId]);
      } else {
        setSelectedSubjects([]);
      }

      let currentMasterList = safeSectionMasters;
      try {
        const masters = await sectionService.getSectionMasters({ all: true });
        const masterList = Array.isArray(masters) ? masters : (masters?.items || []);
        if (masterList.length > 0) {
          setSectionMasters(masterList);
          currentMasterList = masterList;
        }
      } catch (masterErr) {
        console.warn("Failed to reload section masters on edit", masterErr);
      }

      let resolvedBatchId = paperBatchId;
      if (!isConfigured) {
        setSelectedMasterSectionIds([]);
      } else {
        try {
          const mappedMasters = await sectionService.getPaperMasterSections(fullPaper.paperId, projectId);
          if (Array.isArray(mappedMasters) && mappedMasters.length > 0) {
            setSelectedMasterSectionIds(mappedMasters.map(m => m.id));
            if (!resolvedBatchId && mappedMasters[0].batchId) {
              resolvedBatchId = mappedMasters[0].batchId;
            }
          } else {
            if (resolvedBatchId) {
              const batchSecs = currentMasterList.filter(m => m.batchId === resolvedBatchId);
              if (batchSecs.length > 0) {
                setSelectedMasterSectionIds(batchSecs.map(m => m.id));
              } else {
                setSelectedMasterSectionIds([]);
              }
            } else {
              setSelectedMasterSectionIds([]);
            }
          }
        } catch (e) {
          setSelectedMasterSectionIds([]);
          console.error(e);
        }
      }

      if (!resolvedBatchId && selectedMasterSectionIds.length > 0) {
        const found = currentMasterList.find(m => selectedMasterSectionIds.includes(m.id));
        if (found?.batchId) resolvedBatchId = found.batchId;
      }

      // Auto-select the configured batch (preview hidden until Eye icon is clicked)
      if (resolvedBatchId) {
        setFormData(prev => ({ ...prev, batchId: resolvedBatchId }));
        setEditingPaper(prev => (prev ? { ...prev, batchId: resolvedBatchId } : prev));
      }
      setPreviewBatchId(null);
      setIsBatchDropdownOpen(false);

      setEditingId(fullPaper.paperId);
      setShowForm(true);
    } catch (err) {
      message.error("Failed to fetch paper details");
    }
  };

  const handlePreviewPaper = (paper) => {
    handleEdit(paper, true);
  };

  const handleCancel = () => {
    setIsReadOnlyPreview(false);
    setPreviewBatchId(null);
    setFormData({
      paperCode: "", paperName: "", paperNumber: "", maxMarks: "", totalQuestions: "", description: "",
      catchNo: "", projectId: projectId || (projects.length > 0 ? String(projects[0].projectId) : ""),
      isActive: true, questionPaperPdfUrl: "",
    });
    setSelectedSubjects([]);
    setSelectedMasterSectionIds([]);
    setSelectedEditFileName("");
    setPendingAddPdfFile(null);
    setEditingId(null);
    setEditingPaper(null);
    setEditAssignedExaminers([]);
    setEditAvailableExaminers([]);
    setEditPendingRemovals([]);
    setIsEditExaminerDropdownOpen(false);
    setIsBatchDropdownOpen(false);
    setIsSubjectDropdownOpen(false);
    setShowForm(false);
    autoOpenedPaperIdRef.current = null;

    if (searchParams.get("editPaperId")) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("editPaperId");
      setSearchParams(nextParams, { replace: true });
    }
    setContextId("editPaperId", null);
  };

  const autoOpenedPaperIdRef = useRef(null);

  useEffect(() => {
    const rawEditPaperId = searchParams.get("editPaperId");
    const targetEditPaperId = rawEditPaperId ? decryptId(rawEditPaperId) : editPaperIdFromCtx;
    if (!targetEditPaperId) return;

    if (autoOpenedPaperIdRef.current === String(targetEditPaperId)) return;
    autoOpenedPaperIdRef.current = String(targetEditPaperId);

    const matchedPaper = papers.find(p => String(p.paperId) === String(targetEditPaperId));
    handleEdit(matchedPaper || { paperId: parseInt(targetEditPaperId, 10) });

    setContextId("editPaperId", null);
    if (rawEditPaperId) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("editPaperId");
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, editPaperIdFromCtx, papers]);

  // -------------------------------------------------------------
  // Examiner Allocation
  // -------------------------------------------------------------
  const openAllocationModal = async (paper) => {
    setSelectedPaper(paper);
    setShowExaminerModal(true);
    setAllocationLoading(true);
    try {
      const project = projects.find(p => p.projectId === paper.projectId);
      const projUniversityId = project?.universityId || paper.universityId || activeUniversityId;

      const fullPaper = await paperService.getPaperById(paper.paperId);
      const subIds = (fullPaper?.subjectIds && fullPaper.subjectIds.length > 0)
        ? fullPaper.subjectIds
        : (paper.subjectId ? [paper.subjectId] : (fullPaper?.subjectPapers?.map(sp => sp.subjectId) || []));

      let allExaminers = [];
      if (subIds.length > 0) {
        const examinerSets = await Promise.all(
          subIds.map(sId => apiCall(`/users/examiners?subjectId=${sId}${projUniversityId ? `&universityId=${projUniversityId}` : ''}`))
        );
        const examinerMap = new Map();
        examinerSets.forEach(examList => {
          if (Array.isArray(examList)) {
            examList.forEach(ex => {
              if (!examinerMap.has(ex.id)) examinerMap.set(ex.id, ex);
            });
          }
        });
        allExaminers = Array.from(examinerMap.values());
      } else {
        allExaminers = await apiCall(`/users/examiners${projUniversityId ? `?universityId=${projUniversityId}` : ''}`);
      }

      // Filter: get only those examiners with university id whose subject (subjectId1, subjectId2, or subjectId3) matches paper's subject
      const filteredExaminers = allExaminers.filter(ex => {
        const matchesUni = !projUniversityId || ex.universityId === parseInt(projUniversityId);
        const exSubjectIds = [ex.subjectId1, ex.subjectId2, ex.subjectId3].filter(Boolean);
        const matchesSub = subIds.length > 0
          ? exSubjectIds.some(sid => subIds.includes(sid))
          : (paper.subjectId ? exSubjectIds.includes(parseInt(paper.subjectId)) : true);
        return matchesUni && matchesSub;
      });

      setAvailableExaminers(filteredExaminers);

      const targetProjId = paper.projectId || projectId;
      let assigned = [];
      if (paper.projectPaperId) {
        assigned = await apiCall(`/PaperExaminers/project-paper/${paper.projectPaperId}`);
      } else if (targetProjId) {
        assigned = await apiCall(`/PaperExaminers/paper/${paper.paperId}?projectId=${targetProjId}`);
      } else {
        assigned = await apiCall(`/PaperExaminers/paper/${paper.paperId}`);
      }
      setAssignedExaminers(Array.isArray(assigned) ? assigned : []);
      setPendingRemovals([]);
    } catch (err) {
      console.error(err);
    } finally {
      setAllocationLoading(false);
    }
  };

  const handleAssign = (examinerId) => {
    const examiner = availableExaminers.find(e => e.id === examinerId);
    if (examiner) {
      setAssignedExaminers(prev => [...prev, {
        id: `temp-${Date.now()}`,
        examinerId: examiner.id,
        examiner: examiner,
        isNew: true
      }]);
    }
  };

  const handleRemoveAssignment = (assignmentId, examinerId) => {
    if (assignmentId && !assignmentId.toString().startsWith('temp-')) {
      setPendingRemovals(prev => [...prev, assignmentId]);
    }
    setAssignedExaminers(prev => prev.filter(a => a.examinerId !== (examinerId || a.examiner?.id)));
  };

  const handleDone = async () => {
    if (isProjectInactive) {
      message.warning("This project is inactive. Examiner assignments cannot be modified.");
      return;
    }
    setAllocationLoading(true);
    try {
      const newAssignments = assignedExaminers.filter(a => a.isNew);
      const targetProjId = selectedPaper?.projectId || projectId;
      const targetProjPaperId = selectedPaper?.projectPaperId;

      // When updating examiners (both removals and new assignments exist), use PUT endpoint
      // so unmarked scripts are transferred to the newly assigned examiner and marked scripts are preserved.
      const pairCount = Math.min(pendingRemovals.length, newAssignments.length);
      for (let i = 0; i < pairCount; i++) {
        await apiCall(`/PaperExaminers/${pendingRemovals[i]}`, {
          method: 'PUT',
          body: JSON.stringify({
            examinerId: newAssignments[i].examinerId,
            projectPaperId: targetProjPaperId,
            projectId: targetProjId ? parseInt(targetProjId, 10) : null
          })
        });
      }

      // Any remaining additions
      const remainingNew = newAssignments.slice(pairCount);
      if (remainingNew.length === 1) {
        await apiCall('/PaperExaminers/assign', {
          method: 'POST',
          body: JSON.stringify({
            paperId: selectedPaper?.paperId,
            projectPaperId: targetProjPaperId,
            projectId: targetProjId ? parseInt(targetProjId, 10) : null,
            examinerId: remainingNew[0].examinerId
          })
        });
      } else if (remainingNew.length > 1) {
        await apiCall('/PaperExaminers/bulk-assign', {
          method: 'POST',
          body: JSON.stringify({
            projectPaperIds: targetProjPaperId ? [targetProjPaperId] : undefined,
            paperIds: selectedPaper?.paperId ? [selectedPaper.paperId] : undefined,
            projectId: targetProjId ? parseInt(targetProjId, 10) : null,
            examinerIds: remainingNew.map(a => a.examinerId)
          })
        });
      }

      // Any remaining pure removals
      for (let i = pairCount; i < pendingRemovals.length; i++) {
        await apiCall(`/PaperExaminers/remove/${pendingRemovals[i]}`, { method: 'DELETE' });
      }

      if (newAssignments.length > 0 || pendingRemovals.length > 0) {
        message.success("Assignments updated successfully");
      }
      setShowExaminerModal(false);
      refreshTable();
    } catch (err) {
      message.error(err.message || "Failed to save some assignments");
    } finally {
      setAllocationLoading(false);
    }
  };

  const closeExaminerModal = () => {
    setShowExaminerModal(false);
    refreshTable();
  };

  // Import functionality handlers
  const handleImportSelectAll = () => {
    if (selectedImportPaperIds.length === importPapers.length && importPapers.length > 0) {
      setSelectedImportPaperIds([]);
    } else {
      setSelectedImportPaperIds(importPapers.map(p => p.paperId));
    }
  };

  const handleToggleImportPaper = (paperId) => {
    setSelectedImportPaperIds(prev =>
      prev.includes(paperId)
        ? prev.filter(id => id !== paperId)
        : [...prev, paperId]
    );
  };

  // Filter and paginate import papers
  const getFilteredImportPapers = () => {
    let filtered = [...importPapers];

    if (importSearchTerm) {
      const query = importSearchTerm.toLowerCase();
      filtered = filtered.filter(p =>
        p.paperName?.toLowerCase().includes(query) ||
        p.paperCode?.toLowerCase().includes(query) ||
        p.catchNo?.toLowerCase().includes(query)
      );
    }

    const totalCount = filtered.length;
    const totalPages = Math.ceil(totalCount / importPageSize);
    const startIdx = (importPage - 1) * importPageSize;
    const paginatedPapers = filtered.slice(startIdx, startIdx + importPageSize);

    return { papers: paginatedPapers, totalCount, totalPages };
  };

  const handleImportPapers = async () => {
    if (isProjectInactive) {
      return message.warning("This project is inactive. Importing papers is not permitted.");
    }
    if (selectedImportPaperIds.length === 0) return;

    setImporting(true);
    try {
      const res = await paperService.importPapers({
        sourcePaperIds: selectedImportPaperIds,
        targetProjectId: projectId,
        sourceProjectId: selectedSourceProject !== 'master' ? selectedSourceProject : null,
        importCatchNo: importConfig.importCatchNo,
        importSections: importConfig.importSections,
        importExaminers: importConfig.importExaminers
      });
      message.success(res?.message || `Successfully imported ${selectedImportPaperIds.length} papers`);

      // Switch back to papers-sections tab and refresh
      setActiveInnerTab('papers-sections');
      const importedIds = [...selectedImportPaperIds];
      setSelectedImportPaperIds([]);
      setImportPapers(prev => prev.filter(p => !importedIds.includes(p.paperId)));
      refreshTable();
    } catch (err) {
      message.error("Failed to import papers: " + (err.response?.data?.message || err.message));
    } finally {
      setImporting(false);
    }
  };

  // Bulk import handlers
  const handleFileSelect = (e) => {
    const files = Array.from(e.target.files || []).filter(f => f.name.toLowerCase().endsWith('.pdf'));
    if (files.length === 0) {
      message.error('Please select valid PDF files');
      return;
    }
    setSelectedFiles(prev => {
      const existingNames = new Set(prev.map(f => f.name));
      const newFiles = files.filter(f => !existingNames.has(f.name));
      return [...prev, ...newFiles];
    });
    if (e.target) e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files || []).filter(f => f.name.toLowerCase().endsWith('.pdf'));
    if (files.length === 0) {
      message.error('Please drop valid PDF files');
      return;
    }
    setSelectedFiles(prev => {
      const existingNames = new Set(prev.map(f => f.name));
      const newFiles = files.filter(f => !existingNames.has(f.name));
      return [...prev, ...newFiles];
    });
  };

  const removeFile = (fileToRemove) => {
    setSelectedFiles(prev => prev.filter(f => f !== fileToRemove));
  };

  const clearAllFiles = () => {
    setSelectedFiles([]);
  };

  const handleBulkUploadClick = () => {
    if (!projectId) {
      message.error('Please select a project before uploading');
      return;
    }
    if (selectedFiles.length === 0) {
      message.error('Please select at least one Question Paper PDF file');
      return;
    }
    setShowBulkConfirmModal(true);
  };

  const handleBulkUploadConfirm = async () => {
    setShowBulkConfirmModal(false);
    await handleBulkUpload();
  };

  const handleBulkUpload = async () => {
    if (isProjectInactive) {
      message.warning("This project is inactive. Uploading question papers is not permitted.");
      return;
    }
    if (!projectId) {
      message.error('Please select a project before uploading');
      return;
    }
    if (selectedFiles.length === 0) {
      message.error('Please select at least one Question Paper PDF file');
      return;
    }
    setIsUploading(true);
    try {
      const res = await paperService.bulkUploadQuestionPapers(projectId, selectedFiles);

      // Download failed QPs as Excel if there are any unmatched
      if (res.unmatchedCount > 0 && res.results) {
        const failedQPs = res.results.filter(r => r.status !== 'Success');
        if (failedQPs.length > 0) {
          const exportRows = failedQPs.map((qp, idx) => ({
            "S.No": idx + 1,
            "File Name": qp.fileName || '',
            "Detected Catch No": qp.catchNo || 'Not detected',
            "Status": qp.status || 'Failed',
            "Reason": qp.message || 'No matching paper found with this catch number'
          }));

          const ws = XLSX.utils.json_to_sheet(exportRows);
          ws['!cols'] = [
            { wch: 6 },   // S.No
            { wch: 35 },  // File Name
            { wch: 18 },  // Detected Catch No
            { wch: 12 },  // Status
            { wch: 45 }   // Reason
          ];

          const wb = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(wb, ws, "Failed_QP_Upload");

          const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
          const fileName = `Failed_QP_Upload_${timestamp}.xlsx`;
          XLSX.writeFile(wb, fileName);

          message.warning(`${res.unmatchedCount} QP(s) failed to upload. Check downloaded Excel for details.`);
        }
      }

      // Clear everything after upload
      setSelectedFiles([]);

      if (res.matchedCount > 0) {
        message.success(`Successfully matched and allocated ${res.matchedCount} Question Paper(s)!`);
      } else {
        message.warning(`Uploaded ${res.totalFiles} files, but no paper Catch Number matches were found.`);
      }

      // Refresh the main papers table in case some PDFs were matched
      refreshTable();
    } catch (err) {
      message.error(err.message || 'Failed to bulk upload question papers');
    } finally {
      setIsUploading(false);
    }
  };

  // Bulk Assign Examiner loaders and handlers
  const loadBulkAssignData = useCallback(async () => {
    if (!projectId && !activeUniversityId) return;
    setLoadingBulkData(true);
    try {
      const proj = projects.find(p => p.projectId === parseInt(projectId));
      const targetUnivId = proj?.universityId || activeUniversityId;

      const [papersRes, examinersRes] = await Promise.all([
        projectId
          ? apiCall(`/papers/dashboard-stats?projectId=${projectId}&page=1&pageSize=1000`)
          : Promise.resolve({ items: [] }),
        apiCall(`/users/examiners${targetUnivId ? `?universityId=${targetUnivId}` : ''}`)
      ]);

      const loadedPapers = papersRes?.items || [];
      const loadedExaminers = Array.isArray(examinersRes) ? examinersRes : (examinersRes?.items || []);

      setBulkPapers(loadedPapers);
      setBulkExaminers(loadedExaminers);
      const initialCatches = {};
      loadedPapers.forEach(p => {
        initialCatches[p.paperId] = p.catchNo || '';
      });
      setCatchNoMap(initialCatches);
      setInitialCatchNoMap(initialCatches);
    } catch (err) {
      console.error("Failed to load bulk assign data:", err);
      message.error("Failed to load papers or examiners");
    } finally {
      setLoadingBulkData(false);
    }
  }, [projectId, activeUniversityId, projects]);

  useEffect(() => {
    if (activeInnerTab === 'bulk-assign') {
      loadBulkAssignData();
    }
  }, [activeInnerTab, loadBulkAssignData]);

  // Click outside to close any open examiner dropdown
  useEffect(() => {
    const handleGlobalClick = (e) => {
      if (openDropdownPaperId && !e.target.closest('.examiner-dropdown-container')) {
        setOpenDropdownPaperId(null);
        setDropdownSearch('');
      }
      if (openPreviewDropdownKey && !e.target.closest('.preview-dropdown-container')) {
        setOpenPreviewDropdownKey(null);
        setPreviewDropdownSearch('');
      }
    };
    document.addEventListener('mousedown', handleGlobalClick);
    return () => document.removeEventListener('mousedown', handleGlobalClick);
  }, [openDropdownPaperId, openPreviewDropdownKey]);

  // Handle selecting / toggling examiner for a particular paper row
  const handleSelectExaminerForPaper = (paperId, examinerId) => {
    setAssignedExaminersMap(prev => {
      const current = prev[paperId] || [];
      const isAlreadySelected = current.includes(examinerId);
      const updated = isAlreadySelected
        ? current.filter(id => id !== examinerId)
        : [...current, examinerId];

      if (updated.length === 0) {
        const next = { ...prev };
        delete next[paperId];
        return next;
      }
      return { ...prev, [paperId]: updated };
    });
  };

  const handleClearPaperExaminer = (paperId) => {
    setAssignedExaminersMap(prev => {
      const next = { ...prev };
      delete next[paperId];
      return next;
    });
  };

  // Quick apply an examiner to all visible unassigned papers
  const handleApplyToAllFiltered = (examinerId) => {
    if (!examinerId) return;
    const targetPapers = filteredBulkPapers.filter(p => (p.expertsCount || 0) === 0);
    if (targetPapers.length === 0) {
      message.info("No unassigned papers in current view.");
      return;
    }
    const newMap = { ...assignedExaminersMap };
    targetPapers.forEach(p => {
      newMap[p.paperId] = [parseInt(examinerId)];
    });
    setAssignedExaminersMap(newMap);
    message.info(`Assigned examiner to ${targetPapers.length} unassigned paper(s)`);
    setQuickAssignExaminerId('');
  };

  const handleCancelBulkAssignments = () => {
    setAssignedExaminersMap({});
    setCatchNoMap({ ...initialCatchNoMap });
    setOpenDropdownPaperId(null);
    setDropdownSearch('');
    message.info("Pending changes reset.");
  };

  const handleSaveBulkAssignments = async () => {
    const examinerEntries = Object.entries(assignedExaminersMap).filter(([_, ids]) => ids && ids.length > 0);
    const modifiedCatchEntries = Object.entries(catchNoMap).filter(([pId, val]) => {
      const initVal = initialCatchNoMap[pId] || '';
      return val !== undefined && val !== initVal;
    });

    const touchedPaperIds = new Set([
      ...examinerEntries.map(([pId]) => parseInt(pId, 10)),
      ...modifiedCatchEntries.map(([pId]) => parseInt(pId, 10))
    ]);

    if (touchedPaperIds.size === 0) {
      message.warning("No changes to save. Please select an examiner or update Catch No for at least one paper.");
      return;
    }

    // Validate that Catch No is provided and not blank for every touched paper
    for (const pId of touchedPaperIds) {
      const paper = bulkPapers.find(p => p.paperId === pId);
      const currentCatch = (catchNoMap[pId] ?? paper?.catchNo ?? '').trim();
      if (!currentCatch) {
        message.error(`Catch Number is required for paper "${paper?.paperCode || paper?.paperName || pId}".`);
        return;
      }
    }

    setIsBulkAssigning(true);
    try {
      const catchNosPayload = {};
      touchedPaperIds.forEach(pId => {
        const cVal = (catchNoMap[pId] ?? bulkPapers.find(p => p.paperId === pId)?.catchNo ?? '').trim();
        if (cVal) {
          catchNosPayload[pId.toString()] = cVal;
        }
      });

      const examinerToPapers = {};
      examinerEntries.forEach(([paperIdStr, exIds]) => {
        const pId = parseInt(paperIdStr, 10);
        exIds.forEach(exId => {
          if (!examinerToPapers[exId]) examinerToPapers[exId] = [];
          examinerToPapers[exId].push(pId);
        });
      });

      // Save examiner assignments with their catch numbers
      if (examinerEntries.length > 0) {
        await Promise.all(
          Object.entries(examinerToPapers).map(([exIdStr, pIds]) => {
            const subCatchNos = {};
            pIds.forEach(id => {
              if (catchNosPayload[id.toString()]) subCatchNos[id.toString()] = catchNosPayload[id.toString()];
            });
            return apiCall('/paperexaminers/bulk-assign', {
              method: 'POST',
              body: {
                paperIds: pIds,
                examinerIds: [parseInt(exIdStr, 10)],
                projectId: projectId ? parseInt(projectId, 10) : null,
                catchNos: subCatchNos
              }
            });
          })
        );
      }

      // Save papers that had Catch No updated but no examiner assigned in this action
      const catchOnlyPaperIds = [...touchedPaperIds].filter(
        pId => !examinerEntries.some(([exPId]) => parseInt(exPId, 10) === pId)
      );

      if (catchOnlyPaperIds.length > 0) {
        const catchOnlyPayload = {};
        catchOnlyPaperIds.forEach(id => {
          if (catchNosPayload[id.toString()]) catchOnlyPayload[id.toString()] = catchNosPayload[id.toString()];
        });
        await apiCall('/paperexaminers/bulk-assign', {
          method: 'POST',
          body: {
            paperIds: catchOnlyPaperIds,
            examinerIds: [],
            projectId: projectId ? parseInt(projectId, 10) : null,
            catchNos: catchOnlyPayload
          }
        });
      }

      message.success(`Successfully saved configuration and assignments for ${touchedPaperIds.size} paper(s)!`);
      setAssignedExaminersMap({});
      setInitialCatchNoMap({ ...catchNoMap });
      setOpenDropdownPaperId(null);
      await loadBulkAssignData();
      refreshTable();
    } catch (err) {
      console.error(err);
      message.error("Error: " + (err.message || "Failed to save paper configurations or examiner assignments"));
    } finally {
      setIsBulkAssigning(false);
    }
  };

  // ── EXCEL TEMPLATE DOWNLOAD HANDLER ─────────────────────────────────────────
  const handleDownloadExcelTemplate = () => {
    try {
      if (!bulkPapers || bulkPapers.length === 0) {
        message.error("No papers found in this project to export.");
        return;
      }

      // Always export only unassigned papers (filter by subject if active)
      const unassigned = bulkPapers.filter(p => (p.expertsCount || 0) === 0);
      const list = bulkSubjectFilter
        ? unassigned.filter(p => String(p.subjectId) === bulkSubjectFilter)
        : unassigned;

      const exportRows = list.map((p, idx) => ({
        "S.No": idx + 1,
        "PaperCode": p.paperCode || '',
        "PaperName": p.paperName || '',
        "PaperNumber": p.paperNumber ?? '',
        "Subject": p.subjectNames?.join(', ') || p.subjectName || '',
        "CatchNo": catchNoMap[p.paperId] ?? p.catchNo ?? '',
        "MaxMarks": p.maxMarks ?? 100,
        "TotalQuestions": p.totalQuestions ?? 0,
        "Description": p.description || '',
        "ExaminerName": "" // To be filled manually by user
      }));

      const ws = XLSX.utils.json_to_sheet(exportRows);
      ws['!cols'] = [
        { wch: 6 },   // S.No
        { wch: 18 },  // PaperCode
        { wch: 32 },  // PaperName
        { wch: 14 },  // PaperNumber
        { wch: 22 },  // Subject
        { wch: 14 },  // CatchNo
        { wch: 12 },  // MaxMarks
        { wch: 16 },  // TotalQuestions
        { wch: 30 },  // Description
        { wch: 28 }   // ExaminerName
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Examiner_Allocation");

      const currProj = projects.find(p => String(p.projectId) === String(projectId));
      const projName = (currProj?.projectName || 'Project').replace(/[^a-zA-Z0-9_-]/g, '_');
      const fileName = `${projName}_Examiner_Allocation_Template.xlsx`;

      XLSX.writeFile(wb, fileName);
      message.success(`Downloaded template: ${fileName}`);
    } catch (err) {
      console.error("Failed to generate Excel template:", err);
      message.error("Failed to generate Excel template: " + (err.message || ''));
    }
  };

  // ── EXCEL UPLOAD & PARSER HANDLER ───────────────────────────────────────────
  const handleExcelUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const fileExt = file.name.split('.').pop().toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(fileExt)) {
      message.error("Please upload a valid Excel file (.xlsx, .xls) or CSV.");
      if (excelFileInputRef.current) excelFileInputRef.current.value = '';
      return;
    }

    // Size limit check (max 10MB) to mitigate ReDoS and high memory exhaustion
    if (file.size > 10 * 1024 * 1024) {
      message.error("File size exceeds 10MB limit. Please upload a smaller file.");
      if (excelFileInputRef.current) excelFileInputRef.current.value = '';
      return;
    }

    // Check if examiners are loaded
    if (!bulkExaminers || bulkExaminers.length === 0) {
      message.error("Examiners data not loaded yet. Please wait a moment and try again.");
      if (excelFileInputRef.current) excelFileInputRef.current.value = '';
      return;
    }

    setExcelFileName(file.name);
    const reader = new FileReader();

    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const rawJson = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

        if (!rawJson || rawJson.length === 0) {
          message.error("The uploaded Excel sheet contains no data rows.");
          if (excelFileInputRef.current) excelFileInputRef.current.value = '';
          return;
        }

        const firstRow = rawJson[0];
        const keys = Object.keys(firstRow);

        const idKey = keys.find(k => /paper\s*id/i.test(k) || /^id$/i.test(k));
        const codeKey = keys.find(k => /paper\s*code/i.test(k) || /^code$/i.test(k));
        const nameKey = keys.find(k => /paper\s*name/i.test(k) || /^name$/i.test(k));
        const numberKey = keys.find(k => /paper\s*num(ber)?/i.test(k) || /paper\s*no/i.test(k));
        const catchKey = keys.find(k => /catch/i.test(k));
        const maxMarksKey = keys.find(k => /max\s*marks/i.test(k));
        const totalQKey = keys.find(k => /total\s*questions/i.test(k) || /questions/i.test(k));
        const descKey = keys.find(k => /desc(ription)?/i.test(k));
        const examinerKey = keys.find(k => /examiner(\s*name)?/i.test(k) || /evaluator/i.test(k) || /expert/i.test(k));

        if (!examinerKey) {
          message.error("Could not find 'Examiner Name' column in Excel. Please use the downloaded template.");
          if (excelFileInputRef.current) excelFileInputRef.current.value = '';
          return;
        }

        const previewRows = [];

        rawJson.forEach((row, rowIndex) => {
          const rowId = idKey ? row[idKey] : null;
          const rowCode = codeKey ? String(row[codeKey]).trim() : '';
          const rowCatch = catchKey ? String(row[catchKey]).trim() : '';
          const rowName = nameKey ? String(row[nameKey] || '').trim() : '';
          const rowNumber = numberKey && row[numberKey] !== '' ? parseInt(row[numberKey], 10) : null;
          const rowMaxMarks = maxMarksKey && row[maxMarksKey] !== '' ? parseFloat(row[maxMarksKey]) : null;
          const rowTotalQuestions = totalQKey && row[totalQKey] !== '' ? parseInt(row[totalQKey], 10) : null;
          const rowDesc = descKey ? String(row[descKey] || '').trim() : '';
          const rawExaminerName = String(row[examinerKey] || '').trim();

          // Match paper in bulkPapers
          let matchedPaper = null;
          if (rowId) {
            matchedPaper = bulkPapers.find(p => String(p.paperId) === String(rowId));
          }
          if (!matchedPaper && rowCode) {
            matchedPaper = bulkPapers.find(p => p.paperCode?.trim().toLowerCase() === rowCode.toLowerCase());
          }
          if (!matchedPaper && rowCatch) {
            matchedPaper = bulkPapers.find(p => p.catchNo?.trim() === rowCatch);
          }

          if (!matchedPaper) {
            // Paper does not belong to this project or not found
            return;
          }

          const baseRow = {
            key: `row-${rowIndex}-${matchedPaper.paperId}`,
            paper: matchedPaper,
            catchNo: rowCatch || matchedPaper.catchNo || '',
            paperName: rowName || matchedPaper.paperName || '',
            paperNumber: rowNumber ?? matchedPaper.paperNumber ?? '',
            maxMarks: rowMaxMarks ?? matchedPaper.maxMarks ?? 100,
            totalQuestions: rowTotalQuestions ?? matchedPaper.totalQuestions ?? 0,
            description: rowDesc || matchedPaper.description || '',
            excelExaminerName: rawExaminerName,
          };

          if (!rawExaminerName) {
            previewRows.push({
              ...baseRow,
              matchStatus: 'empty',
              candidates: [],
              selectedExaminerId: null
            });
            return;
          }

          const cleanInput = rawExaminerName.toLowerCase().replace(/^(dr\.|prof\.|dr|prof|mr\.|ms\.|mrs\.|mr|ms|mrs)\s+/i, '').trim();

          // 1. Exact full name match
          const exactMatches = bulkExaminers.filter(ex =>
            ex.name?.trim().toLowerCase() === rawExaminerName.toLowerCase()
          );

          let matchingExaminers = exactMatches;

          // 2. Title-normalized match (e.g. "John Doe" vs "Prof John Doe")
          if (matchingExaminers.length === 0) {
            const titleNormalizedMatches = bulkExaminers.filter(ex => {
              const exClean = (ex.name || '').toLowerCase().replace(/^(dr\.|prof\.|dr|prof|mr\.|ms\.|mrs\.|mr|ms|mrs)\s+/i, '').trim();
              return exClean === cleanInput;
            });
            if (titleNormalizedMatches.length > 0) {
              matchingExaminers = titleNormalizedMatches;
            }
          }

          // 3. Substring/partial match if still not found
          if (matchingExaminers.length === 0 && cleanInput.length >= 3) {
            const partialMatches = bulkExaminers.filter(ex =>
              (ex.name || '').toLowerCase().includes(cleanInput)
            );
            if (partialMatches.length > 0) {
              matchingExaminers = partialMatches;
            }
          }

          if (matchingExaminers.length === 1) {
            previewRows.push({
              ...baseRow,
              matchStatus: 'matched',
              candidates: matchingExaminers,
              selectedExaminerId: matchingExaminers[0].id
            });
          } else if (matchingExaminers.length > 1) {
            // Multiple examiners have the same name: Coordinator must choose from candidates
            previewRows.push({
              ...baseRow,
              matchStatus: 'multiple',
              candidates: matchingExaminers,
              selectedExaminerId: null
            });
          } else {
            previewRows.push({
              ...baseRow,
              matchStatus: 'not_found',
              candidates: bulkExaminers,
              selectedExaminerId: null
            });
          }
        });

        if (previewRows.length === 0) {
          message.warning("No matching project papers found in the uploaded Excel.");
          if (excelFileInputRef.current) excelFileInputRef.current.value = '';
          return;
        }

        setExcelPreviewData(previewRows);
        setExcelPreviewFilter('all');
        message.success(`Parsed ${previewRows.length} papers from Excel. Review allocations below!`);
      } catch (err) {
        console.error("Failed to parse Excel file:", err);
        message.error("Failed to read Excel file: " + (err.message || ''));
      } finally {
        if (excelFileInputRef.current) excelFileInputRef.current.value = '';
      }
    };

    reader.readAsArrayBuffer(file);
  };

  const handleSelectExaminerInPreview = (rowKey, examinerId) => {
    setExcelPreviewData(prev => {
      if (!prev) return prev;
      return prev.map(item => {
        if (item.key === rowKey) {
          return {
            ...item,
            selectedExaminerId: examinerId ? parseInt(examinerId) : null
          };
        }
        return item;
      });
    });
  };

  const handleConfirmExcelAssignments = async () => {
    if (!excelPreviewData) return;

    // Validate that all papers have Catch No
    const missingCatchNo = excelPreviewData.some(r => !r.catchNo || !r.catchNo.toString().trim());
    if (missingCatchNo) {
      message.error("Catch number is required for all papers. Please fill in any missing Catch No.");
      return;
    }

    const rowsToAssign = excelPreviewData.filter(r => r.selectedExaminerId);

    if (rowsToAssign.length === 0) {
      message.warning("No examiners selected to assign. Please select examiners for the papers.");
      return;
    }

    const unresolvedMultiple = excelPreviewData.filter(r => r.matchStatus === 'multiple' && !r.selectedExaminerId);
    if (unresolvedMultiple.length > 0) {
      const proceed = window.confirm(
        `${unresolvedMultiple.length} paper(s) have multiple matching examiners that have not been selected and will be skipped. Do you want to proceed with assigning the remaining ${rowsToAssign.length} paper(s)?`
      );
      if (!proceed) return;
    }

    setIsUploadingExcel(true);
    try {
      const catchNosPayload = {};
      const paperUpdatesPayload = {};
      excelPreviewData.forEach(r => {
        if (r.paper?.paperId) {
          const pId = r.paper.paperId.toString();
          if (r.catchNo) {
            catchNosPayload[pId] = r.catchNo.toString().trim();
          }
          paperUpdatesPayload[pId] = {
            paperName: r.paperName,
            paperNumber: r.paperNumber ? parseInt(r.paperNumber, 10) : null,
            maxMarks: r.maxMarks ? parseFloat(r.maxMarks) : null,
            totalQuestions: r.totalQuestions !== undefined && r.totalQuestions !== '' ? parseInt(r.totalQuestions, 10) : null,
            description: r.description,
            catchNo: r.catchNo
          };
        }
      });

      const examinerToPapers = {};
      rowsToAssign.forEach(r => {
        const exId = r.selectedExaminerId;
        const pId = r.paper.paperId;
        if (!examinerToPapers[exId]) examinerToPapers[exId] = [];
        examinerToPapers[exId].push(pId);
      });

      await Promise.all(
        Object.entries(examinerToPapers).map(([exIdStr, pIds]) => {
          const groupCatchNos = {};
          const groupPaperUpdates = {};
          pIds.forEach(id => {
            const idStr = id.toString();
            if (catchNosPayload[idStr]) {
              groupCatchNos[idStr] = catchNosPayload[idStr];
            }
            if (paperUpdatesPayload[idStr]) {
              groupPaperUpdates[idStr] = paperUpdatesPayload[idStr];
            }
          });
          return apiCall('/paperexaminers/bulk-assign', {
            method: 'POST',
            body: {
              paperIds: pIds,
              examinerIds: [parseInt(exIdStr)],
              projectId: projectId ? parseInt(projectId, 10) : null,
              catchNos: groupCatchNos,
              paperUpdates: groupPaperUpdates
            }
          });
        })
      );

      // Also upsert catch numbers & paper updates for any papers in Excel preview without an examiner assigned
      const papersWithoutExaminer = excelPreviewData.filter(r => !r.selectedExaminerId && r.paper?.paperId);
      if (papersWithoutExaminer.length > 0) {
        const remainingCatchNos = {};
        const remainingPaperUpdates = {};
        papersWithoutExaminer.forEach(r => {
          const idStr = r.paper.paperId.toString();
          if (r.catchNo) {
            remainingCatchNos[idStr] = r.catchNo.toString().trim();
          }
          if (paperUpdatesPayload[idStr]) {
            remainingPaperUpdates[idStr] = paperUpdatesPayload[idStr];
          }
        });
        if (Object.keys(remainingCatchNos).length > 0 || Object.keys(remainingPaperUpdates).length > 0) {
          await apiCall('/paperexaminers/bulk-assign', {
            method: 'POST',
            body: {
              paperIds: papersWithoutExaminer.map(r => r.paper.paperId),
              examinerIds: [],
              projectId: projectId ? parseInt(projectId, 10) : null,
              catchNos: remainingCatchNos,
              paperUpdates: remainingPaperUpdates
            }
          });
        }
      }

      message.success(`Successfully assigned examiners and updated paper configuration for ${excelPreviewData.length} paper(s) from Excel!`);
      setExcelPreviewData(null);
      setExcelFileName('');
      await loadBulkAssignData();
      refreshTable();
    } catch (err) {
      console.error("Failed to commit Excel bulk assignments:", err);
      message.error("Failed to save assignments: " + (err.message || ''));
    } finally {
      setIsUploadingExcel(false);
    }
  };

  const handleCancelExcelPreview = () => {
    setExcelPreviewData(null);
    setExcelPreviewFilter('all');
    setExcelFileName('');
    setOpenPreviewDropdownKey(null);
    setPreviewSubjectFilter('');
  };

  // Derive unique subjects (with id) from bulkPapers for the subject filter
  const bulkSubjectOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    bulkPapers.forEach(p => {
      if (p.subjectName && p.subjectId && !seen.has(p.subjectId)) {
        seen.add(p.subjectId);
        list.push({ label: p.subjectName, value: String(p.subjectId) });
      }
    });
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [bulkPapers]);

  // When subject filter changes, reload examiners for that specific subject
  useEffect(() => {
    if (!bulkSubjectFilter) {
      // No subject selected – reload all examiners for the university (filtering happens per row)
      (async () => {
        try {
          const proj = projects.find(p => p.projectId === parseInt(projectId));
          const targetUnivId = proj?.universityId || activeUniversityId;
          const res = await apiCall(`/users/examiners${targetUnivId ? `?universityId=${targetUnivId}` : ''}`);
          setBulkExaminers(Array.isArray(res) ? res : (res?.items || []));
        } catch { /* silent */ }
      })();
    } else {
      // Subject selected – fetch examiners for that specific subject only
      (async () => {
        try {
          const proj = projects.find(p => p.projectId === parseInt(projectId));
          const targetUnivId = proj?.universityId || activeUniversityId;
          const univPart = targetUnivId ? `&universityId=${targetUnivId}` : '';
          const res = await apiCall(`/users/examiners?subjectId=${bulkSubjectFilter}${univPart}`);
          setBulkExaminers(Array.isArray(res) ? res : (res?.items || []));
        } catch { /* silent */ }
      })();
    }
  }, [bulkSubjectFilter, projectId, activeUniversityId, projects]);

  const previewSubjectOptions = useMemo(() => {
    if (!excelPreviewData) return [];
    const seen = new Set();
    const list = [];
    excelPreviewData.forEach(r => {
      const sub = r.subjectName || r.subject || '';
      if (sub && !seen.has(sub)) { seen.add(sub); list.push(sub); }
    });
    return list.sort();
  }, [excelPreviewData]);

  const filteredBulkPapers = bulkPapers.filter(p => {
    // Always show only unassigned papers
    if ((p.expertsCount || 0) > 0) return false;

    const matchesSearch = !bulkPaperSearch ||
      p.paperCode?.toLowerCase().includes(bulkPaperSearch.toLowerCase()) ||
      p.paperName?.toLowerCase().includes(bulkPaperSearch.toLowerCase()) ||
      p.subjectName?.toLowerCase().includes(bulkPaperSearch.toLowerCase()) ||
      p.catchNo?.toLowerCase().includes(bulkPaperSearch.toLowerCase());

    if (!matchesSearch) return false;

    if (bulkSubjectFilter) {
      // bulkSubjectFilter stores the subjectId as string
      return String(p.subjectId) === bulkSubjectFilter;
    }

    return true;
  });

  const totalBulkCount = filteredBulkPapers.length;
  const totalBulkPages = Math.max(1, Math.ceil(totalBulkCount / bulkPageSize));

  const paginatedBulkPapers = useMemo(() => {
    const start = (bulkPage - 1) * bulkPageSize;
    return filteredBulkPapers.slice(start, start + bulkPageSize);
  }, [filteredBulkPapers, bulkPage, bulkPageSize]);

  useEffect(() => {
    setBulkPage(1);
  }, [bulkPaperSearch, bulkSubjectFilter]);

  useEffect(() => {
    if (bulkPage > totalBulkPages && totalBulkPages > 0) {
      setBulkPage(totalBulkPages);
    }
  }, [bulkPage, totalBulkPages]);

  const touchedPaperIds = useMemo(() => {
    const set = new Set();
    Object.keys(assignedExaminersMap).forEach(pId => {
      if (assignedExaminersMap[pId]?.length > 0) set.add(pId);
    });
    Object.keys(catchNoMap).forEach(pId => {
      if ((catchNoMap[pId] ?? '') !== (initialCatchNoMap[pId] ?? '')) set.add(pId);
    });
    return set;
  }, [assignedExaminersMap, catchNoMap, initialCatchNoMap]);

  const pendingAssignedCount = touchedPaperIds.size;

  // Distinct allotted examiners for the project
  const [allottedExaminersList, setAllottedExaminersList] = useState([]);

  const loadAllottedExaminers = useCallback(async () => {
    if (!projectId) {
      setAllottedExaminersList([]);
      return;
    }
    try {
      const res = await apiCall(`/papers/allotted-examiners?projectId=${projectId}`);
      if (Array.isArray(res)) {
        setAllottedExaminersList(res);
      }
    } catch {
      /* silent */
    }
  }, [projectId]);

  useEffect(() => {
    loadAllottedExaminers();
  }, [loadAllottedExaminers]);

  const examinerFilterOptions = useMemo(() => {
    const options = [
      { value: 'allotted', label: 'Examiners Allotted' },
      { value: 'not_allotted', label: 'Not Allotted' }
    ];
    const seen = new Set();
    // Only show distinct examiners that have actually been allotted to this project
    (allottedExaminersList || []).forEach(ex => {
      const id = ex.id || ex.examinerId;
      const name = ex.name || ex.examinerName;
      if (id && name && !seen.has(String(id))) {
        seen.add(String(id));
        options.push({ value: String(id), label: name });
      }
    });
    // Also include any distinct allotted examiners present in currently loaded papers
    (papers || []).forEach(p => {
      (p.assignedExaminers || []).forEach(ex => {
        if (ex.id && ex.name && !seen.has(String(ex.id))) {
          seen.add(String(ex.id));
          options.push({ value: String(ex.id), label: ex.name });
        }
      });
    });
    return options;
  }, [allottedExaminersList, papers]);

  const SortHeader = ({ label, field, isCenter = false, hasFilter = false, customFilter, filterOptions, className = '' }) => {
    const isSorted = sortField === field;
    return (
      <th onClick={() => handleSort(field)} className={`px-4 py-3 cursor-pointer hover:bg-gray-100 transition-colors select-none ${isCenter ? 'text-center' : ''} ${className}`}>
        <div className={`flex items-center gap-1 ${isCenter ? 'justify-center' : ''}`}>
          <span>{label}</span>
          <span className="text-[9px] text-gray-400">{isSorted ? (sortOrder === 'asc' ? ' ▲' : ' ▼') : ' ⇅'}</span>
          {hasFilter && !customFilter && (
            <ColumnFilter columnKey={field} currentFilter={filters[field]} setFilter={setFilter} placeholder={`Filter ${label.toLowerCase()}...`} options={filterOptions} />
          )}
          {customFilter && (
            <div onClick={(e) => e.stopPropagation()} className="ml-1">
              {customFilter}
            </div>
          )}
        </div>
      </th>
    );
  };

  return (
    <div className={!isTab ? "min-h-[calc(100vh-64px)] bg-transparent w-full max-w-none px-4 py-2 lg:px-6 lg:py-2.5" : "w-full"}>
      <div className={!isTab ? "w-full space-y-2.5" : ""}>
        {!isTab && (
          <div className="bg-white rounded-xl border border-gray-100 px-4 py-2 shadow-sm relative z-40">
            <ProjectConfigHeader
              initialProjectName={currentProject?.projectName}
              title="Papers & Sections Management"
              titleIcon={<FileText size={18} />}
            />
          </div>
        )}
        {(!projectId && !isTab) ? (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-16 text-center">
            <FileText size={48} className="mx-auto text-gray-200 mb-4" />
            <h3 className="text-xl font-black text-gray-900 mb-2">Select a Project</h3>
            <p className="text-sm font-semibold text-gray-500">
              Please select a project from the dropdown above to view its papers and sections.
            </p>
          </div>
        ) : (
          <>
            {/* Heading is now handled by ProjectConfigHeader in ProjectDashboard */}



            <div className={showForm ? "grid grid-cols-1 xl:grid-cols-12 gap-5 items-start" : "w-full"}>
              <div className={showForm ? "xl:col-span-7 space-y-4 min-w-0" : "w-full space-y-4 min-w-0"}>
                {isProjectInactive && (
                  <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 rounded-xl flex items-center justify-between shadow-sm mb-3">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="text-amber-500 shrink-0" size={18} />
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider">Project is Inactive (Read-Only)</p>
                        <p className="text-xs text-amber-700">This project is inactive. No new papers, sections, question papers, or examiner assignments can be added or updated.</p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 bg-amber-200 text-amber-800 rounded-full text-[10px] font-black uppercase tracking-wider">
                      Inactive
                    </span>
                  </div>
                )}

                {/* Papers Main Table Area */}
                <div className={`bg-white rounded-xl border border-gray-100 shadow-sm ${activeInnerTab === 'bulk-assign' ? 'overflow-visible' : 'overflow-hidden'}`}>
                  {/* ── TOOLBAR: Tabs left | Actions right ── */}
                  <div className="flex items-center border-b border-gray-100 bg-white">
                    {/* LEFT: Tab switcher (always visible) */}
                    {projectId && (
                      <div className="flex items-stretch h-full shrink-0">
                        <button
                          onClick={() => setActiveInnerTab('papers-sections')}
                          className={`flex items-center gap-2 px-5 py-4 text-xs font-extrabold tracking-wide border-b-2 transition-all duration-150 whitespace-nowrap cursor-pointer ${activeInnerTab === 'papers-sections'
                            ? 'border-teal-600 text-teal-700 bg-teal-50/50'
                            : 'border-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                            }`}
                        >
                          <FileText size={13} className={activeInnerTab === 'papers-sections' ? 'text-teal-700' : 'text-gray-400'} />
                          Papers & Sections
                        </button>
                        <button
                          onClick={() => setActiveInnerTab('import-papers')}
                          className={`flex items-center gap-2 px-5 py-4 text-xs font-extrabold tracking-wide border-b-2 transition-all duration-150 whitespace-nowrap cursor-pointer ${activeInnerTab === 'import-papers'
                            ? 'border-teal-600 text-teal-700 bg-teal-50/50'
                            : 'border-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                            }`}
                        >
                          <Folder size={13} className={activeInnerTab === 'import-papers' ? 'text-teal-700' : 'text-gray-400'} />
                          Import from Project
                        </button>
                        <button
                          onClick={() => setActiveInnerTab('bulk-import')}
                          className={`flex items-center gap-2 px-5 py-4 text-xs font-extrabold tracking-wide border-b-2 transition-all duration-150 whitespace-nowrap cursor-pointer ${activeInnerTab === 'bulk-import'
                            ? 'border-teal-600 text-teal-700 bg-teal-50/50'
                            : 'border-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                            }`}
                        >
                          <Upload size={13} className={activeInnerTab === 'bulk-import' ? 'text-teal-700' : 'text-gray-400'} />
                          Bulk QP Import
                        </button>
                        <button
                          onClick={() => setActiveInnerTab('bulk-assign')}
                          className={`flex items-center gap-2 px-5 py-4 text-xs font-extrabold tracking-wide border-b-2 transition-all duration-150 whitespace-nowrap cursor-pointer ${activeInnerTab === 'bulk-assign'
                            ? 'border-teal-600 text-teal-700 bg-teal-50/50'
                            : 'border-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
                            }`}
                        >
                          <UserCheck size={13} className={activeInnerTab === 'bulk-assign' ? 'text-teal-700' : 'text-gray-400'} />
                          Bulk Assign Examiner
                        </button>
                      </div>
                    )}

                    {/* DIVIDER */}
                    <div className="flex-1" />

                    {/* RIGHT: Conditional toolbar based on active tab */}
                    <div className="flex items-center gap-2 px-4 py-3">
                      {/* Papers & Sections Tab Actions */}
                      {activeInnerTab === 'papers-sections' && (
                        <>
                          {/* Bulk section allocation (shown only when papers selected) */}
                          {selectedPaperIds.length > 0 && !isProjectInactive && (
                            <button
                              onClick={() => {
                                const selectedPapersList = papers.filter(p => selectedPaperIds.includes(p.paperId));
                                if (selectedPapersList.length > 1) {
                                  const refQ = Number(selectedPapersList[0].totalQuestions ?? 0);
                                  const refM = parseFloat(selectedPapersList[0].maxMarks ?? 0) || 0;
                                  const hasMismatch = selectedPapersList.some(
                                    p => Number(p.totalQuestions ?? 0) !== refQ || Math.abs((parseFloat(p.maxMarks ?? 0) || 0) - refM) > 0.01
                                  );
                                  if (hasMismatch) {
                                    message.error("Selected papers have different Total Questions or Max Marks. Only papers with the same Total Questions and Max Marks can be allocated sections together.");
                                    return;
                                  }
                                }
                                setShowImportSectionsModal(true);
                              }}
                              className="animate-in fade-in slide-in-from-right-2 duration-200 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-[10px] uppercase tracking-wider px-3 py-2 rounded-lg transition-all shadow-sm flex items-center gap-1.5 whitespace-nowrap"
                              title="Allocate Sections to Selected"
                            >
                              <Copy size={12} />
                              <span className="hidden sm:inline">Allocate Sections</span>
                              <span className="sm:hidden">{selectedPaperIds.length}</span>
                            </button>
                          )}

                          {/* Search */}
                          <div className="relative">
                            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                            <input
                              type="text"
                              placeholder="Search papers..."
                              value={tableSearch}
                              onChange={(e) => setTableSearch(e.target.value)}
                              className="pl-8 pr-3 py-2 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 focus:bg-white w-44 transition-all shadow-none"
                            />
                          </div>

                          {/* Column Visibility Selector */}
                          <div className="relative" ref={columnDropdownRef}>
                            <button
                              type="button"
                              onClick={() => setShowColumnDropdown(prev => !prev)}
                              className="flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 rounded-lg text-xs font-semibold shadow-2xs hover:border-gray-300 transition-all cursor-pointer whitespace-nowrap"
                              title="Select which columns to display"
                            >
                              <Columns size={13} className="text-gray-500" />
                              <span>Columns</span>
                              <span className="text-[10px] bg-gray-100 text-gray-600 font-bold px-1.5 py-0.5 rounded-full">
                                {COLUMN_DEFINITIONS.filter(col => visibleColumns[col.key]).length}/{COLUMN_DEFINITIONS.length}
                              </span>
                              <ChevronDown size={12} className={`text-gray-400 transition-transform ${showColumnDropdown ? 'rotate-180' : ''}`} />
                            </button>

                            {showColumnDropdown && (
                              <div className="absolute right-0 top-full mt-1.5 w-60 bg-white border border-gray-200 rounded-xl shadow-xl z-50 p-3 space-y-2 font-sans animate-in fade-in zoom-in-95 duration-100">
                                <div className="flex items-center justify-between pb-1.5 border-b border-gray-100">
                                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500">Visible Columns</span>
                                  <button
                                    type="button"
                                    onClick={resetColumnsToDefault}
                                    className="text-[10px] font-bold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer"
                                  >
                                    Reset
                                  </button>
                                </div>
                                <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                                  {COLUMN_DEFINITIONS.map(col => (
                                    <label
                                      key={col.key}
                                      className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-gray-50 cursor-pointer text-xs transition-colors"
                                    >
                                      <span className="text-gray-700 font-semibold">{col.label}</span>
                                      <input
                                        type="checkbox"
                                        checked={!!visibleColumns[col.key]}
                                        onChange={() => toggleColumnVisibility(col.key)}
                                        className="rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer w-4 h-4"
                                      />
                                    </label>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Add Paper */}
                          {!isProjectInactive && hasPermission("CREATE_PAPER") && (
                            <button
                              onClick={() => {
                                setFormData({
                                  paperCode: "", paperName: "", paperNumber: "", maxMarks: "", totalQuestions: "", description: "",
                                  catchNo: "", projectId: projectId || "", isActive: true, questionPaperPdfUrl: "",
                                });
                                setSelectedSubjects([]);
                                setSelectedMasterSectionIds([]);
                                setPendingAddPdfFile(null);
                                setSelectedEditFileName("");
                                setEditAssignedExaminers([]);
                                setEditPendingRemovals([]);
                                setEditingPaper(null);
                                setEditingId(null);
                                setShowForm(true);
                              }}
                              className="flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-bold text-[10px] uppercase tracking-wider transition-all shadow-sm hover:shadow shrink-0 cursor-pointer whitespace-nowrap"
                            >
                              <Plus size={13} /> Add Paper
                            </button>
                          )}
                        </>
                      )}

                      {/* Import from Project Tab Actions */}
                      {activeInnerTab === 'import-papers' && (
                        <>
                          {/* Import button (show when papers selected) */}
                          {selectedImportPaperIds.length > 0 && (
                            <button
                              onClick={handleImportPapers}
                              disabled={importing}
                              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-extrabold text-white shadow-sm transition-all whitespace-nowrap ${importing
                                ? 'bg-gray-300 cursor-not-allowed'
                                : 'bg-teal-700 hover:bg-teal-800'
                                }`}
                            >
                              {importing ? (
                                <Loader size={13} className="animate-spin" />
                              ) : (
                                <Folder size={13} />
                              )}
                              {importing ? 'Importing...' : `Import ${selectedImportPaperIds.length} Papers`}
                            </button>
                          )}

                          {/* Project selector */}
                          <div className="flex items-center gap-2">
                            <div className="relative">
                              {loadingImportProjects ? (
                                <div className="flex items-center gap-2 text-gray-500 text-sm p-2">
                                  <Loader size={16} className="animate-spin text-teal-700" />
                                  <span className="font-semibold">Loading...</span>
                                </div>
                              ) : importProjects.length === 0 ? (
                                <div className="text-sm text-amber-700 font-semibold">No projects found</div>
                              ) : (
                                <select
                                  value={selectedSourceProject}
                                  onChange={(e) => setSelectedSourceProject(e.target.value)}
                                  className="bg-white border border-gray-200 hover:border-gray-300 focus:border-teal-500 rounded-lg text-xs font-bold text-gray-800 px-2 py-1.5 pr-6 min-w-[200px] outline-none appearance-none cursor-pointer"
                                >
                                  <option value="" disabled>-- Select a project --</option>
                                  {importProjects.map((proj) => (
                                    <option key={proj.projectId} value={proj.projectId}>
                                      {proj.projectName} {proj.projectId !== 'master' && `(PRJ-${proj.projectId})`}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>

                          {/* Search */}
                          <div className="relative">
                            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                            <input
                              type="text"
                              placeholder="Search papers..."
                              value={importSearchTerm}
                              onChange={(e) => {
                                setImportSearchTerm(e.target.value);
                                setImportPage(1); // Reset to first page when searching
                              }}
                              className="pl-8 pr-3 py-2 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 focus:bg-white w-44 transition-all shadow-none"
                            />
                          </div>
                        </>
                      )}

                      {/* Bulk QP Import and Bulk Assign Examiner tabs use their dedicated in-tab action bars below */}

                      {/* Bulk Assign Examiner tab uses the in-table action strip directly below */}
                    </div>
                  </div>

                  {/* TAB CONTENT AREA - Conditional rendering based on active tab */}
                  {activeInnerTab === 'papers-sections' && (
                    <>
                      {tableLoading && papers.length === 0 ? (
                        <div className="p-16 text-center">
                          <div className="animate-spin w-8 h-8 border-4 border-teal-600 border-t-transparent rounded-full mx-auto mb-4"></div>
                          <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Loading Papers...</p>
                        </div>
                      ) : papers.length === 0 ? (
                        <div className="p-16 text-center">
                          <FileText size={32} className="mx-auto text-gray-200 mb-2" />
                          <p className="text-xs font-bold uppercase tracking-wider text-gray-400">No Papers Found</p>
                        </div>
                      ) : (
                        <>
                          <TablePagination
                            page={page}
                            totalPages={totalPages}
                            totalCount={totalCount}
                            pageSize={pageSize}
                            setPage={setPage}
                            setPageSize={setPageSize}
                            position="top"
                          />
                          <div className="overflow-x-auto">
                            <table className="w-full text-left">
                              <thead className="bg-gray-50 text-[10px] uppercase font-bold text-gray-400 tracking-wider">
                                <tr>
                                  <th className="px-3 py-3.5 w-10 text-center border-b border-gray-100">
                                    <input
                                      type="checkbox"
                                      checked={isAllEligibleSelected && papers.length > 0}
                                      disabled={selectedPaperIds.length === 0 && hasMixedSpecsOnPage}
                                      onChange={toggleSelectAll}
                                      title={
                                        selectedPaperIds.length === 0 && hasMixedSpecsOnPage
                                          ? "Papers have different Total Questions or Max Marks. Check one paper first to select matching papers."
                                          : selectedPaperIds.length > 0
                                          ? "Select/Deselect all matching papers on this page"
                                          : "Select All"
                                      }
                                      className={`rounded border-gray-300 text-teal-700 focus:ring-teal-500 w-4 h-4 ${
                                        selectedPaperIds.length === 0 && hasMixedSpecsOnPage
                                          ? 'opacity-40 cursor-not-allowed'
                                          : 'cursor-pointer'
                                      }`}
                                    />
                                  </th>
                                  {visibleColumns.paperCode && (
                                    <SortHeader
                                      label="Paper Code"
                                      field="paperCode"
                                      hasFilter={true}
                                      className="sticky left-0 z-20 bg-gray-50 border-r border-gray-200/80 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)]"
                                    />
                                  )}
                                  {visibleColumns.paperName && <SortHeader label="Paper Name" field="paperName" hasFilter={true} />}
                                  {visibleColumns.catchNo && <SortHeader label="Catch No" field="catchNo" hasFilter={true} isCenter={true} />}
                                  {visibleColumns.paperNumber && <SortHeader label="Paper No" field="paperNumber" isCenter={true} />}
                                  {visibleColumns.subjectName && <SortHeader label="Subject" field="subjectName" hasFilter={true} />}
                                  {visibleColumns.totalQuestions && <SortHeader label="Total Qs" field="totalQuestions" isCenter={true} />}
                                  {visibleColumns.maxMarks && <SortHeader label="Max Marks" field="maxMarks" isCenter={true} />}
                                  {visibleColumns.questionPaper && (
                                    <SortHeader
                                      label="Question Paper"
                                      field="qpStatus"
                                      isCenter={true}
                                      hasFilter={true}
                                      filterOptions={[
                                        { value: 'uploaded', label: 'PDF Uploaded' },
                                        { value: 'missing', label: 'PDF Not Uploaded' }
                                      ]}
                                    />
                                  )}
                                  {visibleColumns.assignedExaminers && (
                                    <SortHeader
                                      label="Allotted Examiners"
                                      field="examinerFilter"
                                      isCenter={true}
                                      hasFilter={true}
                                      filterOptions={examinerFilterOptions}
                                    />
                                  )}
                                  <th className="px-4 py-3.5 text-right border-b border-gray-100 min-w-[120px]">Actions</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-100 text-xs font-bold text-gray-700">
                                {papers.map((paper, index) => {
                                  const isSelected = selectedPaperIds.includes(paper.paperId);
                                  const isEditing = inlineEditingId === paper.paperId;
                                  const isCompatibleWithSelection = isPaperSelectable(paper);
                                  const isCheckboxDisabled = !isSelected && !isCompatibleWithSelection;

                                  if (isEditing) {
                                    return (
                                      <tr key={paper.paperId} className="bg-amber-50/50 border-y-2 border-amber-300 transition-colors animate-in fade-in duration-100">
                                        {/* Checkbox */}
                                        <td className="px-3 py-2 text-center">
                                          <input type="checkbox" disabled className="rounded border-gray-300 text-gray-300 opacity-40 cursor-not-allowed w-4 h-4" />
                                        </td>

                                        {/* Paper Code */}
                                        {visibleColumns.paperCode && (
                                          <td className="px-3 py-2 sticky left-0 z-10 bg-amber-50 border-r border-amber-200/80 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)]">
                                            <div className="flex flex-col items-start gap-1">
                                              <input
                                                type="text"
                                                placeholder="Code *"
                                                required
                                                value={inlineFormData.paperCode}
                                                onChange={(e) => setInlineFormData(prev => ({ ...prev, paperCode: e.target.value }))}
                                                className={`w-28 px-2 py-1 text-xs font-mono font-bold bg-white border rounded-md focus:outline-none focus:ring-2 shadow-2xs ${!inlineFormData.paperCode?.trim() ? 'border-rose-400 focus:ring-rose-400' : 'border-gray-300 focus:ring-teal-500'
                                                  }`}
                                                title="Paper Code (Required)"
                                              />
                                              <span className="inline-block text-[9px] font-bold uppercase tracking-wider text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                                Editing
                                              </span>
                                            </div>
                                          </td>
                                        )}

                                        {/* Paper Name */}
                                        {visibleColumns.paperName && (
                                          <td className="px-3 py-2">
                                            <input
                                              type="text"
                                              placeholder="Paper Name *"
                                              required
                                              value={inlineFormData.paperName}
                                              onChange={(e) => setInlineFormData(prev => ({ ...prev, paperName: e.target.value }))}
                                              className={`w-44 px-2 py-1 text-xs font-semibold bg-white border rounded-md focus:outline-none focus:ring-2 shadow-2xs ${!inlineFormData.paperName?.trim() ? 'border-rose-400 focus:ring-rose-400' : 'border-gray-300 focus:ring-teal-500'
                                                }`}
                                              title="Paper Name (Required)"
                                            />
                                          </td>
                                        )}

                                        {/* Catch No */}
                                        {visibleColumns.catchNo && (
                                          <td className="px-3 py-2 text-center">
                                            <div className="inline-flex flex-col items-center">
                                              <input
                                                type="text"
                                                placeholder="Catch *"
                                                required
                                                value={inlineFormData.catchNo}
                                                onChange={(e) => setInlineFormData(prev => ({ ...prev, catchNo: e.target.value }))}
                                                className={`w-24 px-1.5 py-1 text-xs font-mono font-bold text-center bg-white border rounded-md focus:outline-none focus:ring-2 shadow-2xs ${!inlineFormData.catchNo?.trim() ? 'border-rose-400 bg-rose-50/50 text-rose-800 focus:ring-rose-400' : 'border-gray-300 focus:ring-teal-500'
                                                  }`}
                                                title="Catch Number (Required)"
                                              />
                                              {!inlineFormData.catchNo?.trim() && (
                                                <span className="text-[9px] text-rose-500 font-bold leading-tight mt-0.5">Required</span>
                                              )}
                                            </div>
                                          </td>
                                        )}

                                        {/* Paper Number */}
                                        {visibleColumns.paperNumber && (
                                          <td className="px-3 py-2 text-center">
                                            <input
                                              type="number"
                                              min="1"
                                              value={inlineFormData.paperNumber}
                                              onChange={(e) => setInlineFormData(prev => ({ ...prev, paperNumber: parseInt(e.target.value, 10) || 1 }))}
                                              className="w-14 px-1 py-1 text-xs font-bold text-center bg-white border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-500 shadow-2xs"
                                              title="Paper Number"
                                            />
                                          </td>
                                        )}

                                        {/* Subject Dropdown */}
                                        {visibleColumns.subjectName && (
                                          <td className="px-3 py-2">
                                            <div className="relative inline-subject-dropdown">
                                              <button
                                                type="button"
                                                onClick={() => setInlineSubjectOpen(prev => !prev)}
                                                className="w-36 flex items-center justify-between gap-1 px-2 py-1 text-xs font-semibold bg-white border border-gray-300 rounded-md hover:border-teal-400 text-left truncate shadow-2xs cursor-pointer"
                                                title="Select Subjects"
                                              >
                                                <span className="truncate">
                                                  {inlineFormData.subjectIds?.length > 0
                                                    ? subjects
                                                      .filter(s => inlineFormData.subjectIds.includes(s.subjectId))
                                                      .map(s => s.subjectName)
                                                      .join(', ') || `${inlineFormData.subjectIds.length} selected`
                                                    : <span className="text-gray-400">Select...</span>}
                                                </span>
                                                <ChevronDown size={12} className="text-gray-400 shrink-0" />
                                              </button>

                                              {inlineSubjectOpen && (
                                                <div className="absolute left-0 top-full mt-1 w-56 bg-white border border-gray-200 rounded-xl shadow-xl z-50 p-2 max-h-48 overflow-y-auto space-y-1">
                                                  <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 px-1 pb-1 border-b border-gray-100">
                                                    Select Subject(s) <span className="text-rose-500">*</span>
                                                  </div>
                                                  {subjects.map(s => {
                                                    const isChecked = inlineFormData.subjectIds?.includes(s.subjectId);
                                                    return (
                                                      <label key={s.subjectId} className="flex items-center gap-2 px-1.5 py-1 hover:bg-gray-50 rounded cursor-pointer text-xs">
                                                        <input
                                                          type="checkbox"
                                                          checked={isChecked}
                                                          onChange={() => {
                                                            setInlineFormData(prev => {
                                                              const current = prev.subjectIds || [];
                                                              const next = current.includes(s.subjectId)
                                                                ? current.filter(id => id !== s.subjectId)
                                                                : [...current, s.subjectId];
                                                              return { ...prev, subjectIds: next };
                                                            });
                                                          }}
                                                          className="rounded border-gray-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                                                        />
                                                        <span className="truncate font-medium text-gray-800">{s.subjectName}</span>
                                                      </label>
                                                    );
                                                  })}
                                                </div>
                                              )}
                                            </div>
                                          </td>
                                        )}

                                        {/* Total Questions */}
                                        {visibleColumns.totalQuestions && (
                                          <td className="px-3 py-2 text-center">
                                            <input
                                              type="number"
                                              min="1"
                                              value={inlineFormData.totalQuestions}
                                              onChange={(e) => setInlineFormData(prev => ({ ...prev, totalQuestions: parseInt(e.target.value, 10) || 0 }))}
                                              className={`w-16 px-1.5 py-1 text-xs font-bold text-center bg-white border rounded-md focus:outline-none focus:ring-2 shadow-2xs ${!inlineFormData.totalQuestions || inlineFormData.totalQuestions <= 0 ? 'border-rose-400 focus:ring-rose-400' : 'border-gray-300 focus:ring-teal-500'
                                                }`}
                                              placeholder="Qs *"
                                              title="Total Questions (Required > 0)"
                                            />
                                          </td>
                                        )}

                                        {/* Max Marks */}
                                        {visibleColumns.maxMarks && (
                                          <td className="px-3 py-2 text-center">
                                            <input
                                              type="number"
                                              step="0.01"
                                              min="1"
                                              value={inlineFormData.maxMarks}
                                              onChange={(e) => setInlineFormData(prev => ({ ...prev, maxMarks: parseFloat(e.target.value) || 0 }))}
                                              className={`w-16 px-1.5 py-1 text-xs font-bold text-center bg-white border rounded-md focus:outline-none focus:ring-2 shadow-2xs ${!inlineFormData.maxMarks || inlineFormData.maxMarks <= 0 ? 'border-rose-400 focus:ring-rose-400' : 'border-gray-300 focus:ring-teal-500'
                                                }`}
                                              placeholder="Marks *"
                                              title="Max Marks (Required > 0)"
                                            />
                                          </td>
                                        )}

                                        {/* Question Paper */}
                                        {visibleColumns.questionPaper && (
                                          <td className="px-4 py-2 text-center">
                                            <span className="text-[11px] text-gray-400 italic">
                                              {paper.questionPaperPdfUrl ? 'PDF Attached' : 'No PDF'}
                                            </span>
                                          </td>
                                        )}

                                        {/* Allotted Examiners */}
                                        {visibleColumns.assignedExaminers && (
                                          <td className="px-4 py-2 text-center">
                                            <span className="text-[11px] text-gray-400 font-semibold">
                                              {paper.assignedExaminers?.length ? `${paper.assignedExaminers.length} assigned` : 'None'}
                                            </span>
                                          </td>
                                        )}

                                        {/* Actions: Save & Cancel */}
                                        <td className="px-4 py-2 text-right">
                                          <div className="flex items-center justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => handleSaveInlineEdit(paper.paperId)}
                                              disabled={isSavingInline}
                                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg shadow-sm transition-all cursor-pointer"
                                              title="Save Changes"
                                            >
                                              {isSavingInline ? (
                                                <Loader size={12} className="animate-spin" />
                                              ) : (
                                                <Check size={13} />
                                              )}
                                              <span>Save</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={handleCancelInlineEdit}
                                              disabled={isSavingInline}
                                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold text-gray-600 hover:text-gray-900 bg-white hover:bg-gray-100 border border-gray-200 rounded-lg shadow-2xs transition-all cursor-pointer"
                                              title="Cancel Editing"
                                            >
                                              <X size={13} />
                                              <span>Cancel</span>
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  }

                                  const isTopRow = index === 0;

                                  return (
                                    <tr key={paper.paperId} className={`group hover:bg-gray-50/50 transition-colors ${isSelected ? 'bg-teal-50/30' : ''}`}>
                                      <td className="px-3 py-2.5 text-center">
                                        <input
                                          type="checkbox"
                                          checked={isSelected}
                                          disabled={isCheckboxDisabled}
                                          onChange={() => toggleSelectPaper(paper.paperId)}
                                          title={
                                            isCheckboxDisabled
                                              ? `Disabled: Must match Total Questions (${activeSelectionSpecs?.totalQuestions}) and Max Marks (${activeSelectionSpecs?.maxMarks})`
                                              : ""
                                          }
                                          className={`rounded border-gray-300 w-4 h-4 ${
                                            isCheckboxDisabled
                                              ? 'opacity-40 cursor-not-allowed bg-gray-100 text-gray-300'
                                              : 'text-teal-700 focus:ring-teal-500 cursor-pointer'
                                          }`}
                                        />
                                      </td>
                                      {visibleColumns.paperCode && (
                                        <td className={`px-4 py-2.5 sticky left-0 z-10 hover:z-30 border-r border-gray-200/80 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)] transition-colors ${isSelected ? 'bg-teal-50' : 'bg-white group-hover:bg-gray-50'}`}>
                                          {(() => {
                                            const hasSections = Boolean(paper.isSectionsConfigured ?? paper.isSectionConfigured ?? (paper.batchId && paper.batchId > 0));
                                            const hasQp = Boolean(paper.questionPaperPdfUrl);
                                            const hasExaminers = Boolean((paper.assignedExaminers && paper.assignedExaminers.length > 0) || (paper.expertsCount || 0) > 0);

                                            const missing = [];
                                            if (!hasSections) missing.push("Section");
                                            if (!hasQp) missing.push("QP PDF");
                                            if (!hasExaminers) missing.push("Examiner");

                                            const titleTooltip = missing.length > 0
                                              ? missing.map(m => `✕ ${m}`).join("   ")
                                              : "Configured";

                                            return (
                                              <div
                                                className="relative group/papercode inline-flex flex-col items-start gap-1 cursor-default"
                                                title={titleTooltip}
                                              >
                                                <span className="font-mono bg-gray-100 text-gray-800 font-extrabold px-2 py-0.5 rounded text-xs uppercase tracking-wider">
                                                  {paper.paperCode}
                                                </span>

                                                {hasSections ? (
                                                  <span
                                                    className="inline-flex items-center gap-1 text-[9.5px] font-bold text-teal-800 bg-teal-50 border border-teal-200/70 px-1.5 py-0.2 rounded"
                                                  >
                                                    <span className="w-1.5 h-1.5 rounded-full bg-teal-600 shrink-0"></span>
                                                    Configured
                                                  </span>
                                                ) : (
                                                  <span
                                                    className="inline-flex items-center gap-1 text-[9.5px] font-bold text-gray-400 bg-gray-50 border border-gray-200 px-1.5 py-0.2 rounded"
                                                  >
                                                    <span className="w-1.5 h-1.5 rounded-full bg-gray-300 shrink-0"></span>
                                                    Not Configured
                                                  </span>
                                                )}

                                                {/* Tooltip on Hover showing only what is NOT configured with cross icon */}
                                                {missing.length > 0 && (
                                                  <div
                                                    className={`absolute ${isTopRow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'} left-0 whitespace-nowrap bg-white/95 backdrop-blur-xs text-gray-800 text-[11px] font-bold p-1 rounded-lg shadow-lg shadow-rose-950/5 opacity-0 invisible group-hover/papercode:opacity-100 group-hover/papercode:visible transition-all duration-150 z-50 pointer-events-none flex items-center gap-1.5 border border-rose-200/80`}
                                                  >
                                                    {missing.map((item, idx) => (
                                                      <span key={idx} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200/70 shadow-2xs">
                                                        <X size={11} className="text-rose-500 stroke-[3]" />
                                                        <span>{item}</span>
                                                      </span>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })()}
                                        </td>
                                      )}
                                      {visibleColumns.paperName && (
                                        <td className="px-4 py-2.5">
                                          <span className="text-gray-900 font-bold text-xs block max-w-[200px] truncate" title={paper.paperName}>
                                            {paper.paperName}
                                          </span>
                                        </td>
                                      )}
                                      {visibleColumns.catchNo && (
                                        <td className="px-4 py-2.5 text-center">
                                          {paper.catchNo ? (
                                            <span className="inline-block font-mono font-bold text-[11px] bg-blue-50 text-blue-700 border border-blue-200/60 px-2 py-0.5 rounded">
                                              {paper.catchNo}
                                            </span>
                                          ) : (
                                            <span className="text-gray-400 italic text-[11px]">None</span>
                                          )}
                                        </td>
                                      )}
                                      {visibleColumns.paperNumber && (
                                        <td className="px-4 py-2.5 text-center font-bold text-gray-700 text-xs">
                                          {paper.paperNumber ?? 1}
                                        </td>
                                      )}
                                      {visibleColumns.subjectName && (
                                        <td className="px-4 py-2.5">
                                          <span
                                            className="text-gray-700 text-xs font-semibold block truncate max-w-[150px]"
                                            title={paper.subjectNames && paper.subjectNames.length > 0 ? paper.subjectNames.join(', ') : (paper.subjectName || '')}
                                          >
                                            {paper.subjectNames && paper.subjectNames.length > 0
                                              ? paper.subjectNames.join(', ')
                                              : (paper.subjectName || '-')}
                                          </span>
                                        </td>
                                      )}
                                      {visibleColumns.totalQuestions && (
                                        <td className="px-4 py-2.5 text-center font-bold text-gray-700 text-xs">
                                          {paper.totalQuestions ?? 0}
                                        </td>
                                      )}
                                      {visibleColumns.maxMarks && (
                                        <td className="px-4 py-2.5 text-center font-extrabold text-teal-800 text-xs">
                                          {paper.maxMarks}
                                        </td>
                                      )}
                                      {visibleColumns.questionPaper && (
                                        <td className="px-4 py-2.5 text-center">
                                          {paper.questionPaperPdfUrl ? (
                                            <a
                                              href={`${import.meta.env.VITE_API_URL.replace('/api', '')}/${paper.questionPaperPdfUrl.replace(/^\//, '')}`}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300/80 hover:border-emerald-400 transition-all shadow-2xs group cursor-pointer"
                                              title="View Question Paper PDF"
                                            >
                                              <Eye size={12} className="text-emerald-600 group-hover:scale-110 transition-transform" />
                                              <span>View PDF</span>
                                            </a>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => triggerTableUpload(paper)}
                                              disabled={uploadingPaperId === paper.paperId}
                                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider text-amber-800 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 border border-dashed border-amber-300 hover:border-amber-400 transition-all shadow-2xs group cursor-pointer disabled:opacity-50"
                                              title="Upload Question Paper PDF"
                                            >
                                              {uploadingPaperId === paper.paperId ? (
                                                <span className="flex items-center gap-1 text-amber-700 animate-pulse">
                                                  <span className="w-3 h-3 border-2 border-amber-600 border-t-transparent rounded-full animate-spin inline-block"></span>
                                                  <span>Uploading...</span>
                                                </span>
                                              ) : (
                                                <>
                                                  <Upload size={12} className="text-amber-600 group-hover:-translate-y-0.5 transition-transform" />
                                                  <span>Upload PDF</span>
                                                </>
                                              )}
                                            </button>
                                          )}
                                        </td>
                                      )}
                                      {visibleColumns.assignedExaminers && (
                                        <td className="px-4 py-2.5 text-center relative hover:z-30 focus-within:z-30">
                                          {(() => {
                                            const distinctExaminers = Array.from(
                                              new Map((paper.assignedExaminers || []).map(ex => [ex.id, ex])).values()
                                            );

                                            if (distinctExaminers.length === 0) {
                                              return <span className="text-gray-400 italic text-[11px]">Not Allotted</span>;
                                            }

                                            // Show up to 2 examiners if <= 2; if 3 or more (e.g. 4 or 5), show 1 and "+X more" badge
                                            const shouldCollapse = distinctExaminers.length > 2;
                                            const visibleExaminers = shouldCollapse ? distinctExaminers.slice(0, 1) : distinctExaminers;
                                            const remainingCount = distinctExaminers.length - visibleExaminers.length;
                                            const isExaminerTopRow = index < 2;

                                            return (
                                              <div className="relative group/examiners inline-block">
                                                <div className="flex items-center justify-center gap-1 max-w-[220px] mx-auto flex-wrap">
                                                  {visibleExaminers.map(ex => (
                                                    <span
                                                      key={ex.id}
                                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200/80 shadow-2xs shrink-0 cursor-default"
                                                    >
                                                      <User size={10} className="text-blue-600 shrink-0" />
                                                      <span className="truncate max-w-[100px]">{ex.name}</span>
                                                    </span>
                                                  ))}

                                                  {remainingCount > 0 && (
                                                    <span
                                                      className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-black bg-blue-100/90 hover:bg-blue-200 text-blue-800 border border-blue-300 shadow-2xs transition-colors cursor-pointer shrink-0"
                                                    >
                                                      +{remainingCount} more
                                                    </span>
                                                  )}
                                                </div>

                                                {/* Tooltip on hover showing all assigned examiners with details */}
                                                <div
                                                  className={`absolute ${isExaminerTopRow ? 'top-full mt-2' : 'bottom-full mb-2'} left-1/2 -translate-x-1/2 w-max min-w-[220px] max-w-xs bg-white/95 backdrop-blur-md text-gray-800 rounded-xl shadow-xl shadow-blue-900/10 border border-gray-200/90 p-3 opacity-0 invisible group-hover/examiners:opacity-100 group-hover/examiners:visible transition-all duration-150 z-50 pointer-events-none text-left`}
                                                >
                                                  <div className="flex items-center justify-between gap-3 pb-1.5 mb-2 border-b border-gray-100">
                                                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 flex items-center gap-1.5">
                                                      <Users size={12} className="text-blue-600" />
                                                      Allotted Examiners ({distinctExaminers.length})
                                                    </span>
                                                  </div>
                                                  <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                                                    {distinctExaminers.map((ex, idx) => (
                                                      <div key={ex.id || idx} className="flex items-center gap-2.5 p-1 rounded-lg hover:bg-gray-50/80 transition-colors">
                                                        <div className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 border border-blue-200/90 flex items-center justify-center text-[10.5px] font-extrabold shrink-0 shadow-2xs">
                                                          {(ex.name || 'E').trim().charAt(0).toUpperCase()}
                                                        </div>
                                                        <div className="min-w-0">
                                                          <p className="font-bold text-gray-800 truncate text-[11px] leading-tight">
                                                            {ex.name}
                                                          </p>
                                                          {ex.email && (
                                                            <p className="text-[10px] text-gray-500 truncate leading-tight mt-0.5 font-medium">
                                                              {ex.email}
                                                            </p>
                                                          )}
                                                        </div>
                                                      </div>
                                                    ))}
                                                  </div>
                                                  {/* Tooltip arrow */}
                                                  <div
                                                    className={`absolute ${isExaminerTopRow ? 'bottom-full border-b-white' : 'top-full border-t-white'} left-1/2 -translate-x-1/2 border-4 border-transparent drop-shadow-[0_-1px_1px_rgba(0,0,0,0.06)]`}
                                                  ></div>
                                                </div>
                                              </div>
                                            );
                                          })()}
                                        </td>
                                      )}
                                      <td className="py-2.5 text-right whitespace-nowrap md:px-6 px-4">
                                        <div className="flex items-center justify-end gap-2">
                                          {/* Edit Action */}
                                          {hasPermission("UPDATE_PAPER") && (
                                            <button
                                              type="button"
                                              onClick={() => handleEdit(paper)}
                                              className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-600 rounded-xl border border-gray-200 transition cursor-pointer"
                                              title="Edit Paper Configuration"
                                            >
                                              <Edit2 size={13} />
                                            </button>
                                          )}

                                          {/* Preview Action */}
                                          <button
                                            type="button"
                                            onClick={() => handlePreviewPaper(paper)}
                                            className="p-2 bg-teal-50 hover:bg-teal-100 text-teal-700 rounded-xl border border-teal-100 transition cursor-pointer"
                                            title="Preview Paper Details"
                                          >
                                            <Eye size={13} />
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          {/* Standard Centralized Table Pagination (outside overflow-x-auto, fixed/sticky) */}
                          <div className="sticky bottom-0 z-10 rounded-b-xl overflow-hidden shadow-[0_-2px_10px_rgba(0,0,0,0.03)]">
                            <TablePagination
                              page={page}
                              totalPages={totalPages}
                              totalCount={totalCount}
                              pageSize={pageSize}
                              setPage={setPage}
                              setPageSize={setPageSize}
                            />
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {/* ── IMPORT FROM PROJECT TAB CONTENT ──────────────────── */}
                  {activeInnerTab === 'import-papers' && (
                    <>
                      {/* Configurable Import Options Bar */}
                      {selectedSourceProject && (
                        <div className="px-5 py-3 bg-teal-50/50 border-b border-teal-100 flex flex-wrap items-center justify-between gap-3 animate-fade-in">
                          <div className="flex items-center gap-2 shrink-0">
                            <div className="p-1 rounded-md bg-teal-100 text-teal-800">
                              <SlidersHorizontal size={13} />
                            </div>
                            <span className="text-[10px] font-black uppercase tracking-wider text-teal-900">Import Configuration</span>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                            {/* Checkbox 1: Import with Catch No */}
                            <label className="flex items-center gap-2 cursor-pointer select-none group">
                              <input
                                type="checkbox"
                                checked={importConfig.importCatchNo}
                                onChange={(e) => setImportConfig(prev => ({ ...prev, importCatchNo: e.target.checked }))}
                                className="w-4 h-4 rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer"
                              />
                              <div className="leading-tight">
                                <span className="text-xs font-extrabold text-gray-800 group-hover:text-teal-900 transition-colors">
                                  Import with Catch No
                                </span>
                                <p className="text-[9.5px] text-gray-400">Include source booklet catch number</p>
                              </div>
                            </label>

                            {/* Checkbox 2: Import with Sections */}
                            <label className="flex items-center gap-2 cursor-pointer select-none group">
                              <input
                                type="checkbox"
                                checked={importConfig.importSections}
                                onChange={(e) => setImportConfig(prev => ({ ...prev, importSections: e.target.checked }))}
                                className="w-4 h-4 rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer"
                              />
                              <div className="leading-tight">
                                <span className="text-xs font-extrabold text-gray-800 group-hover:text-teal-900 transition-colors">
                                  Import with Sections
                                </span>
                                <p className="text-[9.5px] text-gray-400">Copy configured sections & questions</p>
                              </div>
                            </label>

                            {/* Checkbox 3: Import with Examiner */}
                            <label className="flex items-center gap-2 cursor-pointer select-none group">
                              <input
                                type="checkbox"
                                checked={importConfig.importExaminers}
                                onChange={(e) => setImportConfig(prev => ({ ...prev, importExaminers: e.target.checked }))}
                                className="w-4 h-4 rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer"
                              />
                              <div className="leading-tight">
                                <span className="text-xs font-extrabold text-gray-800 group-hover:text-teal-900 transition-colors">
                                  Import with Examiner
                                </span>
                                <p className="text-[9.5px] text-gray-400">Replicate assigned examiners</p>
                              </div>
                            </label>
                          </div>
                        </div>
                      )}

                      {!selectedSourceProject ? (
                        <div className="p-16 text-center">
                          <FileText size={32} className="mx-auto text-gray-200 mb-2" />
                          <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Select a source project to view papers</p>
                          <p className="text-xs font-medium text-gray-500 mt-2">Choose a project from the dropdown above to see available papers for import</p>
                        </div>
                      ) : loadingImportPapers ? (
                        <div className="p-16 text-center">
                          <div className="animate-spin w-8 h-8 border-4 border-teal-600 border-t-transparent rounded-full mx-auto mb-4"></div>
                          <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Loading Papers...</p>
                        </div>
                      ) : importPapers.length === 0 ? (
                        <div className="p-16 text-center">
                          <FileText size={32} className="mx-auto text-gray-200 mb-2" />
                          <p className="text-xs font-bold uppercase tracking-wider text-gray-400">No Papers Found in Selected Project</p>
                        </div>
                      ) : (
                        <>
                          <TablePagination
                            page={importPage}
                            totalPages={getFilteredImportPapers().totalPages}
                            totalCount={getFilteredImportPapers().totalCount}
                            pageSize={importPageSize}
                            setPage={setImportPage}
                            setPageSize={setImportPageSize}
                            position="top"
                          />
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                              <thead className="bg-gray-50 text-[10px] uppercase font-bold text-gray-400 tracking-wider">
                                <tr>
                                  <th className="px-5 py-3.5 w-12 text-center border-b border-gray-100">
                                    <input
                                      type="checkbox"
                                      checked={getFilteredImportPapers().papers.length > 0 && selectedImportPaperIds.length === getFilteredImportPapers().papers.length}
                                      onChange={handleImportSelectAll}
                                      className="rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer w-4 h-4"
                                    />
                                  </th>
                                  <th className="px-5 py-3.5 border-b border-gray-100">Paper Details</th>
                                  <th className="px-5 py-3.5 border-b border-gray-100">Paper Code</th>
                                  <th className="px-5 py-3.5 border-b border-gray-100">Subjects</th>
                                  <th className="px-5 py-3.5 text-center border-b border-gray-100">Max Marks</th>
                                  {importConfig.importCatchNo && (
                                    <th className="px-5 py-3.5 text-center border-b border-gray-100">Catch No</th>
                                  )}
                                  {importConfig.importSections && (
                                    <th className="px-5 py-3.5 text-center border-b border-gray-100">Sections</th>
                                  )}
                                  {importConfig.importExaminers && (
                                    <th className="px-5 py-3.5 text-center border-b border-gray-100">Examiners</th>
                                  )}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-100 text-xs font-bold text-gray-700">
                                {getFilteredImportPapers().papers.map(paper => {
                                  const isSelected = selectedImportPaperIds.includes(paper.paperId);
                                  const secCount = paper.sectionsCount ?? paper.sections?.length ?? 0;
                                  const examCount = paper.examinersCount ?? (paper.examinerNames?.length || 0);

                                  return (
                                    <tr key={paper.paperId} className={`hover:bg-gray-50/50 transition-colors ${isSelected ? 'bg-teal-50/30' : ''}`}>
                                      <td className="px-5 py-2.5 text-center">
                                        <input
                                          type="checkbox"
                                          checked={isSelected}
                                          onChange={() => handleToggleImportPaper(paper.paperId)}
                                          className="rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer w-4 h-4"
                                        />
                                      </td>
                                      <td className="px-5 py-2.5">
                                        <div className="font-bold text-gray-900">
                                          {paper.paperName}
                                        </div>
                                      </td>
                                      <td className="px-5 py-2.5">
                                        <span className="font-mono bg-gray-100 text-gray-600 font-bold px-2 py-1 rounded-md text-[11px] uppercase tracking-wider">
                                          {paper.paperCode}
                                        </span>
                                      </td>
                                      <td className="px-5 py-2.5">
                                        <span className="text-gray-600 font-bold text-xs">
                                          {paper.subjectNames?.join(', ') || '—'}
                                        </span>
                                      </td>
                                      <td className="px-5 py-2.5 text-center font-bold text-gray-700">
                                        {paper.maxMarks}
                                      </td>
                                      {importConfig.importCatchNo && (
                                        <td className="px-5 py-2.5 text-center">
                                          {paper.catchNo ? (
                                            <span className="font-mono bg-blue-50 text-blue-700 border border-blue-200/60 font-extrabold px-2 py-0.5 rounded text-[11px]">
                                              {paper.catchNo}
                                            </span>
                                          ) : (
                                            <span className="text-gray-400 font-medium text-xs">—</span>
                                          )}
                                        </td>
                                      )}
                                      {importConfig.importSections && (
                                        <td className="px-5 py-2.5 text-center">
                                          <span className={`inline-flex items-center gap-1 font-bold text-xs px-2 py-0.5 rounded border ${secCount > 0
                                            ? 'bg-amber-50 text-amber-800 border-amber-200/60'
                                            : 'bg-gray-50 text-gray-400 border-gray-200'
                                            }`}>
                                            {secCount} {secCount === 1 ? 'Sec' : 'Secs'}
                                          </span>
                                        </td>
                                      )}
                                      {importConfig.importExaminers && (
                                        <td className="px-5 py-2.5 text-center">
                                          {examCount > 0 ? (
                                            <span
                                              title={paper.examinerNames?.join(', ') || `${examCount} Examiner(s)`}
                                              className="inline-flex items-center gap-1 font-bold text-xs bg-emerald-50 text-emerald-800 border border-emerald-200/60 px-2 py-0.5 rounded cursor-help"
                                            >
                                              <Users size={11} />
                                              {examCount} {examCount === 1 ? 'Examiner' : 'Examiners'}
                                            </span>
                                          ) : (
                                            <span className="text-gray-400 font-medium text-xs">None</span>
                                          )}
                                        </td>
                                      )}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          <div className="sticky bottom-0 z-10 rounded-b-xl overflow-hidden shadow-[0_-2px_10px_rgba(0,0,0,0.03)]">
                            <TablePagination
                              page={importPage}
                              totalPages={getFilteredImportPapers().totalPages}
                              totalCount={getFilteredImportPapers().totalCount}
                              pageSize={importPageSize}
                              setPage={setImportPage}
                              setPageSize={setImportPageSize}
                            />
                          </div>
                        </>
                      )}
                    </>
                  )}

                  {/* ── BULK QP IMPORT TAB CONTENT ──────────────────────────── */}
                  {activeInnerTab === 'bulk-import' && (
                    <div className="p-6 space-y-6">
                      {/* Sleek Guideline & Match Instructions Banner */}
                      <div className="p-4 sm:p-5 bg-teal-50/60 border border-teal-100 rounded-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div className="flex items-start gap-3.5">
                          <div className="w-9 h-9 rounded-xl bg-teal-100 text-teal-700 flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                            <Info size={18} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="text-xs font-bold text-gray-900">How Catch-wise Bulk Upload Works</h4>
                              <span className="text-[10px] font-bold uppercase tracking-wider bg-teal-100/80 text-teal-800 px-2.5 py-0.5 rounded-full border border-teal-200/50">
                                Automatic Matching
                              </span>
                            </div>
                            <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                              Name your PDF files using the corresponding paper's <strong className="text-gray-800">Catch Number</strong> or <strong className="text-gray-800">Paper Code</strong> (for example: <code className="bg-white border border-teal-200 text-teal-800 px-1.5 py-0.5 rounded text-[11px] font-mono">1001.pdf</code>, <code className="bg-white border border-teal-200 text-teal-800 px-1.5 py-0.5 rounded text-[11px] font-mono">CATCH_1001.pdf</code>, or <code className="bg-white border border-teal-200 text-teal-800 px-1.5 py-0.5 rounded text-[11px] font-mono">MATH101.pdf</code>). Select all files together or drop them below to automatically allocate them to papers.
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Main Upload Dropzone Area */}
                      <div
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                        className="border-2 border-dashed border-teal-200 hover:border-teal-500 bg-teal-50/20 hover:bg-teal-50/50 rounded-xl text-center transition-all cursor-pointer group p-8 md:p-12"
                      >
                        <input
                          type="file"
                          multiple
                          accept=".pdf"
                          id="bulkQpInput"
                          onChange={handleFileSelect}
                          className="hidden"
                        />
                        <label htmlFor="bulkQpInput" className="cursor-pointer space-y-3 block">
                          <div className="w-14 h-14 bg-teal-100 text-teal-700 rounded-2xl flex items-center justify-center mx-auto group-hover:scale-105 group-hover:bg-teal-700 group-hover:text-white transition-all shadow-xs">
                            <Upload size={26} />
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-extrabold text-gray-800">
                              Click to select Question Paper PDFs or drag & drop files here
                            </p>
                            <p className="text-xs text-gray-500 font-medium">
                              Supports multiple PDF files named by Catch No (e.g. <span className="font-mono text-gray-700 font-bold">1001.pdf</span>, <span className="font-mono text-gray-700 font-bold">1002.pdf</span>)
                            </p>
                          </div>
                          <div className="pt-2">
                            <span className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-teal-700 bg-white border border-teal-200 hover:bg-teal-50 rounded-lg shadow-xs transition-colors">
                              <Folder size={13} />
                              Browse Files
                            </span>
                          </div>
                        </label>
                      </div>

                      {/* Selected Files Count & Action Bar */}
                      {selectedFiles.length > 0 && (
                        <div className="bg-gradient-to-r from-teal-50 to-teal-100/50 border border-teal-200 rounded-xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 animate-in fade-in duration-200">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-teal-600 text-white rounded-lg flex items-center justify-center font-bold shadow-sm">
                              <FileCheck size={20} />
                            </div>
                            <div>
                              <p className="text-sm font-extrabold text-gray-900">
                                {selectedFiles.length} PDF {selectedFiles.length === 1 ? 'file' : 'files'} selected
                              </p>
                              <p className="text-xs text-gray-600 font-medium">
                                Total size: <span className="font-bold text-gray-800">{formatBytes(totalQueueSize)}</span>
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              onClick={clearAllFiles}
                              disabled={isUploading}
                              className="px-4 py-2 text-xs font-bold text-rose-600 hover:text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              Clear All
                            </button>
                            <button
                              onClick={handleBulkUploadClick}
                              disabled={isUploading}
                              className="px-5 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-extrabold text-xs uppercase tracking-wider rounded-lg transition-all shadow-sm flex items-center gap-2 cursor-pointer"
                            >
                              {isUploading ? (
                                <>
                                  <Loader size={14} className="animate-spin" />
                                  <span>Uploading...</span>
                                </>
                              ) : (
                                <>
                                  <Upload size={14} />
                                  <span>Upload & Process ({selectedFiles.length})</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── BULK ASSIGN EXAMINER TAB CONTENT ──────────────────────────── */}
                  {activeInnerTab === 'bulk-assign' && (
                    <div className="overflow-visible">
                      {/* ── ACTION TOOLBAR STRIP: Search, Filter, Quick Assign & Save ── */}
                      <div className="px-5 py-3 bg-gray-50/70 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                        {/* Left: Search & Filter Pills */}
                        <div className="flex flex-wrap items-center gap-2.5">
                          {/* Search */}
                          <div className="relative">
                            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                            <input
                              type="text"
                              placeholder="Search papers by code, name, subject, or catch no..."
                              value={bulkPaperSearch}
                              onChange={(e) => setBulkPaperSearch(e.target.value)}
                              className="pl-8 pr-7 py-2 text-xs font-semibold bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 w-64 sm:w-72 md:w-80 transition-all shadow-2xs"
                            />
                            {bulkPaperSearch && (
                              <button
                                onClick={() => setBulkPaperSearch('')}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                                title="Clear search"
                              >
                                <X size={11} />
                              </button>
                            )}
                          </div>


                        </div>

                        {/* Right: Quick Assign All, Download & Upload Excel */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-gray-600 hidden md:inline">Quick Assign All:</span>
                            <select
                              value={quickAssignExaminerId}
                              onChange={(e) => setQuickAssignExaminerId(e.target.value)}
                              className="text-xs font-semibold bg-white border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-teal-500 text-gray-700 min-w-[150px] shadow-2xs"
                            >
                              <option value="">Choose Examiner...</option>
                              {bulkExaminers.map(ex => (
                                <option key={ex.id} value={ex.id}>{ex.name}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleApplyToAllFiltered(quickAssignExaminerId)}
                              disabled={!quickAssignExaminerId}
                              className="px-3 py-1.5 text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap shadow-2xs"
                            >
                              Apply to All
                            </button>
                          </div>

                          <div className="h-5 w-px bg-gray-200 mx-1 hidden sm:block" />

                          {/* Download Excel Template */}
                          <button
                            type="button"
                            onClick={handleDownloadExcelTemplate}
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 rounded-lg transition-all shadow-2xs cursor-pointer whitespace-nowrap"
                            title="Download Excel template with all paper details and an empty Examiner column to fill manually"
                          >
                            <Download size={13} className="text-teal-700" />
                            <span>Download Excel</span>
                          </button>

                          {/* Upload Excel */}
                          <label
                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg transition-all shadow-2xs cursor-pointer whitespace-nowrap"
                            title="Upload filled Excel sheet with examiner allocations"
                          >
                            <Upload size={13} className="text-teal-700" />
                            <span>Upload Excel</span>
                            <input
                              type="file"
                              ref={excelFileInputRef}
                              accept=".xlsx, .xls, .csv"
                              onChange={handleExcelUpload}
                              className="hidden"
                            />
                          </label>
                        </div>
                      </div>

                      {/* ── EXCEL ALLOCATION PREVIEW VIEW ── */}
                      {excelPreviewData ? (
                        <div className="overflow-visible min-h-[300px]">
                          {/* Preview Banner Strip */}
                          <div className="px-5 py-3.5 bg-teal-50/50 border-b border-teal-100 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <div className="w-8 h-8 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center shrink-0 shadow-2xs font-bold">
                                <FileCheck size={16} />
                              </div>
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-extrabold text-gray-900 text-sm">Excel Allocation Preview</span>
                                  <span className="font-mono bg-white border border-teal-200 text-teal-900 px-2 py-0.5 rounded text-[11px] font-bold shadow-2xs">
                                    {excelFileName}
                                  </span>
                                </div>
                                <p className="text-gray-500 text-[11px] font-medium mt-0.5">
                                  Review parsed allocations below. If examiners share the same name, select the intended one from the dropdown before uploading.
                                </p>
                              </div>
                            </div>

                            {/* Summary Badges & Actions as Interactive Filter Tabs */}
                            {(() => {
                              const totalRows = excelPreviewData.length;
                              const matchedRows = excelPreviewData.filter(r => r.matchStatus === 'matched').length;
                              const multipleRows = excelPreviewData.filter(r => r.matchStatus === 'multiple').length;
                              const notFoundRows = excelPreviewData.filter(r => r.matchStatus === 'not_found').length;

                              return (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {/* All Rows Filter */}
                                  <button
                                    type="button"
                                    onClick={() => setExcelPreviewFilter('all')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${excelPreviewFilter === 'all'
                                      ? 'bg-gray-900 text-white ring-2 ring-gray-900/20'
                                      : 'bg-white hover:bg-gray-100 text-gray-700 border border-gray-200'
                                      }`}
                                    title="Show all parsed rows"
                                  >
                                    <span>All Rows</span>
                                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${excelPreviewFilter === 'all' ? 'bg-gray-700 text-white' : 'bg-gray-100 text-gray-700'
                                      }`}>
                                      {totalRows}
                                    </span>
                                  </button>

                                  {/* Matched Filter */}
                                  <button
                                    type="button"
                                    onClick={() => setExcelPreviewFilter(excelPreviewFilter === 'matched' ? 'all' : 'matched')}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${excelPreviewFilter === 'matched'
                                      ? 'bg-emerald-700 text-white ring-2 ring-emerald-600/30'
                                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                                      }`}
                                    title="Filter rows with exact single examiner match"
                                  >
                                    <Check size={12} className={excelPreviewFilter === 'matched' ? 'text-white' : 'text-emerald-700'} />
                                    <span>Matched</span>
                                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${excelPreviewFilter === 'matched' ? 'bg-emerald-800 text-white' : 'bg-emerald-100 text-emerald-800'
                                      }`}>
                                      {matchedRows}
                                    </span>
                                  </button>

                                  {/* Multiple Matches Filter */}
                                  {multipleRows > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setExcelPreviewFilter(excelPreviewFilter === 'multiple' ? 'all' : 'multiple')}
                                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${excelPreviewFilter === 'multiple'
                                        ? 'bg-amber-600 text-white ring-2 ring-amber-500/30'
                                        : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300'
                                        }`}
                                      title="Filter rows requiring selection due to duplicate examiner names"
                                    >
                                      <AlertTriangle size={12} className={excelPreviewFilter === 'multiple' ? 'text-white' : 'text-amber-600'} />
                                      <span>Multiple Matches</span>
                                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${excelPreviewFilter === 'multiple' ? 'bg-amber-700 text-white' : 'bg-amber-100 text-amber-900'
                                        }`}>
                                        {multipleRows}
                                      </span>
                                    </button>
                                  )}

                                  {/* Not Found Filter */}
                                  {notFoundRows > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setExcelPreviewFilter(excelPreviewFilter === 'not_found' ? 'all' : 'not_found')}
                                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${excelPreviewFilter === 'not_found'
                                        ? 'bg-rose-700 text-white ring-2 ring-rose-600/30'
                                        : 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200'
                                        }`}
                                      title="Filter rows where examiner name was not found in database"
                                    >
                                      <X size={12} className={excelPreviewFilter === 'not_found' ? 'text-white' : 'text-rose-600'} />
                                      <span>Not Found</span>
                                      <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${excelPreviewFilter === 'not_found' ? 'bg-rose-800 text-white' : 'bg-rose-100 text-rose-800'
                                        }`}>
                                        {notFoundRows}
                                      </span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={handleCancelExcelPreview}
                                    className="ml-1 px-3 py-1.5 text-xs font-bold text-gray-600 hover:text-gray-900 bg-white hover:bg-gray-100 border border-gray-200 rounded-lg transition-colors cursor-pointer"
                                  >
                                    Discard
                                  </button>
                                </div>
                              );
                            })()}
                          </div>

                          {/* Preview Table */}
                          <table className="w-full text-left">
                            <thead className="bg-gray-50 text-[10px] uppercase font-bold text-gray-400 tracking-wider">
                              <tr>
                                <th className="px-5 py-3.5 border-b border-gray-100 w-1/3">Paper Code & Name</th>
                                <th className="px-5 py-3.5 border-b border-gray-100">
                                  <div className="flex items-center">
                                    <span>Subject &amp; Catch No</span>
                                    <ColumnFilter
                                      columnKey="previewSubject"
                                      currentFilter={previewSubjectFilter}
                                      setFilter={(_, val) => setPreviewSubjectFilter(val)}
                                      placeholder="Filter by subject..."
                                      options={bulkSubjectOptions}
                                    />
                                  </div>
                                </th>
                                <th className="px-5 py-3.5 border-b border-gray-100">Excel Examiner Name</th>
                                <th className="px-5 py-3.5 border-b border-gray-100 min-w-[280px]">Assigned Examiner</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs font-semibold text-gray-700">
                              {(() => {
                                const filteredRows = excelPreviewData.filter(row => {
                                  if (excelPreviewFilter === 'matched') { if (row.matchStatus !== 'matched') return false; }
                                  else if (excelPreviewFilter === 'multiple') { if (row.matchStatus !== 'multiple') return false; }
                                  else if (excelPreviewFilter === 'not_found') { if (row.matchStatus !== 'not_found') return false; }
                                  if (previewSubjectFilter) {
                                    // previewSubjectFilter stores subjectId; compare via bulkSubjectOptions
                                    const opt = bulkSubjectOptions.find(o => o.value === previewSubjectFilter);
                                    const subName = opt ? opt.label : '';
                                    const rowSub = row.subjectName || row.subject || '';
                                    if (!rowSub || rowSub !== subName) return false;
                                  }
                                  return true;
                                });

                                if (filteredRows.length === 0) {
                                  return (
                                    <tr>
                                      <td colSpan={4} className="py-12 text-center text-xs font-semibold text-gray-500 bg-gray-50/50">
                                        <Filter size={24} className="mx-auto text-gray-300 mb-2" />
                                        <div>No papers match the selected filter ({excelPreviewFilter}).</div>
                                        <button
                                          type="button"
                                          onClick={() => setExcelPreviewFilter('all')}
                                          className="mt-2 text-teal-700 font-bold hover:underline cursor-pointer"
                                        >
                                          Show All ({excelPreviewData.length}) Papers
                                        </button>
                                      </td>
                                    </tr>
                                  );
                                }

                                return filteredRows.map((row) => {
                                  const isDropdownOpen = openPreviewDropdownKey === row.key;
                                  const selectedEx = bulkExaminers.find(e => e.id === row.selectedExaminerId);

                                  // Filter examiners by paper's subject AND university for dropdown
                                  let dropdownOptions;
                                  if (row.matchStatus === 'multiple') {
                                    // For multiple matches, use candidates but filter by subject and university
                                    dropdownOptions = row.candidates.filter(ex => {
                                      // Check university match
                                      if (activeUniversityId && ex.universityId !== parseInt(activeUniversityId)) {
                                        return false;
                                      }
                                      // Check subject match (primary, secondary, or tertiary)
                                      const exSubjectIds = [ex.subjectId1, ex.subjectId2, ex.subjectId3].filter(Boolean);
                                      return row.paper.subjectId && exSubjectIds.includes(row.paper.subjectId);
                                    });
                                  } else {
                                    // For not found or other cases, filter all examiners by subject and university
                                    dropdownOptions = bulkExaminers.filter(ex => {
                                      // Check university match
                                      if (activeUniversityId && ex.universityId !== parseInt(activeUniversityId)) {
                                        return false;
                                      }
                                      // Check subject match (primary, secondary, or tertiary)
                                      const exSubjectIds = [ex.subjectId1, ex.subjectId2, ex.subjectId3].filter(Boolean);
                                      return row.paper.subjectId && exSubjectIds.includes(row.paper.subjectId);
                                    });
                                  }

                                  const filteredOptions = dropdownOptions.filter(ex => {
                                    if (!previewDropdownSearch) return true;
                                    const q = previewDropdownSearch.toLowerCase();
                                    return (
                                      ex.name?.toLowerCase().includes(q) ||
                                      ex.email?.toLowerCase().includes(q) ||
                                      ex.empId?.toLowerCase().includes(q)
                                    );
                                  });

                                  return (
                                    <tr
                                      key={row.key}
                                      className={`hover:bg-gray-50/60 transition-colors ${row.matchStatus === 'multiple' && !row.selectedExaminerId ? 'bg-amber-50/30' : ''
                                        }`}
                                    >
                                      {/* Paper Code & Name + Match Status Flag */}
                                      <td className="px-5 py-3.5">
                                        <div className="flex items-center gap-3">
                                          <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center font-black text-xs shrink-0">
                                            {row.paper.paperCode ? row.paper.paperCode.substring(0, 2) : "P"}
                                          </div>
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                              <span className="text-gray-900 font-extrabold text-xs">
                                                {row.paper.paperCode}
                                              </span>
                                              {row.matchStatus === 'matched' && (
                                                <span
                                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full shadow-2xs"
                                                  title="1 Examiner Matched Successfully"
                                                >
                                                  <Flag size={9} className="fill-emerald-500 text-emerald-600 shrink-0" />
                                                  <span>Matched</span>
                                                </span>
                                              )}
                                              {row.matchStatus === 'multiple' && (
                                                <span
                                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full shadow-2xs"
                                                  title={`${row.candidates.length} examiners with this name found. ${row.selectedExaminerId ? 'Selection made.' : 'Action required: choose examiner.'}`}
                                                >
                                                  <Flag size={9} className="fill-amber-500 text-amber-600 shrink-0" />

                                                </span>
                                              )}
                                              {row.matchStatus === 'not_found' && (
                                                <span
                                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200/80 px-2 py-0.5 rounded-full shadow-2xs"
                                                  title="Examiner name in Excel not found"
                                                >
                                                  <Flag size={9} className="fill-rose-500 text-rose-600 shrink-0" />
                                                  <span>Not Found</span>
                                                </span>
                                              )}
                                              {row.matchStatus === 'empty' && (
                                                <span
                                                  className="inline-flex items-center gap-1 text-[10px] font-bold text-gray-500 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-full shadow-2xs"
                                                  title="No examiner specified in Excel"
                                                >
                                                  <Flag size={9} className="text-gray-400 shrink-0" />
                                                  <span>Not Specified</span>
                                                </span>
                                              )}
                                            </div>
                                            <span className="text-gray-600 font-medium text-xs block truncate" title={row.paper.paperName}>
                                              {row.paper.paperName}
                                            </span>
                                          </div>
                                        </div>
                                      </td>

                                      {/* Subject & Catch No */}
                                      <td className="px-5 py-3.5">
                                        <div className="text-gray-900 font-bold text-xs">{row.paper.subjectNames?.join(' ') || row.paper.subjectName || "—"}</div>
                                        <div className="mt-1 flex items-center gap-1.5">
                                          <span className="text-[11px] text-gray-500 font-semibold whitespace-nowrap">
                                            Catch No <span className="text-rose-500 font-bold">*</span>:
                                          </span>
                                          <input
                                            type="text"
                                            placeholder="Required *"
                                            required
                                            value={row.catchNo ?? ''}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              setExcelPreviewData(prev =>
                                                prev ? prev.map(item => item.key === row.key ? { ...item, catchNo: val } : item) : null
                                              );
                                            }}
                                            className={`w-28 px-2 py-0.5 text-xs font-mono font-bold rounded border transition-all ${!row.catchNo || !row.catchNo.toString().trim()
                                              ? 'border-rose-400 bg-rose-50/50 text-rose-800 focus:ring-1 focus:ring-rose-500'
                                              : 'border-gray-200 bg-white text-gray-800 hover:border-teal-300 focus:ring-1 focus:ring-teal-500'
                                              }`}
                                            title={!row.catchNo || !row.catchNo.toString().trim() ? "Catch number is required" : "Edit catch number"}
                                          />
                                        </div>
                                      </td>

                                      {/* Examiner Name in Excel */}
                                      <td className="px-5 py-3.5">
                                        {row.excelExaminerName ? (
                                          <span className="inline-block font-mono font-bold text-xs bg-gray-100 text-gray-800 px-2.5 py-1 rounded border border-gray-200">
                                            {row.excelExaminerName}
                                          </span>
                                        ) : (
                                          <span className="text-gray-400 italic text-[11px]">Empty in Excel</span>
                                        )}
                                      </td>

                                      {/* Assigned Examiner (Dropdown / Selection) */}
                                      <td className="px-5 py-3.5">
                                        <div className="relative preview-dropdown-container">
                                          {selectedEx ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenPreviewDropdownKey(isDropdownOpen ? null : row.key);
                                                setPreviewDropdownSearch('');
                                              }}
                                              className={`w-full flex items-center justify-between gap-2 p-1.5 bg-teal-50 hover:bg-teal-100/70 border border-teal-200 hover:border-teal-400 rounded-lg text-left transition-all cursor-pointer shadow-2xs ${isDropdownOpen ? 'ring-2 ring-teal-500/30 border-teal-500' : ''
                                                }`}
                                            >
                                              <div className="flex items-center gap-2.5 min-w-0">
                                                <img
                                                  src={selectedEx.profileImage || getInitialsAvatar(selectedEx.name)}
                                                  alt=""
                                                  className="w-6 h-6 rounded-full border border-teal-200 object-cover shrink-0 shadow-2xs"
                                                />
                                                <div className="min-w-0">
                                                  <div className="text-xs font-bold text-teal-950 truncate leading-tight">{selectedEx.name}</div>
                                                  <div className="text-[10px] text-teal-700 truncate leading-tight">{selectedEx.email || selectedEx.empId}</div>
                                                </div>
                                              </div>
                                              <ChevronDown size={14} className={`text-teal-700 shrink-0 transition-transform duration-150 ${isDropdownOpen ? 'rotate-180' : ''}`} />
                                            </button>
                                          ) : row.matchStatus === 'multiple' ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenPreviewDropdownKey(isDropdownOpen ? null : row.key);
                                                setPreviewDropdownSearch('');
                                              }}
                                              className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-amber-50 hover:bg-amber-100/70 border border-amber-300 rounded-lg text-xs font-bold text-amber-900 transition-all cursor-pointer shadow-2xs"
                                            >
                                              <span className="flex items-center gap-1.5 text-amber-800 truncate">
                                                <Users size={13} className="text-amber-600 shrink-0" />
                                                Choose from {row.candidates.length} examiners...
                                              </span>
                                              <ChevronDown size={14} className="text-amber-700 shrink-0" />
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenPreviewDropdownKey(isDropdownOpen ? null : row.key);
                                                setPreviewDropdownSearch('');
                                              }}
                                              className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-gray-50 hover:bg-white border border-gray-200 hover:border-teal-400 rounded-lg text-xs font-semibold text-gray-500 transition-all cursor-pointer shadow-2xs"
                                            >
                                              <span className="flex items-center gap-1.5 text-gray-500">
                                                <UserPlus size={13} className="text-gray-400" />
                                                Select Examiner...
                                              </span>
                                              <ChevronDown size={14} className="text-gray-400" />
                                            </button>
                                          )}

                                          {/* Dropdown Popup */}
                                          {isDropdownOpen && (
                                            <div className="absolute left-0 top-full mt-1.5 w-80 bg-white rounded-xl shadow-2xl border border-gray-200 p-2.5 z-50 animate-in fade-in zoom-in-95 duration-100">
                                              {row.matchStatus === 'multiple' && (
                                                <div className="px-2 py-1 mb-1.5 bg-amber-50 rounded-lg border border-amber-200 text-[11px] font-bold text-amber-900">
                                                  Multiple examiners named "{row.excelExaminerName}" found. Choose one:
                                                </div>
                                              )}

                                              {dropdownOptions.length > 4 && (
                                                <div className="relative mb-2">
                                                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                  <input
                                                    type="text"
                                                    placeholder="Filter examiners..."
                                                    value={previewDropdownSearch}
                                                    onChange={(e) => setPreviewDropdownSearch(e.target.value)}
                                                    className="w-full pl-7 pr-6 py-1 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-md focus:outline-none focus:ring-1 focus:ring-teal-500"
                                                  />
                                                  {previewDropdownSearch && (
                                                    <button
                                                      onClick={() => setPreviewDropdownSearch('')}
                                                      className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                                                    >
                                                      <X size={11} />
                                                    </button>
                                                  )}
                                                </div>
                                              )}

                                              <div className="max-h-52 overflow-y-auto custom-scrollbar space-y-1">
                                                {filteredOptions.length === 0 ? (
                                                  <div className="py-4 text-center text-xs text-gray-400 font-semibold">
                                                    No examiners found
                                                  </div>
                                                ) : (
                                                  filteredOptions.map(ex => {
                                                    const isSelected = row.selectedExaminerId === ex.id;
                                                    return (
                                                      <div
                                                        key={ex.id}
                                                        onClick={() => {
                                                          handleSelectExaminerInPreview(row.key, ex.id);
                                                          setOpenPreviewDropdownKey(null);
                                                        }}
                                                        className={`flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors ${isSelected ? 'bg-teal-50 border border-teal-200' : 'hover:bg-gray-50'
                                                          }`}
                                                      >
                                                        <div className="flex items-center gap-2.5 min-w-0">
                                                          <img
                                                            src={ex.profileImage || getInitialsAvatar(ex.name)}
                                                            alt=""
                                                            className="w-7 h-7 rounded-full border border-gray-200 object-cover shrink-0 shadow-2xs"
                                                          />
                                                          <div className="min-w-0">
                                                            <div className="text-xs font-bold text-gray-900 truncate">{ex.name}</div>
                                                            <div className="text-[10px] text-gray-500 truncate">
                                                              {ex.email || ex.empId || "Examiner"}
                                                            </div>
                                                          </div>
                                                        </div>
                                                        {isSelected && (
                                                          <Check size={14} className="text-teal-700 shrink-0 ml-2" />
                                                        )}
                                                      </div>
                                                    );
                                                  })
                                                )}
                                              </div>

                                              <div className="border-t border-gray-100 mt-2 pt-1 flex items-center justify-between">
                                                {row.selectedExaminerId ? (
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      handleSelectExaminerInPreview(row.key, null);
                                                      setOpenPreviewDropdownKey(null);
                                                    }}
                                                    className="text-[11px] font-bold text-rose-600 hover:text-rose-800 px-2 py-0.5 rounded cursor-pointer"
                                                  >
                                                    Clear Selection
                                                  </button>
                                                ) : <span />}
                                                <button
                                                  type="button"
                                                  onClick={() => setOpenPreviewDropdownKey(null)}
                                                  className="text-[11px] font-bold text-gray-500 hover:text-gray-800 px-2 py-0.5 rounded cursor-pointer"
                                                >
                                                  Close
                                                </button>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                });
                              })()}
                            </tbody>
                          </table>

                          {/* Preview Bottom Action Bar */}
                          {(() => {
                            const allExaminersSelected = excelPreviewData.length > 0 && excelPreviewData.every(r => !!r.selectedExaminerId);
                            const selectedCount = excelPreviewData.filter(r => r.selectedExaminerId).length;
                            const unselectedCount = excelPreviewData.length - selectedCount;

                            return (
                              <div className="p-4 bg-teal-50/50 border-t border-teal-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <UserCheck size={16} className="text-teal-700" />
                                  <span className="text-xs font-extrabold text-gray-900">
                                    {allExaminersSelected ? (
                                      <>All <span className="text-teal-700">{excelPreviewData.length}</span> papers assigned and ready to upload</>
                                    ) : (
                                      <>Assigned <span className="text-teal-700">{selectedCount}</span> of {excelPreviewData.length} papers</>
                                    )}
                                  </span>
                                  {!allExaminersSelected && (
                                    <span className="text-[11px] font-bold text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                                      <AlertTriangle size={12} className="text-amber-700 shrink-0" />
                                      <span>{unselectedCount} paper(s) require examiner selection before uploading</span>
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={handleCancelExcelPreview}
                                    className="text-xs font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                                  >
                                    Cancel Preview
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleConfirmExcelAssignments}
                                    disabled={!allExaminersSelected || isUploadingExcel}
                                    className="bg-teal-700 hover:bg-teal-800 disabled:opacity-40 disabled:cursor-not-allowed text-white font-extrabold text-xs uppercase tracking-wider py-1.5 px-5 rounded-lg transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                                    title={!allExaminersSelected ? "Choose examiners for all papers to enable upload" : ""}
                                  >
                                    {isUploadingExcel ? (
                                      <>
                                        <Loader size={13} className="animate-spin" />
                                        <span>Uploading & Assigning...</span>
                                      </>
                                    ) : (
                                      <>
                                        <Check size={14} />
                                        <span>Upload & Assign ({selectedCount}/{excelPreviewData.length})</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      ) : (
                        /* ── STANDARD BULK ASSIGN TABLE VIEW ── */
                        <>
                          {/* Table Area */}
                          {loadingBulkData ? (
                            <div className="p-16 text-center">
                              <div className="animate-spin w-8 h-8 border-4 border-teal-600 border-t-transparent rounded-full mx-auto mb-3"></div>
                              <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Loading Papers & Examiners...</p>
                            </div>
                          ) : filteredBulkPapers.length === 0 ? (
                            <div className="p-16 text-center">
                              <CheckCircle2 size={36} className="mx-auto text-teal-600 mb-2" />
                              <h4 className="text-sm font-bold text-gray-800">
                                {bulkSubjectFilter
                                  ? `No Unassigned Papers in "${bulkSubjectOptions.find(o => o.value === bulkSubjectFilter)?.label || bulkSubjectFilter}"`
                                  : "All Papers Assigned"}
                              </h4>
                              <p className="text-xs text-gray-500 mt-1">
                                {bulkSubjectFilter
                                  ? "Try selecting a different subject or clearing the filter."
                                  : "All papers in this project currently have examiners assigned."}
                              </p>
                              {bulkSubjectFilter && (
                                <button
                                  type="button"
                                  onClick={() => setBulkSubjectFilter("")}
                                  className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-teal-700 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors cursor-pointer"
                                >
                                  Clear Subject Filter
                                </button>
                              )}
                            </div>
                          ) : (
                            <>
                              <TablePagination
                                page={bulkPage}
                                totalPages={totalBulkPages}
                                totalCount={totalBulkCount}
                                pageSize={bulkPageSize}
                                setPage={setBulkPage}
                                setPageSize={setBulkPageSize}
                                position="top"
                              />
                              <div className="overflow-visible min-h-[220px]">
                                <table className="w-full text-left">
                                  <thead className="bg-gray-50 text-[10px] uppercase font-bold text-gray-400 tracking-wider">
                                    <tr>
                                      <th className="px-5 py-3.5 border-b border-gray-100 w-1/3">Paper Code & Name</th>
                                      <th className="px-5 py-3.5 border-b border-gray-100">
                                        <div className="flex items-center">
                                          <span>Subjects</span>
                                          <ColumnFilter
                                            columnKey="subjectFilter"
                                            currentFilter={bulkSubjectFilter}
                                            setFilter={(_, val) => setBulkSubjectFilter(val)}
                                            placeholder="Filter by subject..."
                                            options={bulkSubjectOptions}
                                          />
                                        </div>
                                      </th>
                                      <th className="px-5 py-3.5 text-center border-b border-gray-100 min-w-[140px]">
                                        <span>Catch No <span className="text-rose-500 font-bold">*</span></span>
                                      </th>
                                      <th className="px-5 py-3.5 border-b border-gray-100 min-w-[280px]">Assign Examiner</th>
                                      <th className="px-5 py-3.5 text-right border-b border-gray-100">Action</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-gray-100 text-xs font-semibold text-gray-700">
                                    {paginatedBulkPapers.map((paper, index) => {
                                      const isDropdownOpen = openDropdownPaperId === paper.paperId;
                                      const isNearBottom = index >= Math.max(0, paginatedBulkPapers.length - 2) && paginatedBulkPapers.length > 2;
                                      const selectedIds = assignedExaminersMap[paper.paperId] || [];
                                      const selectedExaminers = bulkExaminers.filter(ex => selectedIds.includes(ex.id));
                                      const hasExaminerInDb = (paper.expertsCount || 0) > 0;

                                      // Filter examiners: must match paper's subjectId AND university AND search query
                                      const filteredExaminersInDropdown = bulkExaminers.filter(ex => {
                                        // First check university match
                                        if (activeUniversityId && ex.universityId !== parseInt(activeUniversityId)) {
                                          return false;
                                        }

                                        // Then filter by paper's subject (primary, secondary, or tertiary)
                                        const exSubjectIds = [ex.subjectId1, ex.subjectId2, ex.subjectId3].filter(Boolean);
                                        const matchesSubject = paper.subjectId && exSubjectIds.includes(paper.subjectId);

                                        if (!matchesSubject) return false;

                                        // Finally filter by search query
                                        if (!dropdownSearch) return true;
                                        const q = dropdownSearch.toLowerCase();
                                        return (
                                          ex.name?.toLowerCase().includes(q) ||
                                          ex.email?.toLowerCase().includes(q) ||
                                          ex.empId?.toLowerCase().includes(q)
                                        );
                                      });

                                      return (
                                        <tr
                                          key={paper.paperId}
                                          className={`hover:bg-gray-50/60 transition-colors ${selectedIds.length > 0 ? 'bg-teal-50/20' : ''
                                            }`}
                                        >
                                          {/* Paper Code & Name + Status Flag */}
                                          <td className="px-5 py-3.5">
                                            <div className="flex items-center gap-3">
                                              <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center font-black text-xs shrink-0">
                                                {paper.paperCode ? paper.paperCode.substring(0, 2) : "P"}
                                              </div>
                                              <div className="min-w-0">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                  <span className="text-gray-900 font-extrabold text-xs">
                                                    {paper.paperCode}
                                                  </span>
                                                  {hasExaminerInDb ? (
                                                    <span
                                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full shadow-2xs"
                                                      title={`Status: ${paper.expertsCount} Examiner(s) Assigned`}
                                                    >
                                                      <Flag size={9} className="fill-emerald-500 text-emerald-600 shrink-0" />
                                                      <span>Assigned ({paper.expertsCount})</span>
                                                    </span>
                                                  ) : (
                                                    <span
                                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full shadow-2xs"
                                                      title="Status: Action Required (Examiner Unassigned)"
                                                    >
                                                      <Flag size={9} className="fill-amber-500 text-amber-600 shrink-0" />

                                                    </span>
                                                  )}
                                                </div>
                                                <span className="text-gray-600 font-medium text-xs block truncate" title={paper.paperName}>
                                                  {paper.paperName}
                                                </span>

                                              </div>
                                            </div>
                                          </td>

                                          {/* Subjects */}
                                          <td className="px-5 py-3.5">
                                            <div className="text-gray-900 font-bold text-xs">{paper.subjectNames?.join(' ') || paper.subjectName || "—"}</div>
                                          </td>

                                          {/* Catch No (Editable & Required) */}
                                          <td className="px-5 py-3.5 text-center">
                                            <div className="inline-flex flex-col items-center">
                                              <input
                                                type="text"
                                                placeholder="Catch No *"
                                                required
                                                value={catchNoMap[paper.paperId] ?? paper.catchNo ?? ''}
                                                onChange={(e) => {
                                                  const val = e.target.value;
                                                  setCatchNoMap(prev => ({
                                                    ...prev,
                                                    [paper.paperId]: val
                                                  }));
                                                }}
                                                className={`w-28 px-2.5 py-1 text-xs font-mono font-bold text-center rounded-lg border transition-all ${!(catchNoMap[paper.paperId] ?? paper.catchNo ?? '').toString().trim()
                                                  ? 'border-rose-400 bg-rose-50/50 text-rose-800 focus:ring-2 focus:ring-rose-400 placeholder:text-rose-300'
                                                  : (catchNoMap[paper.paperId] ?? '') !== (initialCatchNoMap[paper.paperId] ?? '')
                                                    ? 'border-teal-500 bg-teal-50/40 text-teal-900 focus:ring-2 focus:ring-teal-500 shadow-2xs'
                                                    : 'border-gray-200 bg-white text-gray-800 hover:border-gray-300 focus:ring-2 focus:ring-teal-500'
                                                  }`}
                                                title={!(catchNoMap[paper.paperId] ?? paper.catchNo ?? '').toString().trim() ? "Catch number is required" : "Edit catch number"}
                                              />
                                              {!(catchNoMap[paper.paperId] ?? paper.catchNo ?? '').toString().trim() && (
                                                <span className="text-[10px] text-rose-500 font-bold mt-0.5 leading-none">Required</span>
                                              )}
                                            </div>
                                          </td>

                                          {/* Examiner Dropdown Column */}
                                          <td className="px-5 py-3.5">
                                            <div className="relative examiner-dropdown-container">
                                              {selectedExaminers.length > 0 ? (
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                  {selectedExaminers.map(ex => (
                                                    <div
                                                      key={ex.id}
                                                      className="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 bg-blue-50 border border-blue-200 rounded-lg text-xs font-bold text-blue-900 shadow-2xs"
                                                    >
                                                      <img
                                                        src={ex.profileImage || getInitialsAvatar(ex.name)}
                                                        alt=""
                                                        className="w-5 h-5 rounded-full border border-white object-cover shrink-0"
                                                      />
                                                      <span className="truncate max-w-[130px]">{ex.name}</span>
                                                      <button
                                                        type="button"
                                                        onClick={(e) => {
                                                          e.stopPropagation();
                                                          handleSelectExaminerForPaper(paper.paperId, ex.id);
                                                        }}
                                                        className="text-teal-600 hover:text-rose-600 transition-colors p-0.5 rounded cursor-pointer"
                                                        title="Remove"
                                                      >
                                                        <X size={12} />
                                                      </button>
                                                    </div>
                                                  ))}
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      setOpenDropdownPaperId(isDropdownOpen ? null : paper.paperId);
                                                      setDropdownSearch('');
                                                    }}
                                                    className="p-1 text-teal-700 hover:bg-teal-100 rounded-md transition-colors cursor-pointer"
                                                    title="Change / Add Examiner"
                                                  >
                                                    <ChevronDown size={14} />
                                                  </button>
                                                </div>
                                              ) : (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    setOpenDropdownPaperId(isDropdownOpen ? null : paper.paperId);
                                                    setDropdownSearch('');
                                                  }}
                                                  className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-gray-50 hover:bg-white border border-gray-200 hover:border-teal-400 rounded-lg text-xs font-semibold text-gray-500 transition-all cursor-pointer shadow-2xs"
                                                >
                                                  <span className="flex items-center gap-2 text-gray-500">
                                                    <UserPlus size={13} className="text-gray-400" />
                                                    Select Examiner...
                                                  </span>
                                                  <ChevronDown size={14} className="text-gray-400" />
                                                </button>
                                              )}

                                              {/* Dropdown Menu Popup */}
                                              {isDropdownOpen && (
                                                <div
                                                  className={`absolute left-0 ${isNearBottom ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                                                    } w-72 bg-white rounded-xl shadow-2xl border border-gray-200 p-2.5 z-50 animate-in fade-in zoom-in-95 duration-100`}
                                                >
                                                  {/* Dropdown In-search (no autoFocus) */}
                                                  <div className="relative mb-2">
                                                    <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                                    <input
                                                      type="text"
                                                      placeholder="Search examiner..."
                                                      value={dropdownSearch}
                                                      onChange={(e) => setDropdownSearch(e.target.value)}
                                                      className="w-full pl-7 pr-6 py-1 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-md focus:outline-none focus:ring-1 focus:ring-teal-500"
                                                    />
                                                    {dropdownSearch && (
                                                      <button
                                                        onClick={() => setDropdownSearch('')}
                                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                                                      >
                                                        <X size={11} />
                                                      </button>
                                                    )}
                                                  </div>

                                                  {/* Examiners list */}
                                                  <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1">
                                                    {filteredExaminersInDropdown.length === 0 ? (
                                                      <div className="py-4 text-center text-xs text-gray-400 font-semibold">
                                                        No examiners found
                                                      </div>
                                                    ) : (
                                                      filteredExaminersInDropdown.map(ex => {
                                                        const isExSelected = selectedIds.includes(ex.id);
                                                        return (
                                                          <div
                                                            key={ex.id}
                                                            onClick={() => handleSelectExaminerForPaper(paper.paperId, ex.id)}
                                                            className={`flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors ${isExSelected ? 'bg-teal-50 border border-teal-200' : 'hover:bg-gray-50'
                                                              }`}
                                                          >
                                                            <div className="flex items-center gap-2.5 min-w-0">
                                                              <img
                                                                src={ex.profileImage || getInitialsAvatar(ex.name)}
                                                                alt=""
                                                                className="w-7 h-7 rounded-full border border-gray-200 object-cover shrink-0 shadow-2xs"
                                                              />
                                                              <div className="min-w-0">
                                                                <div className="text-xs font-bold text-gray-900 truncate">{ex.name}</div>
                                                                <div className="text-[10px] text-gray-500 truncate">
                                                                  {ex.email || ex.empId || "Examiner"}
                                                                </div>
                                                              </div>
                                                            </div>
                                                            <input
                                                              type="checkbox"
                                                              checked={isExSelected}
                                                              readOnly
                                                              className="rounded border-gray-300 text-teal-700 focus:ring-teal-500 w-4 h-4 shrink-0 pointer-events-none"
                                                            />
                                                          </div>
                                                        );
                                                      })
                                                    )}
                                                  </div>

                                                  {/* Dropdown footer close */}
                                                  <div className="border-t border-gray-100 mt-2 pt-1.5 flex justify-end">
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setOpenDropdownPaperId(null);
                                                        setDropdownSearch('');
                                                      }}
                                                      className="text-[11px] font-bold text-teal-700 hover:text-teal-800 px-2 py-0.5 rounded cursor-pointer"
                                                    >
                                                      Done
                                                    </button>
                                                  </div>
                                                </div>
                                              )}
                                            </div>
                                          </td>

                                          {/* Action column */}
                                          <td className="px-5 py-3.5 text-right">
                                            {(selectedIds.length > 0 || (catchNoMap[paper.paperId] ?? '') !== (initialCatchNoMap[paper.paperId] ?? '')) ? (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  handleClearPaperExaminer(paper.paperId);
                                                  setCatchNoMap(prev => ({
                                                    ...prev,
                                                    [paper.paperId]: initialCatchNoMap[paper.paperId] ?? ''
                                                  }));
                                                }}
                                                className="text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                                                title="Reset selection & changes for this paper"
                                              >
                                                Reset
                                              </button>
                                            ) : (
                                              <span className="text-[11px] text-gray-400 italic">No change</span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>

                              <div className="sticky bottom-0 z-10 rounded-b-xl overflow-hidden shadow-[0_-2px_10px_rgba(0,0,0,0.03)]">
                                <TablePagination
                                  page={bulkPage}
                                  totalPages={totalBulkPages}
                                  totalCount={totalBulkCount}
                                  pageSize={bulkPageSize}
                                  setPage={setBulkPage}
                                  setPageSize={setBulkPageSize}
                                />
                              </div>
                            </>
                          )}

                          {/* Bottom Sticky Action Bar with Save and Cancel */}
                          {pendingAssignedCount > 0 && (
                            <div className="p-4 bg-teal-50/50 border-t border-teal-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in duration-150">
                              <div className="flex items-center gap-2">
                                <UserCheck size={16} className="text-teal-700" />
                                <span className="text-xs font-extrabold text-gray-900">
                                  Ready to update <span className="text-teal-700">{pendingAssignedCount} paper{pendingAssignedCount > 1 ? 's' : ''}</span>
                                </span>
                                <span className="text-xs text-gray-500 hidden sm:inline">• Click Save to apply assignments and paper configurations</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={handleCancelBulkAssignments}
                                  className="text-xs font-bold text-gray-600 hover:text-gray-900 hover:bg-gray-100 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={handleSaveBulkAssignments}
                                  disabled={isBulkAssigning}
                                  className="bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-extrabold text-xs uppercase tracking-wider py-1.5 px-5 rounded-lg transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                                >
                                  {isBulkAssigning ? (
                                    <>
                                      <Loader size={13} className="animate-spin" />
                                      <span>Saving...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check size={14} />
                                      <span>Save Changes ({pendingAssignedCount})</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* ------------------------------------------------------------------ */}
                {/* Import Sections Modal */}
                {/* ------------------------------------------------------------------ */}
                {showImportSectionsModal && (() => {
                  const selectedPapersList = papers.filter(p => selectedPaperIds.includes(p.paperId));
                  const refTotalQ = selectedPapersList.length > 0 ? Number(selectedPapersList[0].totalQuestions ?? 0) : 0;
                  const refMaxMarks = selectedPapersList.length > 0 ? (parseFloat(selectedPapersList[0].maxMarks ?? 0) || 0) : 0;
                  const hasPaperSpecsMismatch = selectedPapersList.length > 1 && selectedPapersList.some(
                    p => Number(p.totalQuestions ?? 0) !== refTotalQ || Math.abs((parseFloat(p.maxMarks ?? 0) || 0) - refMaxMarks) > 0.01
                  );
                  const evaluatedSelectedPapers = selectedPapersList.filter(
                    p => Number(p.evaluatedCopiesCount ?? 0) > 0
                  );
                  const hasEvaluatedTargetPaper = evaluatedSelectedPapers.length > 0;
                  const totalEvaluatedTargetCopies = evaluatedSelectedPapers.reduce(
                    (sum, p) => sum + Number(p.evaluatedCopiesCount || 0),
                    0
                  );
                  return (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
                    <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-200 overflow-hidden">
                      <div className="py-5 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 md:px-6 px-4">
                        <div>
                          <h3 className="text-lg font-black text-gray-900">Import Sections</h3>
                          <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider mt-0.5">Applying to {selectedPaperIds.length} selected paper(s)</p>
                        </div>
                        <button onClick={() => {
                          setShowImportSectionsModal(false);
                          setPreviewAllocateBatchId(null);
                        }} className="p-1.5 hover:bg-gray-200 rounded-full text-gray-400 hover:text-gray-600 transition-colors">
                          <X size={18} />
                        </button>
                      </div>

                      {hasPaperSpecsMismatch && (
                        <div className="mx-4 md:mx-6 mt-4 p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5">
                          <AlertCircle size={16} className="text-red-600 shrink-0 mt-0.5" />
                          <div className="text-[11px] font-bold text-red-900 leading-snug">
                            Selected papers have different Total Questions or Max Marks. Only papers with matching Total Questions and Max Marks can be allocated sections together.
                          </div>
                        </div>
                      )}

                      {hasEvaluatedTargetPaper && (
                        <div className="mx-4 md:mx-6 mt-4 p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5">
                          <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                          <div className="text-[11px] font-bold text-amber-900 leading-snug">
                            {totalEvaluatedTargetCopies} copie(s) are already evaluated ({evaluatedSelectedPapers.map(p => p.paperCode).join(", ")}). Cannot update section batch.
                          </div>
                        </div>
                      )}

                      {/* Tab Selector */}
                      <div className="flex border-b border-gray-200 bg-gray-50/50 pt-3 gap-4 md:px-6 px-4">
                        <button
                          type="button"
                          onClick={() => setImportSectionMode('master')}
                          className={`pb-2.5 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 ${importSectionMode === 'master'
                            ? 'border-teal-700 text-teal-700'
                            : 'border-transparent text-gray-500 hover:text-gray-800'
                            }`}
                        >
                          <Layers size={14} /> Master Sections
                        </button>
                        <button
                          type="button"
                          onClick={() => setImportSectionMode('paper')}
                          className={`pb-2.5 text-xs font-bold border-b-2 transition-all flex items-center gap-1.5 ${importSectionMode === 'paper'
                            ? 'border-teal-700 text-teal-700'
                            : 'border-transparent text-gray-500 hover:text-gray-800'
                            }`}
                        >
                          <Copy size={14} /> From Configured Paper
                        </button>
                      </div>

                      <form onSubmit={handleImportSectionsSubmit} className="space-y-4 p-4 md:p-6">
                        {importSectionMode === 'master' ? (
                          <div className="space-y-4">
                            <p className="text-xs text-gray-600">
                              Select predefined master section structures to automatically generate and assign sections to the chosen papers.
                            </p>

                            {/* Group sections by BatchId */}
                            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                              {safeSectionMasters.length === 0 ? (
                                <p className="text-xs text-gray-400 text-center py-4">No master sections available.</p>
                              ) : (
                                (() => {
                                  const commonTotalQ = !hasPaperSpecsMismatch && selectedPapersList.length > 0
                                    ? Number(selectedPapersList[0].totalQuestions ?? 0)
                                    : 0;
                                  const commonMaxMarks = !hasPaperSpecsMismatch && selectedPapersList.length > 0
                                    ? (parseFloat(selectedPapersList[0].maxMarks ?? 0) || 0)
                                    : 0;

                                  if (hasPaperSpecsMismatch) {
                                    return (
                                      <p className="text-xs text-red-600 font-semibold text-center py-6">
                                        Cannot load batches because selected papers have different Total Questions or Max Marks.
                                      </p>
                                    );
                                  }

                                  // Group masters by batchId with deduplication
                                  const batchGroups = {};
                                  safeSectionMasters.forEach(master => {
                                    const bId = master.batchId || 'unbatched';
                                    if (!batchGroups[bId]) {
                                      batchGroups[bId] = [];
                                    }
                                    const isDup = batchGroups[bId].some(existing =>
                                      (existing.id && master.id && existing.id === master.id) ||
                                      (existing.name?.trim().toLowerCase() === master.name?.trim().toLowerCase() && existing.startQuestion === master.startQuestion)
                                    );
                                    if (!isDup) {
                                      batchGroups[bId].push(master);
                                    }
                                  });

                                  let entries = Object.entries(batchGroups);
                                  if (commonTotalQ > 0 || commonMaxMarks > 0) {
                                    entries = entries.filter(([bId, bSections]) => {
                                      const bTotalQ = bSections.reduce((sum, s) => sum + getSecQuestionsCount(s), 0);
                                      const bTotalM = bSections.reduce((sum, s) => sum + getSecTotalMarks(s), 0);
                                      if (commonTotalQ > 0 && bTotalQ !== commonTotalQ) return false;
                                      if (commonMaxMarks > 0 && Math.abs(bTotalM - commonMaxMarks) > 0.01) return false;
                                      return true;
                                    });
                                  }

                                  if (entries.length === 0) {
                                    return (
                                      <p className="text-xs text-gray-500 text-center py-6">
                                        {commonTotalQ > 0 || commonMaxMarks > 0
                                          ? `No batch templates match both ${commonTotalQ > 0 ? `${commonTotalQ} questions` : ''}${commonTotalQ > 0 && commonMaxMarks > 0 ? ' and ' : ''}${commonMaxMarks > 0 ? `${commonMaxMarks} marks` : ''} configured on the selected paper(s).`
                                          : "No master sections available."}
                                      </p>
                                    );
                                  }

                                  return entries.map(([bId, bSections]) => {
                                    const bTotalQ = bSections.reduce((sum, s) => sum + getSecQuestionsCount(s), 0);
                                    const bTotalM = bSections.reduce((sum, s) => sum + getSecTotalMarks(s), 0);
                                    const isBatchApplied = bSections.length > 0 && bSections.every(s => selectedMasterSectionIds.includes(s.id));
                                    const isPreviewOpen = previewAllocateBatchId === bId;

                                    return (
                                      <div
                                        key={bId}
                                        className="rounded-xl border bg-white border-gray-200 hover:border-teal-200 transition-all"
                                      >
                                        {/* Batch Summary Row */}
                                        <div className="p-3.5 flex items-center justify-between gap-3 flex-wrap">
                                          <div className="flex items-center gap-3 flex-1">
                                            <span className="font-extrabold text-xs px-2.5 py-1 rounded-lg bg-teal-700 text-white shadow-2xs">
                                              Batch {bId}
                                            </span>
                                            <div className="flex-1 min-w-0">
                                              {(() => {
                                                const headline = getBatchSummaryHeadline(bSections);
                                                return (
                                                  <>
                                                    <span className="font-bold text-xs text-gray-900 block">
                                                      {headline || bSections.map(s => s.name).join(", ")}
                                                    </span>
                                                    <span className="text-[11px] text-gray-500 font-medium flex items-center gap-1.5 mt-0.5">
                                                      <span>{bSections.length} Sections</span>
                                                      <span>&bull;</span>
                                                      <span>{bTotalQ} Questions</span>
                                                      <span>&bull;</span>
                                                      <span>{bTotalM} Marks</span>
                                                    </span>
                                                  </>
                                                );
                                              })()}
                                            </div>
                                          </div>

                                          <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                              type="button"
                                              onClick={() => setPreviewAllocateBatchId(prev => prev === bId ? null : bId)}
                                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-teal-800 bg-teal-100/70 hover:bg-teal-100 transition-colors flex items-center gap-1 cursor-pointer"
                                              title="Preview section & questions configuration inside this batch"
                                            >
                                              <Eye size={12} />
                                              {isPreviewOpen ? "Hide" : "Preview"}
                                            </button>

                                            <label className={`flex items-center rounded-lg p-1 ${hasEvaluatedTargetPaper ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-gray-50'}`}>
                                              <input
                                                type="checkbox"
                                                checked={isBatchApplied}
                                                disabled={hasEvaluatedTargetPaper}
                                                onChange={(e) => {
                                                  if (hasEvaluatedTargetPaper) {
                                                    message.error(`${totalEvaluatedTargetCopies} copie(s) are already evaluated. Cannot update section batch.`);
                                                    return;
                                                  }
                                                  if (e.target.checked) {
                                                    setSelectedMasterSectionIds(prev => [
                                                      ...prev,
                                                      ...bSections.filter(s => !prev.includes(s.id)).map(s => s.id)
                                                    ]);
                                                  } else {
                                                    setSelectedMasterSectionIds(prev =>
                                                      prev.filter(id => !bSections.map(s => s.id).includes(id))
                                                    );
                                                  }
                                                }}
                                                className="rounded border-gray-300 text-teal-700 focus:ring-teal-500"
                                              />
                                            </label>
                                          </div>
                                        </div>

                                        {/* Preview Section & Questions Config Inside This Batch */}
                                        {isPreviewOpen && (
                                          <div className="border-t border-teal-100 p-3.5 bg-teal-50/40 rounded-b-xl space-y-3 animate-in fade-in duration-150">
                                            <div className="text-[10px] font-extrabold uppercase tracking-wider text-teal-900">
                                              Section & Questions Configuration for Batch {bId}:
                                            </div>
                                            <div className="grid grid-cols-1 gap-2.5">
                                              {bSections.map(sec => {
                                                const questionsList = (sec.questions && sec.questions.length > 0)
                                                  ? sec.questions
                                                  : Array.from({ length: sec.totalQuestions || (sec.endQuestion - sec.startQuestion + 1) || 1 }, (_, i) => {
                                                    const qNum = (sec.startQuestion || 1) + i;
                                                    return {
                                                      questionNo: String(qNum),
                                                      type: sec.type || 'MCQ',
                                                      marks: ((sec.totalMarks || 0) / (sec.totalQuestions || 1)).toFixed(1),
                                                      isOptional: false,
                                                      optionalGroupCode: null
                                                    };
                                                  });

                                                return (
                                                  <div
                                                    key={sec.id}
                                                    className="p-3 bg-white rounded-xl border border-teal-100 space-y-2.5 shadow-2xs"
                                                  >
                                                    <div className="flex items-center justify-between text-xs flex-wrap gap-2">
                                                      <div>
                                                        <span className="font-extrabold text-gray-900">{sec.name}</span>
                                                        <span className="text-[11px] text-gray-500 ml-2 font-medium">
                                                          Q{sec.startQuestion} - Q{sec.endQuestion}
                                                        </span>
                                                        {sec.description && (
                                                          <p className="text-[10px] text-gray-400 mt-0.5 line-clamp-1">{sec.description}</p>
                                                        )}
                                                      </div>
                                                      <div className="flex items-center gap-1.5 shrink-0">
                                                        <span className="px-2 py-0.5 bg-gray-100 rounded text-gray-700 text-[10px] font-bold">
                                                          {sec.totalQuestions} Questions
                                                        </span>
                                                        <span className="px-2 py-0.5 bg-teal-50 text-teal-800 border border-teal-200/60 rounded text-[10px] font-extrabold">
                                                          {sec.totalMarks} Marks
                                                        </span>
                                                      </div>
                                                    </div>

                                                    {/* Questions Details Table */}
                                                    <div className="pt-2 border-t border-gray-100">
                                                      <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500 mb-1.5 flex items-center justify-between">
                                                        <span>Questions ({questionsList.length}):</span>
                                                        <span className="text-teal-700 font-extrabold lowercase">
                                                          {((sec.totalMarks || 0) / (sec.totalQuestions || 1)).toFixed(1)} marks each
                                                        </span>
                                                      </div>
                                                      <div className="overflow-x-auto rounded-lg border border-gray-100 max-h-40 overflow-y-auto custom-scrollbar">
                                                        <table className="w-full text-left border-collapse text-[10px]">
                                                          <thead>
                                                            <tr className="bg-gray-50 text-[9px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-100 sticky top-0 z-10">
                                                              <th className="py-1.5 px-2">Q#</th>
                                                              <th className="py-1.5 px-2">Part</th>
                                                              <th className="py-1.5 px-2">Type</th>
                                                              <th className="py-1.5 px-2">Marks</th>
                                                              <th className="py-1.5 px-2">Group</th>
                                                            </tr>
                                                          </thead>
                                                          <tbody className="divide-y divide-gray-100 bg-white">
                                                            {questionsList.map((q, qIdx) => (
                                                              <tr key={q.id || q.questionId || qIdx} className="hover:bg-teal-50/20">
                                                                <td className="py-1 px-2 font-bold text-gray-900">
                                                                  {q.questionNo ? (String(q.questionNo).startsWith('Q') ? q.questionNo : `Q${q.questionNo}`) : `Q${(sec.startQuestion || 1) + qIdx}`}{q.part ? (q.part.startsWith('(') ? q.part : ` (${q.part})`) : ''}
                                                                </td>
                                                                <td className="py-1 px-2 text-[9px] text-gray-700 font-semibold">
                                                                  {q.part ? <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 font-bold border border-teal-200/60">{q.part}</span> : '–'}
                                                                </td>
                                                                <td className="py-1 px-2">
                                                                  <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 text-[9px] font-semibold">
                                                                    {q.type || 'MCQ'}
                                                                  </span>
                                                                </td>
                                                                <td className="py-1 px-2 font-extrabold text-teal-800">
                                                                  {q.marks !== undefined && q.marks !== null ? q.marks : ((sec.totalMarks || 0) / (sec.totalQuestions || 1)).toFixed(1)}
                                                                </td>
                                                                <td className="py-1 px-2">
                                                                  {q.isOptional || q.optionalGroupCode ? (
                                                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[9px] font-bold">
                                                                      {q.optionalGroupCode ? `Group: ${q.optionalGroupCode}` : 'Optional'}
                                                                    </span>
                                                                  ) : (
                                                                    <span className="text-gray-400 text-[9px]">Compulsory</span>
                                                                  )}
                                                                </td>
                                                              </tr>
                                                            ))}
                                                          </tbody>
                                                        </table>
                                                      </div>
                                                    </div>
                                                  </div>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  });
                                })()
                              )}
                            </div>

                            <div className="flex items-center justify-between pt-2">
                              <button
                                type="button"
                                disabled={hasEvaluatedTargetPaper}
                                onClick={() => {
                                  if (hasEvaluatedTargetPaper) {
                                    message.error(`${totalEvaluatedTargetCopies} copie(s) are already evaluated. Cannot update section batch.`);
                                    return;
                                  }
                                  setSelectedMasterSectionIds(safeSectionMasters.map(m => m.id));
                                }}
                                className={`text-[11px] font-bold ${hasEvaluatedTargetPaper ? 'text-gray-400 cursor-not-allowed' : 'text-teal-700 hover:underline'}`}
                              >
                                Select All
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedMasterSectionIds([])}
                                className="text-[11px] text-gray-500 font-bold hover:underline"
                              >
                                Clear Selection
                              </button>
                            </div>

                            <label className="flex items-center gap-2 pt-2 border-t border-gray-100 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={overwriteExistingSections}
                                onChange={(e) => setOverwriteExistingSections(e.target.checked)}
                                className="rounded border-gray-300 text-teal-700 focus:ring-teal-500"
                              />
                              <span className="text-xs font-semibold text-gray-700">Overwrite existing sections on target papers</span>
                            </label>
                          </div>
                        ) : (
                          <div className="space-y-4">
                            <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex gap-3">
                              <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
                              <p className="text-[10px] font-bold text-amber-800">
                                Warning: This will overwrite any existing sections on the target papers with the structure from the source paper.
                              </p>
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2">Select Source Paper</label>
                              <select
                                value={sourcePaperId}
                                onChange={e => setSourcePaperId(e.target.value)}
                                className="w-full text-sm font-semibold border border-gray-200 rounded-xl px-3 py-2.5 bg-gray-50 focus:bg-white focus:ring-2 focus:ring-emerald-500 outline-none"
                                required={importSectionMode === 'paper'}
                              >
                                <option value="">-- Select a configured paper --</option>
                                {papers.filter(p =>
                                  p.isSectionsConfigured &&
                                  !selectedPaperIds.includes(p.paperId) &&
                                  !hasPaperSpecsMismatch &&
                                  (refTotalQ <= 0 || Number(p.totalQuestions ?? 0) === refTotalQ) &&
                                  (refMaxMarks <= 0 || Math.abs((parseFloat(p.maxMarks ?? 0) || 0) - refMaxMarks) <= 0.01)
                                ).map(p => (
                                  <option key={p.paperId} value={p.paperId}>
                                    {p.paperCode} - {p.paperName} ({p.totalQuestions} Qs, {p.maxMarks} Marks)
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        )}

                        <div className="pt-4 flex justify-end gap-3 border-t border-gray-100">
                          <button type="button" onClick={() => {
                            setShowImportSectionsModal(false);
                            setPreviewAllocateBatchId(null);
                          }} className="px-5 py-2 text-xs font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors">Cancel</button>
                          <button type="submit" disabled={importingSections} className="px-5 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl shadow-md transition-colors disabled:opacity-50 flex items-center gap-2">
                            {importingSections ? 'Importing...' : 'Confirm Import'}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                  );
                })()}

                {/* ------------------------------------------------------------------ */}
                {/* Examiner Allocation Modal */}
                {/* ------------------------------------------------------------------ */}
                {showExaminerModal && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
                    <div className="bg-white rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200">
                      <div className="bg-gray-50/50 border-b border-gray-100 flex items-center justify-between p-4 md:p-6">
                        <div>
                          <h3 className="text-xl font-black text-gray-900">Assign Examiners</h3>
                          <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider mt-0.5">Allocation for {selectedPaper?.paperCode}: {selectedPaper?.paperName}</p>
                        </div>
                        <button onClick={closeExaminerModal} className="p-2 hover:bg-gray-200 rounded-full transition-colors">
                          <X size={20} className="text-gray-400 hover:text-gray-600" />
                        </button>
                      </div>

                      <div className="p-4 md:p-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                          {/* Available Examiners */}
                          <div>
                            <div className="flex items-center justify-between mb-4">
                              <h4 className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Available Evaluators</h4>
                              <span className="bg-teal-50 text-teal-700 text-[9px] font-black px-2 py-0.5 rounded-md border border-teal-100">{availableExaminers.length} Found</span>
                            </div>

                            <div className="relative mb-4">
                              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                              <input type="text" placeholder="Search by name..." className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2 pl-9 pr-4 text-xs font-semibold focus:ring-2 focus:ring-teal-500 outline-none" value={examinerSearchQuery} onChange={(e) => setExaminerSearchQuery(e.target.value)} />
                            </div>

                            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2 custom-scrollbar">
                              {allocationLoading ? (
                                <div className="text-center py-10 opacity-50 text-xs font-bold text-gray-500">Loading examiners...</div>
                              ) : availableExaminers.filter(ex => ex.name.toLowerCase().includes(examinerSearchQuery.toLowerCase()) && !assignedExaminers.some(a => a.examinerId === ex.id)).map(examiner => (
                                <div
                                  key={examiner.id}
                                  onClick={() => handleAssign(examiner.id)}
                                  className="flex items-center justify-between p-3 bg-gray-50/50 hover:bg-teal-50 border border-gray-100 hover:border-teal-300 rounded-xl group transition-all cursor-pointer select-none"
                                >
                                  <div className="flex items-center gap-3">
                                    <img src={examiner.profileImage || getInitialsAvatar(examiner.name)} alt="" className="w-8 h-8 rounded-full bg-gray-200 border-2 border-white shadow-sm" />
                                    <div><p className="text-xs font-bold text-gray-800 group-hover:text-teal-900 transition-colors">{examiner.name}</p></div>
                                  </div>
                                  <div className="p-1.5 bg-white text-teal-700 rounded-lg shadow-sm border border-gray-100 opacity-0 group-hover:opacity-100 transition-all group-hover:scale-110">
                                    <UserPlus size={14} />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Assigned Examiners */}
                          <div>
                            <h4 className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-4">Assigned to Paper</h4>
                            <div className="space-y-2 max-h-[350px] overflow-y-auto pr-2 custom-scrollbar">
                              {assignedExaminers.length === 0 ? (
                                <div className="text-center py-12 border-2 border-dashed border-gray-200 rounded-xl bg-gray-50/30">
                                  <Users size={24} className="mx-auto text-gray-300 mb-2" />
                                  <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">No examiners assigned</p>
                                </div>
                              ) : (
                                assignedExaminers.map(assignment => (
                                  <div key={assignment.id} className="flex items-center justify-between p-3 bg-teal-50 border border-teal-100 rounded-xl">
                                    <div className="flex items-center gap-3">
                                      <div className="relative">
                                        <img src={assignment.examiner?.profileImage || getInitialsAvatar(assignment.examiner?.name)} alt="" className="w-8 h-8 rounded-full border-2 border-white shadow-sm" />
                                        <div className="absolute -top-1 -right-1 bg-emerald-500 border-2 border-white w-3 h-3 rounded-full"></div>
                                      </div>
                                      <div>
                                        <p className="text-xs font-bold text-teal-900">{assignment.examiner?.name}</p>
                                        <p className="text-[9px] font-bold text-teal-700/70">Assigned: {new Date(assignment.assignedAt || Date.now()).toLocaleDateString()}</p>
                                      </div>
                                    </div>
                                    <button onClick={() => handleRemoveAssignment(assignment.id, assignment.examinerId || assignment.examiner?.id)} className="p-1.5 text-gray-400 hover:text-rose-500 hover:bg-white rounded-lg transition-all">
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                ))
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="bg-gray-50/50 border-t border-gray-100 flex justify-end gap-3 p-4 md:p-6">
                        <button onClick={closeExaminerModal} className="py-2.5 text-gray-500 hover:bg-gray-200 rounded-xl text-xs font-bold transition-all md:px-6 px-4">
                          Cancel
                        </button>
                        <button onClick={handleDone} disabled={allocationLoading} className="bg-teal-700 text-white py-2.5 rounded-xl text-xs font-bold shadow-lg shadow-teal-200 hover:bg-teal-800 transition-all disabled:opacity-50 px-4 md:px-8">
                          {allocationLoading ? 'Saving...' : 'Done'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {/* ------------------------------------------------------------------ */}
                {/* Simple Question Paper Upload Confirmation Modal */}
                {/* ------------------------------------------------------------------ */}
                {showUploadConfirmModal && activePaperForUpload && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
                      {/* Header */}
                      <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-gray-900">Upload Question Paper</h3>
                        <button
                          type="button"
                          onClick={handleCancelUploadConfirm}
                          disabled={isConfirmUploading}
                          className="text-gray-400 hover:text-gray-600 p-1 rounded-md transition-colors cursor-pointer"
                        >
                          <X size={16} />
                        </button>
                      </div>

                      {/* Body */}
                      <div className="p-5">
                        <p className="text-xs text-gray-600 leading-relaxed">
                          Are you sure you want to upload{" "}
                          <strong className="text-gray-900">
                            {pendingUploadFile?.name ?? "this file"}
                          </strong>{" "}
                          as the question paper PDF for{" "}
                          <strong className="text-gray-900">
                            {activePaperForUpload?.paperCode ?? "this paper"}
                          </strong>
                          ?
                        </p>
                      </div>

                      {/* Footer */}
                      <div className="px-5 py-3.5 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={handleCancelUploadConfirm}
                          disabled={isConfirmUploading}
                          className="px-4 py-2 text-xs font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleConfirmUpload}
                          disabled={isConfirmUploading || !pendingUploadFile}
                          className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
                        >
                          {isConfirmUploading ? (
                            <>
                              <Loader size={13} className="animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <span>Upload</span>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* ------------------------------------------------------------------ */}
                {/* Bulk Question Paper Upload Confirmation Modal */}
                {/* ------------------------------------------------------------------ */}
                {showBulkConfirmModal && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150">
                      <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-gray-900">Confirm Bulk Upload</h3>
                        <button
                          type="button"
                          onClick={() => setShowBulkConfirmModal(false)}
                          disabled={isUploading}
                          className="text-gray-400 hover:text-gray-600 p-1 rounded-md transition-colors cursor-pointer"
                        >
                          <X size={16} />
                        </button>
                      </div>

                      <div className="p-5">
                        <p className="text-xs text-gray-600 leading-relaxed">
                          Are you sure you want to upload and process <strong className="text-gray-900">{selectedFiles.length} Question Paper PDF(s)</strong> ({formatBytes(totalQueueSize)}) for this project?
                        </p>
                      </div>

                      <div className="px-5 py-3.5 bg-gray-50 border-t border-gray-100 flex items-center justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={() => setShowBulkConfirmModal(false)}
                          disabled={isUploading}
                          className="px-4 py-2 text-xs font-semibold text-gray-700 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleBulkUploadConfirm}
                          disabled={isUploading}
                          className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm"
                        >
                          {isUploading ? (
                            <>
                              <Loader size={13} className="animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <span>Confirm &amp; Upload</span>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

              </div>

              {showForm && (
                <div className="xl:col-span-5 min-w-0">
                  {showForm && (() => {
                    const selectedMasterSections = safeSectionMasters.filter(m => selectedMasterSectionIds.includes(m.id));
                    const masterTotalQuestions = selectedMasterSections.reduce((sum, m) => sum + (parseInt(m.totalQuestions, 10) || 0), 0);
                    const masterTotalMarks = selectedMasterSections.reduce((sum, m) => sum + (parseFloat(m.totalMarks) || 0), 0);
                    const parsedFormTotalQ = parseInt(formData.totalQuestions, 10) || 0;
                    const parsedFormMaxMarks = parseFloat(formData.maxMarks) || 0;
                    const isQuestionMismatch = selectedMasterSectionIds.length > 0 && parsedFormTotalQ > 0 && parsedFormTotalQ !== masterTotalQuestions;



                    // Group sectionMasters by batchId with deduplication
                    const batchMap = {};
                    safeSectionMasters.forEach(sm => {
                      const bId = sm.batchId || 1;
                      if (!batchMap[bId]) batchMap[bId] = [];
                      const isDup = batchMap[bId].some(existing =>
                        (existing.id && sm.id && existing.id === sm.id) ||
                        (existing.name?.trim().toLowerCase() === sm.name?.trim().toLowerCase() && existing.startQuestion === sm.startQuestion)
                      );
                      if (!isDup) {
                        batchMap[bId].push(sm);
                      }
                    });

                    // Show all batches having same no of Questions and same Max Marks as this paper (BOTH conditions must strictly satisfy)
                    const availableBatches = Object.keys(batchMap)
                      .map(Number)
                      .filter(bId => {
                        const bSections = batchMap[bId] || [];
                        const bTotalQ = bSections.reduce((sum, s) => sum + getSecQuestionsCount(s), 0);
                        const bTotalM = bSections.reduce((sum, s) => sum + getSecTotalMarks(s), 0);

                        if (parsedFormTotalQ > 0 && bTotalQ !== parsedFormTotalQ) return false;
                        if (parsedFormMaxMarks > 0 && Math.abs(bTotalM - parsedFormMaxMarks) > 0.01) return false;
                        return true;
                      })
                      .sort((a, b) => a - b);

                    // Determine the configured batchId for this paper
                    const configuredBatchId = formData.batchId || editingPaper?.batchId || previewBatchId || (() => {
                      if (selectedMasterSectionIds.length > 0) {
                        const matchedSec = safeSectionMasters.find(m => selectedMasterSectionIds.includes(m.id));
                        return matchedSec?.batchId || null;
                      }
                      return null;
                    })();

                    // In preview mode: show ONLY the configured batch
                    const batchesToRender = isReadOnlyPreview
                      ? (configuredBatchId ? [configuredBatchId] : [])
                      : availableBatches;

                    return (
                      <div className="w-full bg-white rounded-2xl border border-gray-200 shadow-sm flex flex-col overflow-hidden sticky top-6 max-h-[calc(100vh-3rem)] animate-in fade-in duration-200">
                        {/* Panel Header */}
                        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100 bg-gray-50/70 shrink-0">
                          <div className="flex items-center gap-3">
                            <div className={`w-9 h-9 ${isReadOnlyPreview ? 'bg-blue-100 text-blue-800' : 'bg-teal-100 text-teal-800'} rounded-xl flex items-center justify-center font-bold shadow-xs`}>
                              {isReadOnlyPreview ? <Eye size={17} /> : (editingId ? <Edit2 size={17} /> : <Plus size={17} />)}
                            </div>
                            <div>
                              <h2 className="text-base font-extrabold text-gray-900 leading-tight">
                                {isReadOnlyPreview ? "Paper Preview" : (editingId ? "Edit Paper Configuration" : "Add Paper")}
                              </h2>
                              <p className="text-xs text-gray-500 font-medium">
                                {isReadOnlyPreview ? "View paper details and configured section blueprint" : "Configure paper details & import sections by Batch ID"}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={handleCancel}
                            className="text-gray-400 hover:text-gray-700 hover:bg-gray-100 p-2 rounded-xl transition-all cursor-pointer"
                            title="Close Drawer"
                          >
                            <X size={18} />
                          </button>
                        </div>

                        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden" autoComplete="off">
                          {/* Scrollable Body */}
                          <div className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
                            {/* Project Select (Only shown if page is not already scoped to a specific project) */}
                            {!projectId && (
                              <div>
                                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                  Project <span className="text-red-500">*</span>
                                </label>
                                <select
                                  value={formData.projectId}
                                  onChange={(e) => handleProjectChange(e.target.value)}
                                  className="w-full bg-gray-50/70 border border-gray-200 text-gray-900 text-xs px-3 py-2 rounded-lg focus:bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500 transition-all outline-none font-medium"
                                  required
                                >
                                  <option value="">Select Project</option>
                                  {projects.map((p) => (
                                    <option key={p.projectId} value={p.projectId}>{p.projectName}</option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {/* In Edit mode (editingId && !isReadOnlyPreview), show ONLY Paper Code (non-editable) and Catch Number (editable) */}
                            {(editingId && !isReadOnlyPreview) ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <div>
                                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                    Paper Code
                                  </label>
                                  <input
                                    type="text"
                                    value={formData.paperCode}
                                    disabled
                                    className="w-full text-xs px-3 py-2 rounded-lg outline-none font-bold bg-gray-100 text-gray-600 border border-gray-200 cursor-not-allowed select-none"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                    Catch Number <span className="text-red-500">*</span>
                                  </label>
                                  <input
                                    type="text"
                                    value={formData.catchNo}
                                    onChange={(e) => setFormData({ ...formData, catchNo: e.target.value })}
                                    disabled={isProjectInactive}
                                    className="w-full text-xs px-3 py-2 rounded-lg transition-all outline-none font-bold bg-white border border-teal-400 text-gray-900 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 shadow-2xs"
                                    placeholder="e.g. 1024"
                                    autoComplete="off"
                                    required
                                  />
                                </div>
                              </div>
                            ) : (
                              <>
                                {/* Row 1: Code, Name, Catch No (Shown in Preview or Add Paper mode) */}
                                <div className={`grid grid-cols-1 ${paperCodeCatch ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-3.5`}>
                                  <div>
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                      Paper Code <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="text"
                                      value={formData.paperCode}
                                      onChange={(e) => setFormData({
                                        ...formData,
                                        paperCode: e.target.value,
                                        ...(paperCodeCatch ? { catchNo: e.target.value } : {})
                                      })}
                                      disabled={Boolean(editingId)}
                                      className={`w-full text-xs px-3 py-2 rounded-lg transition-all outline-none font-medium border ${editingId
                                        ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed select-none'
                                        : 'bg-gray-50/70 border-gray-200 text-gray-900 focus:bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500'
                                        }`}
                                      placeholder=""
                                      autoComplete="off"
                                      required
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                      Paper Name <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="text"
                                      value={formData.paperName}
                                      onChange={(e) => setFormData({ ...formData, paperName: e.target.value })}
                                      disabled={Boolean(editingId)}
                                      className={`w-full text-xs px-3 py-2 rounded-lg transition-all outline-none font-medium border ${editingId
                                        ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed select-none'
                                        : 'bg-gray-50/70 border-gray-200 text-gray-900 focus:bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500'
                                        }`}
                                      placeholder=""
                                      autoComplete="off"
                                      required
                                    />
                                  </div>
                                  {!paperCodeCatch && (
                                  <div>
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                      Catch Number <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="text"
                                      value={formData.catchNo}
                                      onChange={(e) => setFormData({ ...formData, catchNo: e.target.value })}
                                      disabled={isReadOnlyPreview || isProjectInactive}
                                      className={`w-full text-xs px-3 py-2 rounded-lg transition-all outline-none font-bold ${isReadOnlyPreview
                                        ? 'bg-gray-100 text-gray-500 border border-gray-200 cursor-not-allowed select-none'
                                        : 'bg-white border border-teal-400 text-gray-900 focus:ring-2 focus:ring-teal-500 focus:border-teal-500 shadow-2xs'
                                        }`}
                                      placeholder="e.g. 1024"
                                      autoComplete="off"
                                      required
                                    />
                                  </div>
                                  )}
                                </div>

                                {/* Row 2: Subjects, Paper Number, Max Marks, Total Questions in ONE Row */}
                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-start">
                                  {/* Multi-Select Subjects Dropdown */}
                                  <div className="sm:col-span-5 relative" ref={subjectDropdownRef}>
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                      Subjects ({selectedSubjects.length} selected) <span className="text-red-500">*</span>
                                    </label>
                                    <div
                                      onClick={() => { if (!editingId && !isReadOnlyPreview) setIsSubjectDropdownOpen(prev => !prev); }}
                                      className={`w-full text-xs px-2.5 py-1.5 rounded-lg transition-all outline-none font-medium flex items-center justify-between gap-1.5 min-h-[38px] shadow-2xs select-none border ${editingId || isReadOnlyPreview
                                        ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed'
                                        : 'bg-gray-50/70 border-gray-200 text-gray-900 hover:border-gray-300 focus-within:bg-white focus-within:ring-2 focus-within:ring-teal-500 cursor-pointer'
                                        }`}
                                    >
                                      <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                                        {selectedSubjects.length === 0 ? (
                                          <span className="text-gray-400 font-normal py-0.5">Select subjects...</span>
                                        ) : (
                                          selectedSubjects.map(subId => {
                                            const sub = subjects.find(s => s.subjectId === subId);
                                            if (!sub) return null;
                                            return (
                                              <span
                                                key={subId}
                                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold animate-in fade-in ${editingId || isReadOnlyPreview
                                                  ? 'bg-gray-200/80 border-gray-300 text-gray-700'
                                                  : 'bg-teal-50 border-teal-200 text-teal-800'
                                                  }`}
                                              >
                                                <span>{sub.subjectName}</span>
                                                {!editingId && !isReadOnlyPreview && (
                                                  <button
                                                    type="button"
                                                    onClick={(e) => {
                                                      e.stopPropagation();
                                                      toggleSubject(subId);
                                                    }}
                                                    className="text-teal-600 hover:text-teal-900 hover:bg-teal-100 rounded-full p-0.5 transition-colors cursor-pointer"
                                                    title="Remove subject"
                                                  >
                                                    <X size={10} />
                                                  </button>
                                                )}
                                              </span>
                                            );
                                          })
                                        )}
                                      </div>
                                      {!isReadOnlyPreview && (
                                        <ChevronDown size={14} className={`text-gray-400 transition-transform shrink-0 ml-1 ${isSubjectDropdownOpen ? "rotate-180" : ""}`} />
                                      )}
                                    </div>

                                    {isSubjectDropdownOpen && !editingId && !isReadOnlyPreview && (
                                      <div className="absolute left-0 top-full mt-1 w-72 sm:w-80 bg-white border border-gray-200 rounded-xl shadow-xl z-50 p-2.5 space-y-2 animate-in fade-in slide-in-from-top-2 duration-150">
                                        <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5">
                                          <Search size={13} className="text-gray-400" />
                                          <input
                                            type="text"
                                            placeholder="Search subjects..."
                                            value={subjectSearchText}
                                            onChange={(e) => setSubjectSearchText(e.target.value)}
                                            className="w-full bg-transparent text-xs text-gray-800 outline-none placeholder-gray-400"
                                          />
                                          {subjectSearchText && (
                                            <button type="button" onClick={() => setSubjectSearchText("")} className="text-gray-400 hover:text-gray-600">
                                              <X size={12} />
                                            </button>
                                          )}
                                        </div>

                                        <div className="flex items-center justify-between text-[11px] px-1 text-gray-500 font-medium">
                                          <span>{selectedSubjects.length} selected</span>
                                          <div className="flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={() => setSelectedSubjects(subjects.map(s => s.subjectId))}
                                              className="text-teal-700 hover:underline font-semibold"
                                            >
                                              Select All
                                            </button>
                                            <span>•</span>
                                            <button
                                              type="button"
                                              onClick={() => setSelectedSubjects([])}
                                              className="text-gray-500 hover:underline"
                                            >
                                              Clear
                                            </button>
                                          </div>
                                        </div>

                                        <div className="max-h-48 overflow-y-auto space-y-1 custom-scrollbar pr-1">
                                          {subjects.filter(s => (s.subjectName || "").toLowerCase().includes(subjectSearchText.toLowerCase())).length === 0 ? (
                                            <div className="text-xs text-gray-400 py-2 text-center">No subjects found</div>
                                          ) : (
                                            subjects
                                              .filter(s => (s.subjectName || "").toLowerCase().includes(subjectSearchText.toLowerCase()))
                                              .map(s => {
                                                const isSelected = selectedSubjects.includes(s.subjectId);
                                                return (
                                                  <label
                                                    key={s.subjectId}
                                                    className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer select-none transition-all ${isSelected ? "bg-teal-50 text-teal-900 font-medium" : "hover:bg-gray-50 text-gray-700"
                                                      }`}
                                                  >
                                                    <input
                                                      type="checkbox"
                                                      checked={isSelected}
                                                      onChange={() => toggleSubject(s.subjectId)}
                                                      className="w-3.5 h-3.5 rounded text-teal-600 focus:ring-teal-500 border-gray-300"
                                                    />
                                                    <span className="truncate">{s.subjectName}</span>
                                                  </label>
                                                );
                                              })
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>

                                  {/* Paper Number */}
                                  <div className="sm:col-span-2">
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">Paper Number</label>
                                    <input
                                      type="number"
                                      value={formData.paperNumber}
                                      onChange={(e) => setFormData({ ...formData, paperNumber: e.target.value })}
                                      disabled={Boolean(editingId)}
                                      className={`w-full text-xs px-3 py-2 rounded-lg transition-all outline-none font-medium border ${editingId
                                        ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed select-none'
                                        : 'bg-gray-50/70 border-gray-200 text-gray-900 focus:bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500'
                                        }`}
                                      placeholder=""
                                      autoComplete="off"
                                      min="1"
                                    />
                                  </div>

                                  {/* Max Marks */}
                                  <div className="sm:col-span-2">
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1">
                                      Max Marks <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="number"
                                      value={formData.maxMarks}
                                      onChange={(e) => setFormData({ ...formData, maxMarks: e.target.value })}
                                      disabled={Boolean(editingId)}
                                      className={`w-full text-xs px-3 py-2 rounded-lg transition-all outline-none font-medium border ${editingId
                                        ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed select-none'
                                        : 'bg-gray-50/70 border-gray-200 text-gray-900 focus:bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500'
                                        }`}
                                      placeholder=""
                                      autoComplete="off"
                                      min="1"
                                      required
                                    />
                                  </div>

                                  {/* Total Questions */}
                                  <div className="sm:col-span-3">
                                    <label className="block text-[11px] font-extrabold uppercase tracking-wider text-gray-600 mb-1 whitespace-nowrap">
                                      Total Questions <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                      type="number"
                                      value={formData.totalQuestions}
                                      onChange={(e) => setFormData({ ...formData, totalQuestions: e.target.value })}
                                      disabled={Boolean(editingId)}
                                      className={`w-full text-xs px-3 py-2 rounded-lg outline-none font-medium transition-all border ${editingId
                                        ? "bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed select-none"
                                        : isQuestionMismatch
                                          ? "bg-amber-50/70 border-2 border-amber-400 text-amber-900 focus:ring-2 focus:ring-amber-500"
                                          : "bg-gray-50/70 border-gray-200 text-gray-900 focus:bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500"
                                        }`}
                                      placeholder=""
                                      autoComplete="off"
                                      min="1"
                                      required
                                    />
                                    {selectedMasterSectionIds.length > 0 && (
                                      <p className={`mt-1 text-[10px] ${isQuestionMismatch ? "text-amber-600 font-bold" : "text-gray-500 font-medium"}`}>
                                        Master: {masterTotalQuestions}Q
                                      </p>
                                    )}
                                  </div>
                                </div>
                              </>
                            )}

                            {/* Master Sections Question Count Mismatch Alert */}
                            {isQuestionMismatch && !editingId && (
                              <div className="flex items-start sm:items-center justify-between gap-3 p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs shadow-2xs animate-in fade-in">
                                <div className="flex items-start sm:items-center gap-2.5">
                                  <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
                                  <div>
                                    <span className="font-extrabold text-amber-950 uppercase tracking-wide text-[11px]">Incorrect Configuration:</span>{" "}
                                    Selected master sections have a total of <span className="font-extrabold text-amber-950 underline">{masterTotalQuestions} questions</span>, but Total Questions is set to <span className="font-extrabold text-amber-950">{formData.totalQuestions}</span>.
                                    <div className="text-[11px] text-amber-800 mt-0.5">
                                      Total Questions must be <strong>{masterTotalQuestions}</strong> only when importing these master sections.
                                    </div>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setFormData(prev => ({ ...prev, totalQuestions: String(masterTotalQuestions) }))}
                                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] uppercase tracking-wider rounded-lg transition-colors shrink-0 cursor-pointer shadow-xs whitespace-nowrap"
                                  title={`Click to set Total Questions to ${masterTotalQuestions}`}
                                >
                                  Set to {masterTotalQuestions}Q
                                </button>
                              </div>
                            )}

                            {/* Row 3: Question Paper PDF & Assigned Examiners Side-by-Side (Matching Section Config Theme) */}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
                              
                              {/* Question Paper PDF Card (Compact Width) */}
                              <div className="sm:col-span-5 border border-teal-100 bg-teal-50/20 rounded-xl p-2.5 space-y-1.5 flex flex-col justify-between">
                                <div className="flex items-center justify-between gap-1.5 min-h-[22px]">
                                  <span className="text-xs font-bold text-teal-950 uppercase tracking-wider block">
                                    Question Paper PDF
                                  </span>
                                </div>

                                {!isReadOnlyPreview ? (
                                    <div className="space-y-1">
                                      {/* File Selector Input */}
                                      <div className="flex items-center gap-2 bg-white border border-teal-200/80 hover:border-teal-300 rounded-lg px-2 py-1 min-h-[36px] max-h-[36px] shadow-2xs transition-colors">
                                        <button
                                          type="button"
                                          onClick={() => editPdfInputRef.current?.click()}
                                          disabled={isUploadingEditPdf}
                                          className="px-2.5 py-1 text-[11px] font-semibold bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-300 rounded transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                                        >
                                          {isUploadingEditPdf ? "Uploading..." : "Choose File"}
                                        </button>
                                        <span className="text-xs text-gray-400 font-normal truncate flex-1">
                                          {selectedEditFileName || "No file chosen"}
                                        </span>
                                        {!editingId && pendingAddPdfFile && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setPendingAddPdfFile(null);
                                              setSelectedEditFileName("");
                                              if (editPdfInputRef.current) editPdfInputRef.current.value = "";
                                            }}
                                            className="text-gray-400 hover:text-red-500 p-0.5 rounded transition-colors cursor-pointer shrink-0"
                                            title="Remove selected PDF"
                                          >
                                            <X size={12} />
                                          </button>
                                        )}
                                        <input
                                          type="file"
                                          ref={editPdfInputRef}
                                          accept="application/pdf"
                                          disabled={isUploadingEditPdf}
                                          onChange={handleEditPdfChange}
                                          className="hidden"
                                        />
                                      </div>

                                      {/* Small text in blue color showing file name */}
                                      {(formData.questionPaperPdfUrl || selectedEditFileName) && (() => {
                                        const fileName = selectedEditFileName || formData.questionPaperPdfUrl.split('/').pop();
                                        const fileUrl = formData.questionPaperPdfUrl
                                          ? (formData.questionPaperPdfUrl.startsWith('http://') || formData.questionPaperPdfUrl.startsWith('https://') || formData.questionPaperPdfUrl.startsWith('blob:')
                                            ? formData.questionPaperPdfUrl
                                            : `${import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace('/api', '') : ''}/${formData.questionPaperPdfUrl.replace(/^\//, '')}`)
                                          : null;

                                        return fileUrl ? (
                                          <a
                                            href={fileUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-[11px] text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-1.5 truncate font-medium cursor-pointer pl-0.5"
                                            title={`Click to view: ${fileName}`}
                                          >
                                            <FileText size={12} className="text-blue-500 shrink-0" />
                                            <span className="truncate">{fileName}</span>
                                          </a>
                                        ) : (
                                          <div className="text-[11px] text-teal-700 flex items-center gap-1.5 truncate font-medium pl-0.5">
                                            <FileText size={12} className="text-teal-600 shrink-0" />
                                            <span className="truncate">{fileName} (ready to upload on save)</span>
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  ) : (
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1 min-h-[36px] max-h-[36px]">
                                        {formData.questionPaperPdfUrl ? (() => {
                                          const fileName = formData.questionPaperPdfUrl.split('/').pop();
                                          const fileUrl = formData.questionPaperPdfUrl.startsWith('http://') || formData.questionPaperPdfUrl.startsWith('https://') || formData.questionPaperPdfUrl.startsWith('blob:')
                                            ? formData.questionPaperPdfUrl
                                            : `${import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace('/api', '') : ''}/${formData.questionPaperPdfUrl.replace(/^\//, '')}`;

                                          return (
                                            <a
                                              href={fileUrl}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="text-[11px] text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-1.5 truncate font-medium cursor-pointer"
                                              title={`Click to view: ${fileName}`}
                                            >
                                              <FileText size={12} className="text-blue-500 shrink-0" />
                                              <span className="truncate">{fileName}</span>
                                            </a>
                                          );
                                        })() : (
                                          <span className="text-xs text-gray-400 font-medium italic">
                                            No PDF uploaded
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  )}
                              </div>

                              {/* Assigned Examiners Card (Expanded Width) */}
                              <div className="sm:col-span-7 border border-teal-100 bg-teal-50/20 rounded-xl p-2.5 space-y-1.5 flex flex-col justify-between">
                                <div className="flex items-center justify-between gap-1.5 min-h-[22px]">
                                  <span className="text-xs font-bold text-teal-950 uppercase tracking-wider block">
                                    Assigned Examiners
                                  </span>
                                </div>

                                  <div className="relative" ref={editExaminerDropdownRef}>
                                    <div
                                      onClick={() => { if (!isReadOnlyPreview) setIsEditExaminerDropdownOpen(prev => !prev); }}
                                      className={`w-full text-xs px-2.5 py-1 rounded-lg transition-all outline-none font-medium flex items-center justify-between gap-1.5 min-h-[36px] max-h-[36px] shadow-2xs select-none border ${isReadOnlyPreview
                                        ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed'
                                        : 'bg-white border-teal-200 text-gray-900 hover:border-teal-300 focus-within:ring-2 focus-within:ring-teal-500 cursor-pointer'
                                        }`}
                                    >
                                      <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-nowrap">
                                        {(() => {
                                          if (editAssignedExaminers.length === 0) {
                                            return <span className="text-gray-400 font-normal py-0.5">Select examiners...</span>;
                                          }

                                          // Show up to 2 examiners if total <= 2; if 3 or more, show first 2 and "+X more" badge
                                          const shouldCollapse = editAssignedExaminers.length > 2;
                                          const visibleExaminers = shouldCollapse ? editAssignedExaminers.slice(0, 2) : editAssignedExaminers;
                                          const remainingCount = editAssignedExaminers.length - visibleExaminers.length;

                                          return (
                                            <>
                                              {visibleExaminers.map(a => {
                                                const exName = a.examiner?.name || a.name || `Examiner #${a.examinerId}`;
                                                const exImg = a.examiner?.profileImage || a.profileImage || getInitialsAvatar(exName);
                                                return (
                                                  <span
                                                    key={a.id || a.examinerId}
                                                    title={exName}
                                                    className={`inline-flex items-center gap-1 pl-1 pr-1.5 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 animate-in fade-in ${isReadOnlyPreview
                                                      ? 'bg-blue-50 border-blue-200 text-blue-800'
                                                      : 'bg-blue-50 border-blue-200 text-blue-800'
                                                      }`}
                                                  >
                                                    <img src={exImg} alt="" className="w-3.5 h-3.5 rounded-full object-cover border border-gray-300 shrink-0" />
                                                    <span className="truncate max-w-[80px] sm:max-w-[105px]">{exName}</span>
                                                    {!isReadOnlyPreview && (
                                                      <button
                                                        type="button"
                                                        onClick={(e) => {
                                                          e.stopPropagation();
                                                          handleRemoveExaminerInEdit(a);
                                                        }}
                                                        className="text-gray-400 hover:text-red-500 hover:bg-gray-200 rounded-full p-0.5 transition-colors cursor-pointer shrink-0"
                                                        title="Remove examiner"
                                                      >
                                                        <X size={9} />
                                                      </button>
                                                    )}
                                                  </span>
                                                );
                                              })}

                                              {remainingCount > 0 && (
                                                <div className="relative group/more shrink-0">
                                                  <span
                                                    className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 hover:bg-blue-200 text-blue-800 border border-blue-200 shadow-2xs transition-colors cursor-pointer shrink-0"
                                                  >
                                                    +{remainingCount} more
                                                  </span>

                                                  {!isEditExaminerDropdownOpen && (
                                                    <div className="absolute right-0 bottom-full mb-2 hidden group-hover/more:flex flex-col w-max min-w-[220px] max-w-xs bg-white/95 backdrop-blur-md text-gray-800 rounded-xl shadow-xl shadow-blue-900/10 p-3 border border-gray-200/90 z-50 pointer-events-none text-left animate-in fade-in zoom-in-95 duration-150">
                                                      <div className="flex items-center justify-between gap-2 pb-1.5 mb-2 border-b border-gray-100">
                                                        <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 flex items-center gap-1.5">
                                                          <Users size={12} className="text-blue-600" />
                                                          All Assigned Examiners ({editAssignedExaminers.length})
                                                        </span>
                                                      </div>
                                                      <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                                                        {editAssignedExaminers.map((ex, idx) => {
                                                          const exName = ex.examiner?.name || ex.name || `Examiner #${ex.examinerId || ex.id}`;
                                                          const exEmail = ex.examiner?.email || ex.email || '';
                                                          const exImg = ex.examiner?.profileImage || ex.profileImage || getInitialsAvatar(exName);
                                                          return (
                                                            <div key={ex.id || ex.examinerId || idx} className="flex items-center gap-2.5 p-1 rounded-lg hover:bg-gray-50/80 transition-colors">
                                                              <img src={exImg} alt="" className="w-6 h-6 rounded-full object-cover border border-blue-200 shadow-2xs shrink-0" />
                                                              <div className="min-w-0 flex-1">
                                                                <p className="font-bold text-gray-800 truncate text-[11px] leading-tight">
                                                                  {exName}
                                                                </p>
                                                                {exEmail && (
                                                                  <p className="text-[10px] text-gray-500 truncate leading-tight mt-0.5 font-medium">
                                                                    {exEmail}
                                                                  </p>
                                                                )}
                                                              </div>
                                                            </div>
                                                          );
                                                        })}
                                                      </div>
                                                      {/* Tooltip arrow */}
                                                      <div className="absolute top-full right-3 border-4 border-transparent border-t-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.06)]"></div>
                                                    </div>
                                                  )}
                                                </div>
                                              )}
                                            </>
                                          );
                                        })()}
                                      </div>
                                      {!isReadOnlyPreview && (
                                        <ChevronDown size={14} className={`text-gray-400 transition-transform shrink-0 ml-1 ${isEditExaminerDropdownOpen ? "rotate-180" : ""}`} />
                                      )}
                                    </div>

                                    {isEditExaminerDropdownOpen && !isReadOnlyPreview && (
                                      <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-xl z-50 p-2.5 space-y-2 animate-in fade-in slide-in-from-top-2 duration-150">
                                        <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5">
                                          <Search size={13} className="text-gray-400" />
                                          <input
                                            type="text"
                                            placeholder="Search examiners..."
                                            value={editExaminerSearch}
                                            onChange={(e) => setEditExaminerSearch(e.target.value)}
                                            className="w-full bg-transparent text-xs text-gray-800 outline-none placeholder-gray-400 font-medium"
                                          />
                                          {editExaminerSearch && (
                                            <button type="button" onClick={() => setEditExaminerSearch("")} className="text-gray-400 hover:text-gray-600">
                                              <X size={12} />
                                            </button>
                                          )}
                                        </div>

                                        <div className="flex items-center justify-between text-[11px] px-1 text-gray-500 font-medium">
                                          <span>{editAssignedExaminers.length} selected</span>
                                          <div className="flex items-center gap-2">
                                            <button
                                              type="button"
                                              onClick={handleSelectAllExaminersInEdit}
                                              className="text-teal-700 hover:underline font-semibold cursor-pointer"
                                            >
                                              Select All
                                            </button>
                                            <span>•</span>
                                            <button
                                              type="button"
                                              onClick={handleClearAllExaminersInEdit}
                                              className="text-gray-500 hover:underline cursor-pointer"
                                            >
                                              Clear
                                            </button>
                                          </div>
                                        </div>

                                        <div className="max-h-44 overflow-y-auto space-y-1 custom-scrollbar pr-1">
                                          {loadingEditExaminers ? (
                                            <div className="text-center py-4 text-xs text-gray-400 font-medium">Loading examiners...</div>
                                          ) : (() => {
                                            const selectable = [...editAvailableExaminers];
                                            editAssignedExaminers.forEach(a => {
                                              const exId = a.examinerId || a.examiner?.id;
                                              if (exId && !selectable.some(e => e.id === exId)) {
                                                selectable.push(a.examiner || { id: exId, name: a.name || `Examiner #${exId}`, profileImage: a.profileImage });
                                              }
                                            });
                                            const filtered = selectable.filter(ex => (ex.name || "").toLowerCase().includes(editExaminerSearch.toLowerCase()));

                                            if (filtered.length === 0) {
                                              return <div className="text-xs text-gray-400 py-3 text-center">No examiners available for this subject.</div>;
                                            }

                                            return filtered.map(ex => {
                                              const isAssigned = editAssignedExaminers.some(a => a.examinerId === ex.id || a.examiner?.id === ex.id);
                                              return (
                                                <label
                                                  key={ex.id}
                                                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs cursor-pointer select-none transition-all ${isAssigned ? "bg-blue-50 text-blue-950 font-medium border border-blue-200" : "hover:bg-gray-50 text-gray-700"}`}
                                                >
                                                  <div className="flex items-center gap-2 min-w-0">
                                                    <input
                                                      type="checkbox"
                                                      checked={isAssigned}
                                                      onChange={() => toggleExaminerInEdit(ex)}
                                                      className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500 border-gray-300"
                                                    />
                                                    <img
                                                      src={ex.profileImage || getInitialsAvatar(ex.name)}
                                                      alt=""
                                                      className="w-5 h-5 rounded-full object-cover border border-gray-200 shrink-0"
                                                    />
                                                    <span className="truncate">{ex.name}</span>
                                                  </div>
                                                </label>
                                              );
                                            });
                                          })()}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>

                            {/* Row 4: Section Configuration (Batch Selection & Manual Config) */}
                            {(() => {
                              const evaluatedCount = Number(editingPaper?.evaluatedCopiesCount ?? 0);
                              const isSectionBatchLocked = Boolean(editingId && evaluatedCount > 0);
                              return (
                            <div className={`border rounded-2xl p-4 space-y-3 ${isSectionBatchLocked ? 'border-amber-200 bg-amber-50/30' : 'border-teal-100 bg-teal-50/20'}`}>
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-extrabold text-teal-950 uppercase tracking-wider block">
                                      Section Configuration
                                    </span>
                                    {isSectionBatchLocked && (
                                      <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full">
                                        {evaluatedCount} copie(s) evaluated (Batch Locked)
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-teal-700 font-medium mt-0.5 block">
                                    {isReadOnlyPreview
                                      ? "Configured section blueprint and questions structure for this paper"
                                      : isSectionBatchLocked
                                      ? `${evaluatedCount} copie(s) are already evaluated. Section batch cannot be modified.`
                                      : (editingId
                                        ? "Select a section batch for this paper, or configure manually"
                                        : "Select a batch to import its section template & configuration")}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {!isReadOnlyPreview && editingId && !isSectionBatchLocked && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const currentPaperId = editingId;
                                        const subjId = editingPaper?.subjectId || selectedSubjects[0] || 0;
                                        setContextId('projectId', projectId);
                                        setContextId('subjectId', subjId);
                                        setContextId('paperId', currentPaperId);

                                        // Navigate to Section Configuration without exposing IDs in URL
                                        const configPath = userType === 'admin' ? '/admin/section-config' : '/section-config';
                                        navigate(`${configPath}?from=papers`);
                                      }}
                                      className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 shadow-2xs cursor-pointer"
                                      title="Open detailed manual section configuration"
                                    >
                                      <Layers size={13} /> Manual Config
                                    </button>
                                  )}
                                  {!isReadOnlyPreview && !isSectionBatchLocked && (selectedMasterSectionIds.length > 0 || formData.batchId) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedMasterSectionIds([]);
                                        setFormData(prev => ({ ...prev, batchId: null }));
                                        setPreviewBatchId(null);
                                      }}
                                      className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                                    >
                                      Clear Selection
                                    </button>
                                  )}
                                </div>
                              </div>

                              {(() => {
                                const activeSelectedBatchId = (() => {
                                  if (formData.batchId) return Number(formData.batchId);
                                  if (editingPaper?.batchId) return Number(editingPaper.batchId);
                                  if (configuredBatchId) return Number(configuredBatchId);
                                  if (selectedMasterSectionIds && selectedMasterSectionIds.length > 0) {
                                    const matched = safeSectionMasters.find(m => selectedMasterSectionIds.includes(m.id));
                                    if (matched?.batchId) return Number(matched.batchId);
                                  }
                                  return null;
                                })();

                                const currentPreviewBatchId = previewBatchId;

                                return (
                                  <div className="space-y-3">
                                    {/* Batch Selection Dropdown */}
                                    <div className="relative" ref={batchDropdownRef}>
                                      <div
                                        onClick={() => {
                                          if (isReadOnlyPreview) return;
                                          if (isSectionBatchLocked) {
                                            message.error(`${evaluatedCount} copie(s) are already evaluated. Cannot update section batch.`);
                                            return;
                                          }
                                          if (availableBatches.length > 0) setIsBatchDropdownOpen(prev => !prev);
                                        }}
                                        className={`w-full text-xs px-3 py-2 rounded-xl transition-all outline-none font-medium flex items-center justify-between gap-2 shadow-2xs select-none border ${isReadOnlyPreview || isSectionBatchLocked
                                          ? 'bg-gray-50 text-gray-700 border-gray-200 cursor-not-allowed'
                                          : 'bg-white border-teal-200 text-gray-900 hover:border-teal-300 focus-within:ring-2 focus-within:ring-teal-500 cursor-pointer'
                                          }`}
                                      >
                                        {activeSelectedBatchId ? (() => {
                                          const bSecs = batchMap[activeSelectedBatchId] || safeSectionMasters.filter(sm => sm.batchId === activeSelectedBatchId) || [];
                                          const bTotalQ = bSecs.reduce((sum, s) => sum + getSecQuestionsCount(s), 0);
                                          const bTotalM = bSecs.reduce((sum, s) => sum + getSecTotalMarks(s), 0);
                                          const headline = getBatchSummaryHeadline(bSecs);
                                          return (
                                            <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
                                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                                <span className="font-extrabold text-xs px-2.5 py-1 rounded-lg bg-teal-700 text-white shadow-2xs shrink-0">
                                                  Batch {activeSelectedBatchId}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                  <span
                                                    className="font-bold text-xs text-gray-900 truncate block"
                                                    title={headline}
                                                  >
                                                    {headline}
                                                  </span>
                                                </div>
                                              </div>
                                              <div className="flex items-center gap-1 shrink-0">
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setPreviewBatchId(prev => (prev === activeSelectedBatchId ? null : activeSelectedBatchId));
                                                  }}
                                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                                    currentPreviewBatchId === activeSelectedBatchId
                                                      ? "text-teal-700 bg-teal-100 hover:bg-teal-200"
                                                      : "text-gray-400 hover:text-teal-700 hover:bg-gray-100"
                                                  }`}
                                                  title={currentPreviewBatchId === activeSelectedBatchId ? "Hide preview" : "View preview"}
                                                >
                                                  <Eye size={15} />
                                                </button>
                                              </div>
                                            </div>
                                          );
                                        })() : (
                                          <span className="text-gray-400 font-normal py-0.5">Select a section batch...</span>
                                        )}

                                        {!isReadOnlyPreview && !isSectionBatchLocked && (
                                          <ChevronDown size={15} className={`text-gray-400 transition-transform shrink-0 ml-1 ${isBatchDropdownOpen ? "rotate-180" : ""}`} />
                                        )}
                                      </div>

                                      {/* Dropdown Menu (Floating Overlay so Drawer Height Never Shifts) */}
                                      {isBatchDropdownOpen && !isReadOnlyPreview && !isSectionBatchLocked && (
                                        <div className="absolute left-0 right-0 bottom-full mb-1.5 bg-white border border-teal-200/80 rounded-xl shadow-xl z-50 p-2 space-y-1.5 max-h-60 overflow-y-auto custom-scrollbar animate-in fade-in duration-150">
                                          <div className="px-2 py-1 flex items-center justify-between text-[11px] font-bold text-gray-500 border-b border-gray-100">
                                            <span className="uppercase tracking-wider">Available Batches ({availableBatches.length})</span>
                                          </div>

                                          {availableBatches.length === 0 ? (
                                            <div className="p-3 text-center text-xs text-gray-400 font-medium">
                                              No batches found matching {parsedFormTotalQ} questions and {parsedFormMaxMarks} marks.
                                            </div>
                                          ) : (
                                            availableBatches.map(bId => {
                                              const bSections = batchMap[bId] || safeSectionMasters.filter(sm => sm.batchId === bId) || [];
                                              const bTotalQ = bSections.reduce((sum, s) => sum + getSecQuestionsCount(s), 0);
                                              const bTotalM = bSections.reduce((sum, s) => sum + getSecTotalMarks(s), 0);
                                              const isSelected = activeSelectedBatchId === bId;
                                              const headline = getBatchSummaryHeadline(bSections);

                                              const handleSelectThisBatch = () => {
                                                if (isSectionBatchLocked && bId !== Number(editingPaper?.batchId)) {
                                                  message.error(`${evaluatedCount} copie(s) are already evaluated. Cannot update section batch.`);
                                                  return;
                                                }
                                                const bSecIds = bSections.map(s => s.id);
                                                setSelectedMasterSectionIds(bSecIds);
                                                setFormData(prev => ({
                                                  ...prev,
                                                  totalQuestions: String(bTotalQ),
                                                  maxMarks: String(bTotalM),
                                                  batchId: bId
                                                }));
                                                setIsBatchDropdownOpen(false);
                                              };

                                              return (
                                                <div
                                                  key={bId}
                                                  className={`px-3 py-2 rounded-xl border transition-all flex items-center justify-between gap-2 select-none ${isSelected
                                                    ? "bg-teal-50/90 border-teal-400 shadow-xs ring-1 ring-teal-400"
                                                    : "bg-white hover:bg-gray-50 border-gray-200"
                                                    }`}
                                                >
                                                  <div
                                                    className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer"
                                                    onClick={handleSelectThisBatch}
                                                  >
                                                    {/* Checkbox */}
                                                    <input
                                                      type="checkbox"
                                                      checked={isSelected}
                                                      onChange={(e) => {
                                                        e.stopPropagation();
                                                        handleSelectThisBatch();
                                                      }}
                                                      onClick={(e) => e.stopPropagation()}
                                                      className="w-4 h-4 rounded text-teal-700 focus:ring-teal-500 border-gray-300 shrink-0 cursor-pointer"
                                                    />
                                                    <span className={`font-extrabold text-xs px-2 py-0.5 rounded-md shrink-0 ${isSelected ? 'bg-teal-700 text-white' : 'bg-gray-100 text-gray-700'}`}>
                                                      Batch {bId}
                                                    </span>
                                                    <span
                                                      className="font-bold text-xs text-gray-900 truncate"
                                                      title={headline}
                                                    >
                                                      {headline}
                                                    </span>
                                                  </div>

                                                  {/* Absolute Right Eye Icon to Preview */}
                                                  <div className="flex items-center gap-1 shrink-0 ml-2">
                                                    <button
                                                      type="button"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        setPreviewBatchId(prev => (prev === bId ? null : bId));
                                                      }}
                                                      className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                                                        currentPreviewBatchId === bId
                                                          ? "text-teal-800 bg-teal-100 hover:bg-teal-200 shadow-2xs font-bold ring-1 ring-teal-300"
                                                          : "text-gray-400 hover:text-teal-700 hover:bg-gray-100"
                                                      }`}
                                                      title={currentPreviewBatchId === bId ? `Hide preview for Batch ${bId}` : `Preview Batch ${bId}`}
                                                    >
                                                      <Eye size={15} />
                                                    </button>
                                                  </div>
                                                </div>
                                              );
                                            })
                                          )}
                                        </div>
                                      )}
                                    </div>

                                    {/* Section & Questions Preview for Selected / Inspected Batch (Shown ONLY when Eye icon is clicked) */}
                                    {(() => {
                                      const previewId = currentPreviewBatchId;
                                      if (!previewId) return null;

                                      const bSections = batchMap[previewId] || safeSectionMasters.filter(sm => sm.batchId === previewId) || [];

                                      if (bSections.length === 0) {
                                        return (
                                          <div className="p-4 bg-white rounded-xl border border-dashed border-gray-200 text-center text-xs text-gray-400 font-medium">
                                            No sections found in Batch {previewId}.
                                          </div>
                                        );
                                      }

                                      return (
                                        <div className="border border-teal-100 bg-teal-50/40 rounded-xl p-3.5 space-y-3 animate-in fade-in duration-150">
                                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-teal-900 flex items-center justify-between">
                                            <span className="flex items-center gap-1.5">
                                              <Eye size={12} className="text-teal-700" />
                                              Section &amp; Questions Preview for Batch {previewId}:
                                            </span>
                                          </div>

                                          <div className="grid grid-cols-1 gap-2.5">
                                            {bSections.map(sec => {
                                              const questionsList = (sec.questions && sec.questions.length > 0)
                                                ? sec.questions
                                                : Array.from({ length: sec.totalQuestions || (sec.endQuestion - sec.startQuestion + 1) || 1 }, (_, i) => {
                                                  const qNum = (sec.startQuestion || 1) + i;
                                                  return {
                                                    questionNo: String(qNum),
                                                    type: 'MCQ',
                                                    marks: ((sec.totalMarks || 0) / (sec.totalQuestions || 1)).toFixed(1),
                                                    isOptional: false,
                                                    optionalGroupCode: null
                                                  };
                                                });

                                              return (
                                                <div
                                                  key={sec.id}
                                                  className="p-3 bg-white rounded-xl border border-teal-100 space-y-2.5 shadow-2xs"
                                                >
                                                  <div className="flex items-center justify-between text-xs flex-wrap gap-2">
                                                    <div>
                                                      <span className="font-extrabold text-gray-900">{sec.name}</span>
                                                      <span className="text-[11px] text-gray-500 ml-2 font-medium">
                                                        Q{sec.startQuestion} - Q{sec.endQuestion}
                                                      </span>
                                                      {sec.description && (
                                                        <p className="text-[10px] text-gray-400 mt-0.5 line-clamp-1">{sec.description}</p>
                                                      )}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                      <span className="px-2 py-0.5 bg-gray-100 rounded text-gray-700 text-[10px] font-bold">
                                                        {sec.totalQuestions} Questions
                                                      </span>
                                                      <span className="px-2 py-0.5 bg-teal-50 text-teal-800 border border-teal-200/60 rounded text-[10px] font-extrabold">
                                                        {sec.totalMarks} Marks
                                                      </span>
                                                      <span className="text-gray-500 text-[10px] font-semibold">
                                                        Attempt {sec.maxQuestionsToAttempt || sec.totalQuestions}
                                                      </span>
                                                    </div>
                                                  </div>

                                                  {/* Questions Details Table */}
                                                  <div className="pt-2 border-t border-gray-100">
                                                    <div className="overflow-x-auto rounded-lg border border-gray-100 max-h-48 overflow-y-auto custom-scrollbar">
                                                      <table className="w-full text-left border-collapse text-[11px]">
                                                        <thead>
                                                          <tr className="bg-gray-50 text-[10px] font-bold uppercase tracking-wider text-gray-500 border-b border-gray-100 sticky top-0 z-10">
                                                            <th className="py-1.5 px-2.5">Q#</th>
                                                            <th className="py-1.5 px-2.5">Part</th>
                                                            <th className="py-1.5 px-2.5">Type</th>
                                                            <th className="py-1.5 px-2.5">Marks</th>
                                                            <th className="py-1.5 px-2.5">Choice / Group</th>
                                                          </tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-gray-100 bg-white">
                                                          {questionsList.map((q, qIdx) => (
                                                            <tr key={q.id || q.questionId || qIdx} className="hover:bg-teal-50/20">
                                                              <td className="py-1 px-2.5 font-bold text-gray-900">
                                                                {q.questionNo ? (String(q.questionNo).startsWith('Q') ? q.questionNo : `Q${q.questionNo}`) : `Q${(sec.startQuestion || 1) + qIdx}`}{q.part ? (q.part.startsWith('(') ? q.part : ` (${q.part})`) : ''}
                                                              </td>
                                                              <td className="py-1 px-2.5 text-[10px] text-gray-700 font-semibold">
                                                                {q.part ? <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 font-bold border border-teal-200/60">{q.part}</span> : '–'}
                                                              </td>
                                                              <td className="py-1 px-2.5">
                                                                <span className="px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 text-[10px] font-semibold">
                                                                  {q.type || 'MCQ'}
                                                                </span>
                                                              </td>
                                                              <td className="py-1 px-2.5 font-extrabold text-teal-800">
                                                                {q.marks !== undefined && q.marks !== null ? q.marks : ((sec.totalMarks || 0) / (sec.totalQuestions || 1)).toFixed(1)}
                                                              </td>
                                                              <td className="py-1 px-2.5">
                                                                {q.isOptional || q.optionalGroupCode ? (
                                                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                                                    {q.optionalGroupCode ? `Group: ${q.optionalGroupCode}` : 'Optional'}
                                                                  </span>
                                                                ) : (
                                                                  <span className="text-gray-400 text-[10px]">Compulsory</span>
                                                                )}
                                                              </td>
                                                            </tr>
                                                          ))}
                                                        </tbody>
                                                      </table>
                                                    </div>
                                                  </div>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                );
                              })()}
                            </div>
                              );
                            })()}
                          </div>

                          {/* Drawer Sticky Footer */}
                          <div className="flex items-center justify-between px-6 py-4 border-t border-gray-100 bg-gray-50/90 shrink-0">
                            <button
                              type="button"
                              onClick={handleCancel}
                              className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 bg-white border border-gray-200 hover:bg-gray-100 transition-all cursor-pointer shadow-2xs"
                            >
                              {isReadOnlyPreview ? "Close Preview" : "Cancel"}
                            </button>
                            {isReadOnlyPreview ? (
                              hasPermission("UPDATE_PAPER") && !isProjectInactive && (
                                <button
                                  key="edit-preview-btn"
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setIsReadOnlyPreview(false);
                                  }}
                                  className="px-5 py-2.5 rounded-xl text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Edit2 size={13} /> Edit Configuration
                                </button>
                              )
                            ) : (
                              <button
                                key="submit-config-btn"
                                type="submit"
                                className="px-6 py-2.5 rounded-xl text-xs font-extrabold text-white bg-teal-700 hover:bg-teal-800 shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
                              >
                                {editingId ? <Edit2 size={13} /> : <Plus size={13} />}
                                {editingId ? "Update Configuration" : "Save Paper"}
                              </button>
                            )}
                          </div>
                        </form>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
            <input
              type="file"
              ref={tableFileInputRef}
              accept="application/pdf"
              style={{ display: "none" }}
              onChange={handleTableFileChange}
            />
          </>
        )}
      </div>
    </div>
  );
}
