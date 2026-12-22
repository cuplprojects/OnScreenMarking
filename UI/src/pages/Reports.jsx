import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  FileText,
  CheckCircle2,
  AlertCircle,
  Clock,
  Users,
  Download,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Eye,
  Layers,
  BookOpen,
  Briefcase,
  Calendar,
  ChevronDown,
  Filter,
  RotateCcw,
  FileSpreadsheet,
  ExternalLink,
  X,
  Zap,
  Check,
  TrendingUp,
  FolderArchive,
  FolderCheck,
  Building2,
  GraduationCap
} from 'lucide-react';
import apiCall from '../services/api';
import projectService from '../services/projectService';
import paperService from '../services/paperService';
import subjectService from '../services/subjectService';
import { useAuth } from '../context/AuthContext';
import { setContextId, useContextId } from '../utils/urlContext';
import { encryptId, decryptId } from '../utils/encryption';
import TablePagination from '../components/TablePagination';
import ColumnFilter from '../components/ColumnFilter';
import { ReportColumnSelector, ReportExportDropdown } from '../components/ReportToolbarControls';
import { exportReportToExcel, exportReportToPdf } from '../utils/reportExport';

const INITIAL_PAPER_COL_FILTERS = {
  paperCode: '',
  paperName: '',
  subjectName: '',
  catchNo: '',
  maxMarks: '',
  sectionBatch: '',
  totalScripts: '',
  completedScripts: '',
  allocatedScripts: '',
  pendingScripts: '',
  examinerQuery: ''
};

const INITIAL_DEPT_COL_FILTERS = {
  department: '',
  total: '',
  evaluated: '',
  pending: '',
  avgScore: '',
  progress: ''
};

const INITIAL_EXAMINER_COL_FILTERS = {
  examiner: '',
  email: '',
  paperCode: '',
  paperName: '',
  allocated: '',
  evaluated: '',
  notEvaluated: '',
  status: '',
  avgMarks: '',
  accuracy: ''
};

const matchesTextFilter = (val, query) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return String(val ?? '').toLowerCase().includes(q);
};

const matchesNumericFilter = (numericVal, query, textFallback = '') => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;

  const hasValidNum = numericVal !== null && numericVal !== undefined && numericVal !== '' && !Number.isNaN(Number(numericVal));
  const num = hasValidNum ? Number(numericVal) : NaN;

  const opMatch = q.match(/^(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)\s*%?$/);
  if (opMatch) {
    if (!hasValidNum) return false;
    const [, op, targetStr] = opMatch;
    const target = Number(targetStr);
    if (op === '>=') return num >= target;
    if (op === '<=') return num <= target;
    if (op === '>') return num > target;
    if (op === '<') return num < target;
    return num === target;
  }

  const rangeMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*%?\s*-\s*(-?\d+(?:\.\d+)?)\s*%?$/);
  if (rangeMatch) {
    if (!hasValidNum) return false;
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    return num >= Math.min(min, max) && num <= Math.max(min, max);
  }

  const numStr = hasValidNum ? String(num) : '';
  const fallbackStr = String(textFallback || '').toLowerCase();
  return numStr.toLowerCase().includes(q) || fallbackStr.includes(q);
};

const matchesSectionBatchFilter = (paper, query) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const isConfigured = Boolean(paper.isSectionConfigured || paper.isSectionsConfigured || paper.batchId);
  if (q === 'configured') return isConfigured;
  if (q === 'not configured' || q === 'not' || q === 'missing') return !isConfigured;
  const batchText = isConfigured
    ? (paper.batchId ? `batch ${paper.batchId} configured` : 'configured')
    : 'not configured';
  return batchText.includes(q) || (paper.batchId && String(paper.batchId).toLowerCase().includes(q));
};

const matchesExaminerColumnFilter = (examiners, query) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const list = examiners || [];
  if (q === 'not allotted' || q === 'unassigned' || q === 'none') return list.length === 0;
  if (q === 'allotted' || q === 'assigned') return list.length > 0;
  if (list.length === 0) return 'not allotted'.includes(q);
  return list.some(e =>
    (e.name || '').toLowerCase().includes(q) ||
    (e.email || '').toLowerCase().includes(q) ||
    `examiner #${e.id}`.includes(q)
  );
};

const compareValues = (a, b, order = 'asc') => {
  const dir = order === 'desc' ? -1 : 1;
  const numA = typeof a === 'number' ? a : parseFloat(String(a ?? '').replace('%', ''));
  const numB = typeof b === 'number' ? b : parseFloat(String(b ?? '').replace('%', ''));
  const bothNumeric = !Number.isNaN(numA) && !Number.isNaN(numB) && /^[\d.\s%-]+$/.test(String(a ?? '')) && /^[\d.\s%-]+$/.test(String(b ?? ''));
  if (bothNumeric) return (numA - numB) * dir;
  return String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' }) * dir;
};

const PROJECT_REPORT_COLUMNS = [
  { key: 'sno', label: '#' },
  { key: 'paperCode', label: 'Paper Code' },
  { key: 'paperName', label: 'Paper Name' },
  { key: 'subject', label: 'Subject' },
  { key: 'catchNo', label: 'Catch No' },
  { key: 'maxMarksQs', label: 'Max Marks / Qs' },
  { key: 'sectionBatch', label: 'Section Batch' },
  { key: 'questionPaper', label: 'Question Paper' },
  { key: 'totalScripts', label: 'Total Scripts' },
  { key: 'evaluated', label: 'Evaluated' },
  { key: 'allocated', label: 'Allocated' },
  { key: 'pending', label: 'Pending' },
  { key: 'allottedExaminers', label: 'Allotted Examiners' },
];

const DEPT_REPORT_COLUMNS = [
  { key: 'department', label: 'Department' },
  { key: 'total', label: 'Total Scripts' },
  { key: 'evaluated', label: 'Evaluated' },
  { key: 'pending', label: 'Pending' },
  { key: 'avgScore', label: 'Avg Score' },
  { key: 'progress', label: 'Progress' },
];

const EXAMINER_REPORT_COLUMNS = [
  { key: 'examiner', label: 'Examiner Name' },
  { key: 'email', label: 'Email' },
  { key: 'paperCode', label: 'Paper Code' },
  { key: 'paperName', label: 'Paper Name' },
  { key: 'allocated', label: 'Allocated' },
  { key: 'evaluated', label: 'Evaluated' },
  { key: 'notEvaluated', label: 'Not Evaluated' },
  { key: 'status', label: 'Status' },
  { key: 'avgMarks', label: 'Avg Marks' },
  { key: 'accuracy', label: 'Accuracy' },
];

const buildAllVisible = (cols) => cols.reduce((acc, c) => ({ ...acc, [c.key]: true }), {});

export default function Reports() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { userType, universityId: userUniversityId } = useAuth();

  const storedUniId = useContextId('universityId');
  const urlUniversityId = userType === 'coordinator' ? userUniversityId : storedUniId;
  const targetUniversityId = urlUniversityId ? Number(urlUniversityId) : null;

  // ── Report Type ─────────────────────────────────────────────────────────────
  // Types: 'active-projects' (default), 'archive-projects', 'department', 'examiner'
  const initialType = searchParams.get('type') || 'active-projects';
  const [reportType, setReportType] = useState(initialType);
  const [visibleProjectCols, setVisibleProjectCols] = useState(() => buildAllVisible(PROJECT_REPORT_COLUMNS));
  const [visibleDeptCols, setVisibleDeptCols] = useState(() => buildAllVisible(DEPT_REPORT_COLUMNS));
  const [visibleExaminerCols, setVisibleExaminerCols] = useState(() => buildAllVisible(EXAMINER_REPORT_COLUMNS));

  const toggleCol = (setter) => (key) => {
    setter((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // ── Projects Dropdown State ────────────────────────────────────────────────
  const [projects, setProjects] = useState([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState(() => {
    const pParam = searchParams.get('projectId');
    return pParam ? decryptId(pParam) : (sessionStorage.getItem('reportsProjectId') || '');
  });

  // ── Papers State (for project evaluation report) ───────────────────────────
  const [papers, setPapers] = useState([]);
  const [loadingPapers, setLoadingPapers] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // ── Search & Filter State ──────────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortField, setSortField] = useState('paperNumber');
  const [sortOrder, setSortOrder] = useState('asc');
  const [qpFilter, setQpFilter] = useState('all'); // 'all' | 'uploaded' | 'missing'
  const [sectionFilter, setSectionFilter] = useState('all'); // 'all' | 'configured' | 'missing'
  const [examinerFilter, setExaminerFilter] = useState('all'); // 'all' | 'assigned' | 'unassigned'
  const [paperColFilters, setPaperColFilters] = useState(INITIAL_PAPER_COL_FILTERS);

  // ── Modals State ───────────────────────────────────────────────────────────
  const [detailPaper, setDetailPaper] = useState(null);
  const [qpModalUrl, setQpModalUrl] = useState(null);
  const [qpModalPaper, setQpModalPaper] = useState(null);

  // ── Department & Examiner Reports State ────────────────────────────────────
  const [deptStats, setDeptStats] = useState([]);
  const [loadingDept, setLoadingDept] = useState(false);
  const [deptColFilters, setDeptColFilters] = useState(INITIAL_DEPT_COL_FILTERS);
  const [deptSortField, setDeptSortField] = useState('');
  const [deptSortOrder, setDeptSortOrder] = useState('asc');
  const [deptPage, setDeptPage] = useState(1);
  const [deptPageSize, setDeptPageSize] = useState(10);

  const [examinerStats, setExaminerStats] = useState([]);
  const [loadingExaminer, setLoadingExaminer] = useState(false);
  const [examinerProjects, setExaminerProjects] = useState([]);
  const [examinerSubjects, setExaminerSubjects] = useState([]);
  const [examinerProjectFilter, setExaminerProjectFilter] = useState('');
  const [examinerSubjectFilter, setExaminerSubjectFilter] = useState('');
  const [examinerColFilters, setExaminerColFilters] = useState(INITIAL_EXAMINER_COL_FILTERS);
  const [examinerSortField, setExaminerSortField] = useState('');
  const [examinerSortOrder, setExaminerSortOrder] = useState('asc');
  const [examinerPage, setExaminerPage] = useState(1);
  const [examinerPageSize, setExaminerPageSize] = useState(10);

  const hasAnyPaperColFilter = useMemo(
    () => Object.values(paperColFilters).some(v => String(v || '').trim() !== ''),
    [paperColFilters]
  );

  const hasAnyDeptColFilter = useMemo(
    () => Object.values(deptColFilters).some(v => String(v || '').trim() !== ''),
    [deptColFilters]
  );

  const hasAnyExaminerColFilter = useMemo(
    () => Object.values(examinerColFilters).some(v => String(v || '').trim() !== ''),
    [examinerColFilters]
  );

  const setPaperColFilter = useCallback((key, val) => {
    setPaperColFilters(prev => ({ ...prev, [key]: val }));
    setPage(1);
  }, []);

  const setDeptColFilter = useCallback((key, val) => {
    setDeptColFilters(prev => ({ ...prev, [key]: val }));
    setDeptPage(1);
  }, []);

  const setExaminerColFilter = useCallback((key, val) => {
    setExaminerColFilters(prev => ({ ...prev, [key]: val }));
    setExaminerPage(1);
  }, []);

  const clearAllPaperFilters = useCallback(() => {
    setSearch('');
    setDebouncedSearch('');
    setQpFilter('all');
    setSectionFilter('all');
    setExaminerFilter('all');
    setPaperColFilters(INITIAL_PAPER_COL_FILTERS);
    setPage(1);
  }, []);

  // ── Search Debounce ────────────────────────────────────────────────────────
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [search]);

  // ── Sync URL Params (type only; keep projectId out of URL) ──────────────────
  useEffect(() => {
    if (selectedProjectId) {
      setContextId('projectId', selectedProjectId, 'reportsProjectId');
    } else {
      setContextId('projectId', null, 'reportsProjectId');
    }
    const params = new URLSearchParams(searchParams);
    params.set('type', reportType);
    params.delete('projectId');
    params.delete('universityId');
    setSearchParams(params, { replace: true });
  }, [reportType, selectedProjectId]);

  // ── Fetch Projects (Inactive or Active) ─────────────────────────────────────
  const fetchProjectsList = useCallback(async () => {
    if (reportType !== 'archive-projects' && reportType !== 'active-projects') return;
    try {
      setLoadingProjects(true);
      const isArchive = reportType === 'archive-projects';
      const res = await projectService.getAllProjects(targetUniversityId, {
        isActive: !isArchive,
        pageSize: 0
      });
      const items = res?.items || (Array.isArray(res) ? res : []);
      setProjects(items);

      // Keep no project selected by default unless a valid project is already selected
      if (items.length > 0) {
        if (selectedProjectId && !items.some(p => String(p.projectId) === String(selectedProjectId))) {
          setSelectedProjectId('');
        }
      } else {
        setSelectedProjectId('');
      }
    } catch (err) {
      console.error('Failed to load projects list for report:', err);
      setProjects([]);
      setSelectedProjectId('');
    } finally {
      setLoadingProjects(false);
    }
  }, [reportType, targetUniversityId]);

  useEffect(() => {
    fetchProjectsList();
  }, [fetchProjectsList]);

  // ── Fetch Papers for Selected Project ──────────────────────────────────────
  const fetchPapers = useCallback(async () => {
    if (!selectedProjectId || (reportType !== 'archive-projects' && reportType !== 'active-projects')) {
      setPapers([]);
      setTotalCount(0);
      setTotalPages(1);
      return;
    }

    try {
      setLoadingPapers(true);
      const buildQueryParams = (targetPage, targetPageSize) => {
        const queryParams = new URLSearchParams({
          projectId: selectedProjectId,
          page: targetPage,
          pageSize: targetPageSize,
          search: debouncedSearch,
          sortField: sortField || 'paperNumber',
          sortOrder: sortOrder || 'asc',
        });

        if (qpFilter === 'uploaded') queryParams.append('qpStatus', 'uploaded');
        else if (qpFilter === 'missing') queryParams.append('qpStatus', 'missing');

        if (sectionFilter === 'configured') queryParams.append('statusFilter', 'ready_for_allocation');
        else if (sectionFilter === 'missing') queryParams.append('statusFilter', 'unconfigured');

        if (examinerFilter === 'assigned') queryParams.append('examinerFilter', 'allotted');
        else if (examinerFilter === 'unassigned') queryParams.append('examinerFilter', 'not_allotted');

        return queryParams;
      };

      if (hasAnyPaperColFilter) {
        // Fetch all matching server pages so client column filters cover every row in the project
        const firstRes = await apiCall(`/papers/dashboard-stats?${buildQueryParams(1, 100).toString()}`);
        let allItems = firstRes?.items || [];
        const serverTotalPages = firstRes?.totalPages || 1;
        for (let p = 2; p <= serverTotalPages; p++) {
          const nextRes = await apiCall(`/papers/dashboard-stats?${buildQueryParams(p, 100).toString()}`);
          if (nextRes?.items?.length) {
            allItems = allItems.concat(nextRes.items);
          }
        }
        setPapers(allItems);
        setTotalCount(allItems.length);
        setTotalPages(Math.max(1, Math.ceil(allItems.length / pageSize)));
      } else {
        const res = await apiCall(`/papers/dashboard-stats?${buildQueryParams(page, pageSize).toString()}`);
        if (res) {
          setPapers(res.items || []);
          setTotalCount(res.totalCount || 0);
          setTotalPages(res.totalPages || 1);
        }
      }
    } catch (err) {
      console.error('Failed to load papers report:', err);
      setPapers([]);
      setTotalCount(0);
      setTotalPages(1);
    } finally {
      setLoadingPapers(false);
    }
  }, [selectedProjectId, reportType, page, pageSize, debouncedSearch, sortField, sortOrder, qpFilter, sectionFilter, examinerFilter, hasAnyPaperColFilter]);

  useEffect(() => {
    fetchPapers();
  }, [fetchPapers]);

  // ── Fetch Department Stats ─────────────────────────────────────────────────
  const fetchDeptStats = useCallback(async () => {
    if (reportType !== 'department') return;
    try {
      setLoadingDept(true);
      const res = await apiCall('/reports/department-wise');
      if (res && res.success) {
        setDeptStats(res.data || []);
      }
    } catch (err) {
      console.error('Failed to fetch department stats:', err);
      setDeptStats([]);
    } finally {
      setLoadingDept(false);
    }
  }, [reportType]);

  useEffect(() => {
    fetchDeptStats();
  }, [fetchDeptStats]);

  // ── Fetch Projects & Subjects for Examiner Report Filters ──────────────────
  useEffect(() => {
    if (reportType !== 'examiner') return;
    let cancelled = false;

    const loadExaminerProjects = async () => {
      try {
        const res = await projectService.getAllProjects(targetUniversityId, { pageSize: 200 });
        if (!cancelled) {
          const items = res?.items || (Array.isArray(res) ? res : []);
          setExaminerProjects(items);
        }
      } catch (err) {
        console.error('Failed to load projects for examiner filter:', err);
        if (!cancelled) setExaminerProjects([]);
      }
    };

    loadExaminerProjects();
    return () => { cancelled = true; };
  }, [reportType, targetUniversityId]);

  useEffect(() => {
    if (reportType !== 'examiner') return;
    let cancelled = false;

    const loadExaminerSubjects = async () => {
      try {
        let res;
        if (examinerProjectFilter) {
          res = await subjectService.getSubjectByProject(examinerProjectFilter);
        } else if (targetUniversityId) {
          res = await subjectService.getSubjectByUniversity(targetUniversityId, { pageSize: 200 });
        } else {
          res = await subjectService.getAllSubjects({ pageSize: 200 });
        }
        if (!cancelled) {
          const items = res?.items || (Array.isArray(res) ? res : []);
          setExaminerSubjects(items);
          if (examinerSubjectFilter && !items.some(s => String(s.subjectId) === String(examinerSubjectFilter))) {
            setExaminerSubjectFilter('');
          }
        }
      } catch (err) {
        console.error('Failed to load subjects for examiner filter:', err);
        if (!cancelled) setExaminerSubjects([]);
      }
    };

    loadExaminerSubjects();
    return () => { cancelled = true; };
  }, [reportType, targetUniversityId, examinerProjectFilter]);

  // ── Fetch Examiner Stats ───────────────────────────────────────────────────
  const fetchExaminerStats = useCallback(async () => {
    if (reportType !== 'examiner') return;
    try {
      setLoadingExaminer(true);
      const params = new URLSearchParams();
      if (targetUniversityId) params.append('universityId', targetUniversityId);
      if (examinerProjectFilter) params.append('projectId', examinerProjectFilter);
      if (examinerSubjectFilter) params.append('subjectId', examinerSubjectFilter);
      const qs = params.toString();
      const res = await apiCall(`/reports/examiner-performance${qs ? `?${qs}` : ''}`);
      if (res && res.success) {
        setExaminerStats(res.data || []);
      }
    } catch (err) {
      console.error('Failed to fetch examiner stats:', err);
      setExaminerStats([]);
    } finally {
      setLoadingExaminer(false);
    }
  }, [reportType, targetUniversityId, examinerProjectFilter, examinerSubjectFilter]);

  useEffect(() => {
    fetchExaminerStats();
  }, [fetchExaminerStats]);

  // ── Filtered & Paginated Papers (with Column Filters) ─────────────────────
  const filteredPapers = useMemo(() => {
    if (!hasAnyPaperColFilter) return papers;
    return papers.filter((paper) => {
      const subjectLabel = paper.subjectName || (paper.subjectNames?.length > 0 ? paper.subjectNames.join(', ') : '');
      const total = paper.totalScripts || 0;
      const evaluated = paper.completedScripts || 0;
      const evalPct = total > 0 ? Math.round((evaluated / total) * 100) : 0;

      if (!matchesTextFilter(paper.paperCode || '-', paperColFilters.paperCode)) return false;
      if (!matchesTextFilter(paper.paperName || '-', paperColFilters.paperName)) return false;
      if (!matchesTextFilter(subjectLabel || '-', paperColFilters.subjectName)) return false;
      if (!matchesTextFilter(paper.catchNo || '-', paperColFilters.catchNo)) return false;

      if (paperColFilters.maxMarks.trim()) {
        const marksText = `${paper.maxMarks || 0}m ${paper.totalQuestions || 0} questions`;
        const matchesMarks = matchesNumericFilter(paper.maxMarks || 0, paperColFilters.maxMarks, marksText);
        const matchesQs = matchesNumericFilter(paper.totalQuestions || 0, paperColFilters.maxMarks, marksText);
        if (!matchesMarks && !matchesQs) return false;
      }

      if (!matchesSectionBatchFilter(paper, paperColFilters.sectionBatch)) return false;
      if (!matchesNumericFilter(total, paperColFilters.totalScripts)) return false;
      if (!matchesNumericFilter(evaluated, paperColFilters.completedScripts, `${evaluated} (${evalPct}%)`)) return false;
      if (!matchesNumericFilter(paper.allocatedScripts || 0, paperColFilters.allocatedScripts)) return false;
      if (!matchesNumericFilter(paper.pendingScripts || 0, paperColFilters.pendingScripts)) return false;
      if (!matchesExaminerColumnFilter(paper.assignedExaminers, paperColFilters.examinerQuery)) return false;

      return true;
    });
  }, [papers, paperColFilters, hasAnyPaperColFilter]);

  const effectiveTotalCount = hasAnyPaperColFilter ? filteredPapers.length : totalCount;
  const effectiveTotalPages = hasAnyPaperColFilter ? Math.max(1, Math.ceil(filteredPapers.length / pageSize)) : totalPages;
  const displayedPapers = useMemo(() => {
    if (!hasAnyPaperColFilter) return papers;
    const start = (page - 1) * pageSize;
    return filteredPapers.slice(start, start + pageSize);
  }, [hasAnyPaperColFilter, papers, filteredPapers, page, pageSize]);

  // ── Filtered & Sorted Department Stats ─────────────────────────────────────
  const filteredDeptStats = useMemo(() => {
    const filtered = deptStats.filter((dept) => {
      if (!matchesTextFilter(dept.department, deptColFilters.department)) return false;
      if (!matchesNumericFilter(dept.total, deptColFilters.total)) return false;
      if (!matchesNumericFilter(dept.evaluated, deptColFilters.evaluated)) return false;
      if (!matchesNumericFilter(dept.pending, deptColFilters.pending)) return false;
      if (!matchesNumericFilter(dept.avgScore, deptColFilters.avgScore, `${dept.avgScore}%`)) return false;
      if (!matchesNumericFilter(dept.progress, deptColFilters.progress, `${dept.progress}%`)) return false;
      return true;
    });

    if (!deptSortField) return filtered;
    return [...filtered].sort((a, b) => compareValues(a[deptSortField], b[deptSortField], deptSortOrder));
  }, [deptStats, deptColFilters, deptSortField, deptSortOrder]);

  const deptTotalCount = filteredDeptStats.length;
  const deptTotalPages = Math.max(1, Math.ceil(deptTotalCount / deptPageSize));
  const displayedDeptStats = useMemo(() => {
    const start = (deptPage - 1) * deptPageSize;
    return filteredDeptStats.slice(start, start + deptPageSize);
  }, [filteredDeptStats, deptPage, deptPageSize]);

  useEffect(() => {
    if (!loadingDept && deptPage > deptTotalPages) {
      setDeptPage(deptTotalPages);
    }
  }, [loadingDept, deptPage, deptTotalPages]);

  // ── Filtered & Sorted Examiner Stats ───────────────────────────────────────
  const filteredExaminerStats = useMemo(() => {
    const filtered = examinerStats.filter((ex) => {
      const evaluatedVal = ex.evaluated ?? ex.scriptsEvaluated ?? 0;
      const allocatedVal = ex.allocated ?? evaluatedVal;
      const notEvaluatedVal = ex.notEvaluated ?? Math.max(0, allocatedVal - evaluatedVal);
      const statusVal = ex.status || (allocatedVal === 0 ? 'Unassigned' : notEvaluatedVal === 0 ? 'Completed' : evaluatedVal > 0 ? 'In Progress' : 'Pending');

      if (!matchesTextFilter(ex.examiner, examinerColFilters.examiner)) return false;
      if (!matchesTextFilter(ex.email || '-', examinerColFilters.email)) return false;
      if (!matchesTextFilter(ex.paperCode || '-', examinerColFilters.paperCode)) return false;
      if (!matchesTextFilter(ex.paperName || '-', examinerColFilters.paperName)) return false;
      if (!matchesNumericFilter(allocatedVal, examinerColFilters.allocated)) return false;
      if (!matchesNumericFilter(evaluatedVal, examinerColFilters.evaluated)) return false;
      if (!matchesNumericFilter(notEvaluatedVal, examinerColFilters.notEvaluated)) return false;
      if (examinerColFilters.status.trim() && statusVal.toLowerCase() !== examinerColFilters.status.trim().toLowerCase()) return false;
      if (!matchesNumericFilter(ex.avgMarks, examinerColFilters.avgMarks)) return false;
      if (examinerColFilters.accuracy.trim()) {
        const accStr = String(ex.accuracy ?? '');
        const numericAcc = accStr.toUpperCase() === 'N/A' ? NaN : parseFloat(accStr.replace('%', ''));
        if (!matchesNumericFilter(numericAcc, examinerColFilters.accuracy, accStr)) return false;
      }
      return true;
    });

    if (!examinerSortField) return filtered;
    return [...filtered].sort((a, b) => compareValues(a[examinerSortField], b[examinerSortField], examinerSortOrder));
  }, [examinerStats, examinerColFilters, examinerSortField, examinerSortOrder]);

  const clearAllExaminerFilters = useCallback(() => {
    setExaminerProjectFilter('');
    setExaminerSubjectFilter('');
    setExaminerColFilters(INITIAL_EXAMINER_COL_FILTERS);
    setExaminerPage(1);
  }, []);

  const handleExportExaminer = useCallback((format) => {
    if (!filteredExaminerStats || filteredExaminerStats.length === 0) return;
    const activeCols = EXAMINER_REPORT_COLUMNS.filter((c) => visibleExaminerCols[c.key]);
    const headers = activeCols.map((c) => c.label);
    const rows = filteredExaminerStats.map((ex) => {
      const evaluatedVal = ex.evaluated ?? ex.scriptsEvaluated ?? 0;
      const allocatedVal = ex.allocated ?? evaluatedVal;
      const notEvaluatedVal = ex.notEvaluated ?? Math.max(0, allocatedVal - evaluatedVal);
      const statusVal = ex.status || (allocatedVal === 0 ? 'Unassigned' : notEvaluatedVal === 0 ? 'Completed' : evaluatedVal > 0 ? 'In Progress' : 'Pending');
      const map = {
        examiner: ex.examiner || '-',
        email: ex.email || '-',
        paperCode: ex.paperCode || '-',
        paperName: ex.paperName || '-',
        allocated: allocatedVal,
        evaluated: evaluatedVal,
        notEvaluated: notEvaluatedVal,
        status: statusVal,
        avgMarks: ex.avgMarks ?? 0,
        accuracy: ex.accuracy ?? 'N/A',
      };
      return activeCols.map((c) => map[c.key]);
    });
    const filename = `Examiner_PaperCode_Report_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'pdf') {
      exportReportToPdf('Examiner Evaluation Report', headers, rows, filename);
    } else {
      exportReportToExcel(headers, rows, filename);
    }
  }, [filteredExaminerStats, visibleExaminerCols]);

  const handleExportDepartment = useCallback((format) => {
    if (!filteredDeptStats || filteredDeptStats.length === 0) return;
    const activeCols = DEPT_REPORT_COLUMNS.filter((c) => visibleDeptCols[c.key]);
    const headers = activeCols.map((c) => c.label);
    const rows = filteredDeptStats.map((dept) => {
      const map = {
        department: dept.department || '-',
        total: dept.total ?? 0,
        evaluated: dept.evaluated ?? 0,
        pending: dept.pending ?? 0,
        avgScore: dept.avgScore ?? 0,
        progress: `${dept.progress ?? 0}%`,
      };
      return activeCols.map((c) => map[c.key]);
    });
    const filename = `Department_Report_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'pdf') {
      exportReportToPdf('Department-Wise Evaluation Report', headers, rows, filename);
    } else {
      exportReportToExcel(headers, rows, filename);
    }
  }, [filteredDeptStats, visibleDeptCols]);

  const examinerTotalCount = filteredExaminerStats.length;
  const examinerTotalPages = Math.max(1, Math.ceil(examinerTotalCount / examinerPageSize));
  const displayedExaminerStats = useMemo(() => {
    const start = (examinerPage - 1) * examinerPageSize;
    return filteredExaminerStats.slice(start, start + examinerPageSize);
  }, [filteredExaminerStats, examinerPage, examinerPageSize]);

  useEffect(() => {
    if (!loadingExaminer && examinerPage > examinerTotalPages) {
      setExaminerPage(examinerTotalPages);
    }
  }, [loadingExaminer, examinerPage, examinerTotalPages]);

  // ── Current Selected Project Object ────────────────────────────────────────
  const currentProject = useMemo(() => {
    return projects.find(p => String(p.projectId) === String(selectedProjectId)) || null;
  }, [projects, selectedProjectId]);

  // ── Aggregate Project Summary Metrics ──────────────────────────────────────
  const summaryStats = useMemo(() => {
    const activeRows = filteredPapers;
    if (!activeRows || activeRows.length === 0) {
      return {
        totalPapers: effectiveTotalCount,
        totalScripts: 0,
        evaluatedScripts: 0,
        allocatedScripts: 0,
        pendingScripts: 0,
        evaluatedPct: 0,
        sectionsConfiguredCount: 0,
        qpUploadedCount: 0,
        examinersAssignedCount: 0
      };
    }

    const totalScripts = activeRows.reduce((sum, p) => sum + (p.totalScripts || 0), 0);
    const evaluatedScripts = activeRows.reduce((sum, p) => sum + (p.completedScripts || 0), 0);
    const allocatedScripts = activeRows.reduce((sum, p) => sum + (p.allocatedScripts || 0), 0);
    const pendingScripts = activeRows.reduce((sum, p) => sum + (p.pendingScripts || 0), 0);
    const evaluatedPct = totalScripts > 0 ? Math.round((evaluatedScripts / totalScripts) * 100) : 0;
    const sectionsConfiguredCount = activeRows.filter(p => p.isSectionConfigured || p.isSectionsConfigured || p.batchId).length;
    const qpUploadedCount = activeRows.filter(p => !!p.questionPaperPdfUrl).length;
    const examinersAssignedCount = activeRows.filter(p => p.assignedExaminers && p.assignedExaminers.length > 0).length;

    return {
      totalPapers: effectiveTotalCount,
      totalScripts,
      evaluatedScripts,
      allocatedScripts,
      pendingScripts,
      evaluatedPct,
      sectionsConfiguredCount,
      qpUploadedCount,
      examinersAssignedCount
    };
  }, [filteredPapers, effectiveTotalCount]);

  // ── Sorting Toggle ─────────────────────────────────────────────────────────
  const handleSort = (field) => {
    if (sortField === field) {
      setSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
    setPage(1);
  };

  const renderSortIndicator = (field) => {
    if (sortField !== field) {
      return <ArrowUpDown size={11} className="text-gray-300 ml-1 inline shrink-0" />;
    }
    return sortOrder === 'asc' ? (
      <ArrowUp size={11} className="text-teal-600 ml-1 inline shrink-0" />
    ) : (
      <ArrowDown size={11} className="text-teal-600 ml-1 inline shrink-0" />
    );
  };

  const handleDeptSort = (field) => {
    if (deptSortField === field) {
      setDeptSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setDeptSortField(field);
      setDeptSortOrder('asc');
    }
  };

  const renderDeptSortIndicator = (field) => {
    if (deptSortField !== field) {
      return <ArrowUpDown size={11} className="text-gray-300 ml-1 inline shrink-0" />;
    }
    return deptSortOrder === 'asc' ? (
      <ArrowUp size={11} className="text-teal-600 ml-1 inline shrink-0" />
    ) : (
      <ArrowDown size={11} className="text-teal-600 ml-1 inline shrink-0" />
    );
  };

  const handleExaminerSort = (field) => {
    if (examinerSortField === field) {
      setExaminerSortOrder(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setExaminerSortField(field);
      setExaminerSortOrder('asc');
    }
  };

  const renderExaminerSortIndicator = (field) => {
    if (examinerSortField !== field) {
      return <ArrowUpDown size={11} className="text-gray-300 ml-1 inline shrink-0" />;
    }
    return examinerSortOrder === 'asc' ? (
      <ArrowUp size={11} className="text-teal-600 ml-1 inline shrink-0" />
    ) : (
      <ArrowDown size={11} className="text-teal-600 ml-1 inline shrink-0" />
    );
  };

  // ── PDF URL Formatter ──────────────────────────────────────────────────────
  const getPdfUrl = (rawUrl) => {
    if (!rawUrl) return '';
    if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
    const baseUrl = (import.meta.env.VITE_API_URL || '').replace('/api', '');
    return `${baseUrl}/${rawUrl.replace(/^\//, '')}`;
  };

  // ── Excel / PDF Export Function ────────────────────────────────────────────
  const handleExportProject = (format) => {
    if (!filteredPapers || filteredPapers.length === 0) return;
    const activeCols = PROJECT_REPORT_COLUMNS.filter((c) => visibleProjectCols[c.key]);
    const headers = activeCols.map((c) => c.label);

    const rows = filteredPapers.map((p, idx) => {
      const examiners = (p.assignedExaminers || []).map((e) => e.name || e.email || `Examiner #${e.id}`).join('; ') || '-';
      const evaluated = p.completedScripts || 0;
      const total = p.totalScripts || 0;
      const evalPct = total > 0 ? Math.round((evaluated / total) * 100) : 0;
      const map = {
        sno: (page - 1) * pageSize + idx + 1,
        paperCode: p.paperCode || '-',
        paperName: p.paperName || '-',
        subject: p.subjectName || (p.subjectNames?.length > 0 ? p.subjectNames.join(', ') : '-'),
        catchNo: p.catchNo || '-',
        maxMarksQs: `${p.maxMarks || 0}m / ${p.totalQuestions || 0} Qs`,
        sectionBatch: (p.isSectionConfigured || p.isSectionsConfigured || p.batchId) ? (p.batchId ? `Batch ${p.batchId}` : 'Configured') : 'Not Configured',
        questionPaper: p.questionPaperPdfUrl ? 'Uploaded' : 'No QP',
        totalScripts: total,
        evaluated: `${evaluated} (${evalPct}%)`,
        allocated: p.allocatedScripts || 0,
        pending: p.pendingScripts || 0,
        allottedExaminers: examiners,
      };
      return activeCols.map((c) => map[c.key]);
    });

    const filename = `${(currentProject?.projectName || 'Project').replace(/\s+/g, '_')}_Evaluation_Report_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'pdf') {
      exportReportToPdf(`${currentProject?.projectName || 'Project'} - Evaluation Report`, headers, rows, filename);
    } else {
      exportReportToExcel(headers, rows, filename);
    }
  };

  return (
    <div className="min-h-screen bg-transparent w-full max-w-full min-w-0 px-4 py-3 lg:px-8 lg:py-4">
      <div className="w-full max-w-full min-w-0 space-y-4">
        {/* ── TOP HEADER (OSM Portal Standard Card) ────────────────────────── */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 sm:p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        {/* Left: Identity Badge & Title */}
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-teal-50 border border-teal-100 flex items-center justify-center text-teal-700 shadow-xs shrink-0">
            <BarChart3 size={24} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg sm:text-xl font-black text-gray-900 tracking-tight">
                Reports & Analytics
              </h1>
              {reportType === 'archive-projects' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 text-amber-700 border border-amber-200">
                  <FolderArchive size={11} />
                  Archive Report
                </span>
              )}
              {reportType === 'active-projects' && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <FolderCheck size={11} />
                  Active Report
                </span>
              )}
            </div>
            <p className="text-xs text-gray-400 font-semibold truncate mt-0.5">
              Comprehensive evaluation metrics, paper configurations, and examiner allocations
            </p>
          </div>
        </div>

        {/* Right: Dropdown Controls */}
        <div className="flex items-center gap-3 w-full lg:w-auto shrink-0 justify-start lg:justify-end">
          {/* Report Type Dropdown */}
          <div className="relative">
            <select
              value={reportType}
              onChange={(e) => {
                setReportType(e.target.value);
                setPage(1);
                setSearch('');
              }}
              className="appearance-none bg-gray-50 hover:bg-gray-100 text-gray-800 text-xs font-bold pl-3 pr-8 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all cursor-pointer shadow-2xs"
            >
              <option value="active-projects">Active Projects Report</option>
              <option value="archive-projects">Archive Projects Report</option>
              <option value="department">Department Summary</option>
              <option value="examiner">Examiner Statistics</option>
            </select>
            <ChevronDown size={13} className="text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
      </div>

      {/* ── ARCHIVE & ACTIVE PROJECTS EVALUATION REPORT ──────────────────── */}
      {(reportType === 'archive-projects' || reportType === 'active-projects') && (
        <>
          {loadingProjects ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-12 text-center shadow-xs">
              <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
              <p className="text-xs font-bold text-gray-500">Loading project data...</p>
            </div>
          ) : projects.length === 0 ? (
            <div className="bg-white rounded-2xl border border-gray-100 p-12 text-center shadow-xs space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto border border-amber-100">
                <FolderArchive size={28} />
              </div>
              <h3 className="text-base font-black text-gray-800">
                {reportType === 'archive-projects' ? 'No Inactive Projects Found' : 'No Active Projects Found'}
              </h3>
              <p className="text-xs text-gray-400 max-w-md mx-auto">
                {reportType === 'archive-projects'
                  ? 'There are currently no archived or inactive projects to generate reports for.'
                  : 'There are currently no active projects found.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4 w-full max-w-full min-w-0">
              {/* ── PAPERS EVALUATION AUDIT TABLE CARD ────────────────────── */}
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden w-full max-w-full min-w-0">
                {/* Search & Action Bar */}
                <div className="p-4 border-b border-gray-100 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white">
                  {/* Left: Search input & Project Dropdown */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-wrap flex-1 min-w-0">
                    {/* Search input */}
                    <div className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-200 focus-within:ring-2 focus-within:ring-teal-500/20 focus-within:border-teal-500 transition-all w-full sm:w-72 shrink-0">
                      <Search size={14} className="text-gray-400 shrink-0" />
                      <input
                        type="text"
                        placeholder="Search paper code, name, subject, catch no..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full bg-transparent text-gray-800 placeholder-gray-400 font-semibold text-xs focus:outline-none"
                      />
                      {search && (
                        <button onClick={() => setSearch('')} className="text-gray-300 hover:text-gray-500">
                          <X size={13} />
                        </button>
                      )}
                    </div>

                    {/* Archive Project Selection Dropdown beside Search Bar */}
                    <div className="relative shrink-0">
                      <select
                        value={selectedProjectId}
                        onChange={(e) => {
                          setSelectedProjectId(e.target.value);
                          setPage(1);
                        }}
                        disabled={loadingProjects || projects.length === 0}
                        className="appearance-none bg-white hover:bg-gray-50 text-gray-800 text-xs font-bold pl-3 pr-8 py-2 rounded-xl border border-teal-200/90 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition-all cursor-pointer shadow-2xs max-w-[260px] truncate disabled:opacity-50 disabled:cursor-not-allowed"
                        title={reportType === 'archive-projects' ? 'Select Archive Project' : 'Select Active Project'}
                      >
                          {loadingProjects ? (
                            <option value="">Loading projects...</option>
                          ) : projects.length === 0 ? (
                            <option value="">
                              {reportType === 'archive-projects' ? 'No Inactive Projects' : 'No Active Projects'}
                            </option>
                          ) : (
                            <>
                              <option value="">-- Select Project --</option>
                              {projects.map((p) => (
                                <option key={p.projectId} value={p.projectId}>
                                  {p.projectName} {p.session?.sessionName ? `(${p.session.sessionName})` : ''}
                                </option>
                              ))}
                            </>
                          )}
                        </select>
                        <ChevronDown size={13} className="text-teal-700 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    </div>

                  {/* Right: Filters & Export */}
                  <div className="flex flex-wrap items-center gap-2">
                    {/* QP Filter */}
                    <select
                      value={qpFilter}
                      onChange={(e) => { setQpFilter(e.target.value); setPage(1); }}
                      className="bg-gray-50 text-gray-700 text-xs font-semibold px-2.5 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                      title="Filter by Question Paper status"
                    >
                      <option value="all">QP: All</option>
                      <option value="uploaded">QP: Uploaded</option>
                      <option value="missing">QP: Missing</option>
                    </select>

                    {/* Section Filter */}
                    <select
                      value={sectionFilter}
                      onChange={(e) => { setSectionFilter(e.target.value); setPage(1); }}
                      className="bg-gray-50 text-gray-700 text-xs font-semibold px-2.5 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                      title="Filter by Section configuration"
                    >
                      <option value="all">Sections: All</option>
                      <option value="configured">Sections: Configured</option>
                      <option value="missing">Sections: Missing</option>
                    </select>

                    {/* Examiner Filter */}
                    <select
                      value={examinerFilter}
                      onChange={(e) => { setExaminerFilter(e.target.value); setPage(1); }}
                      className="bg-gray-50 text-gray-700 text-xs font-semibold px-2.5 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-1 focus:ring-teal-500 cursor-pointer"
                      title="Filter by Examiner assignment"
                    >
                      <option value="all">Examiners: All</option>
                      <option value="assigned">Examiners: Allotted</option>
                      <option value="unassigned">Examiners: Not Allotted</option>
                    </select>

                    {/* Clear Column Filters */}
                    {(hasAnyPaperColFilter || qpFilter !== 'all' || sectionFilter !== 'all' || examinerFilter !== 'all' || search.trim() !== '') && (
                      <button
                        type="button"
                        onClick={clearAllPaperFilters}
                        className="flex items-center gap-1 px-2.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                        title="Clear all filters"
                      >
                        <X size={12} />
                        <span>Clear Filters</span>
                      </button>
                    )}

                    <ReportColumnSelector
                      columns={PROJECT_REPORT_COLUMNS}
                      visibleColumns={visibleProjectCols}
                      onToggle={toggleCol(setVisibleProjectCols)}
                      onReset={() => setVisibleProjectCols(buildAllVisible(PROJECT_REPORT_COLUMNS))}
                    />

                    {/* Export to Excel / PDF */}
                    <ReportExportDropdown
                      disabled={filteredPapers.length === 0}
                      onExportExcel={() => handleExportProject('excel')}
                      onExportPdf={() => handleExportProject('pdf')}
                    />

                    {/* Refresh */}
                    <button
                      onClick={fetchPapers}
                      className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-600 rounded-xl border border-gray-200 transition cursor-pointer"
                      title="Refresh Report"
                    >
                      <RotateCcw size={13} className={loadingPapers ? 'animate-spin' : ''} />
                    </button>
                  </div>
                </div>

                {/* ── TOP PAGINATION ── */}
                <TablePagination
                  page={page}
                  totalPages={effectiveTotalPages}
                  totalCount={effectiveTotalCount}
                  pageSize={pageSize}
                  setPage={setPage}
                  setPageSize={setPageSize}
                  position="top"
                />

                {/* Table Container */}
                <div className="w-full max-w-full overflow-x-auto whitespace-nowrap custom-scrollbar">
                  {loadingPapers ? (
                    <div className="p-16 text-center">
                      <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                      <p className="text-xs font-bold text-gray-500">Loading paper evaluation report...</p>
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black text-gray-500 uppercase tracking-wider select-none">
                          {visibleProjectCols.sno && <th className="py-3 px-3 w-12 min-w-[48px] max-w-[48px] text-center sticky left-0 z-20 bg-gray-50">#</th>}
                          {visibleProjectCols.paperCode && <th className="py-3 px-4 cursor-pointer hover:text-teal-700 sticky left-12 z-20 bg-gray-50 border-r border-gray-200/90 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)]" onClick={() => handleSort('paperCode')}>
                            <div className="inline-flex items-center">
                              <span>Paper Code</span>
                              {renderSortIndicator('paperCode')}
                              <ColumnFilter columnKey="paperCode" currentFilter={paperColFilters.paperCode} setFilter={setPaperColFilter} placeholder="Filter paper code..." title="Filter by Paper Code" />
                            </div>
                          </th>}
                          {visibleProjectCols.paperName && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleSort('paperName')}>
                            <div className="inline-flex items-center">
                              <span>Paper Name</span>
                              {renderSortIndicator('paperName')}
                              <ColumnFilter columnKey="paperName" currentFilter={paperColFilters.paperName} setFilter={setPaperColFilter} placeholder="Filter paper name..." title="Filter by Paper Name" />
                            </div>
                          </th>}
                          {visibleProjectCols.subject && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleSort('subjectName')}>
                            <div className="inline-flex items-center">
                              <span>Subject</span>
                              {renderSortIndicator('subjectName')}
                              <ColumnFilter columnKey="subjectName" currentFilter={paperColFilters.subjectName} setFilter={setPaperColFilter} placeholder="Filter subject..." title="Filter by Subject" />
                            </div>
                          </th>}
                          {visibleProjectCols.catchNo && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleSort('catchNo')}>
                            <div className="inline-flex items-center">
                              <span>Catch No</span>
                              {renderSortIndicator('catchNo')}
                              <ColumnFilter columnKey="catchNo" currentFilter={paperColFilters.catchNo} setFilter={setPaperColFilter} placeholder="Filter catch no..." title="Filter by Catch No" />
                            </div>
                          </th>}
                          {visibleProjectCols.maxMarksQs && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('maxMarks')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Max Marks / Qs</span>
                              {renderSortIndicator('maxMarks')}
                              <ColumnFilter columnKey="maxMarks" currentFilter={paperColFilters.maxMarks} setFilter={setPaperColFilter} placeholder="e.g. 100, >50, 25..." title="Filter by Max Marks or Questions" />
                            </div>
                          </th>}
                          {visibleProjectCols.sectionBatch && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('batchId')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Section Batch</span>
                              {renderSortIndicator('batchId')}
                              <ColumnFilter columnKey="sectionBatch" currentFilter={paperColFilters.sectionBatch} setFilter={setPaperColFilter} placeholder="Batch No, Configured, Not..." title="Filter by Section Batch" />
                            </div>
                          </th>}
                          {visibleProjectCols.questionPaper && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('qpStatus')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Question Paper</span>
                              {renderSortIndicator('qpStatus')}
                              <ColumnFilter
                                columnKey="qpStatus"
                                currentFilter={qpFilter === 'all' ? '' : qpFilter}
                                setFilter={(_, val) => { setQpFilter(val || 'all'); setPage(1); }}
                                options={[
                                  { value: 'uploaded', label: 'Uploaded (View PDF)' },
                                  { value: 'missing', label: 'No QP (Missing)' }
                                ]}
                                title="Filter by Question Paper"
                              />
                            </div>
                          </th>}
                          {visibleProjectCols.totalScripts && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('totalScripts')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Total Scripts</span>
                              {renderSortIndicator('totalScripts')}
                              <ColumnFilter columnKey="totalScripts" currentFilter={paperColFilters.totalScripts} setFilter={setPaperColFilter} placeholder="e.g. 50, >0, 10-50..." title="Filter by Total Scripts" />
                            </div>
                          </th>}
                          {visibleProjectCols.evaluated && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('completedScripts')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Evaluated</span>
                              {renderSortIndicator('completedScripts')}
                              <ColumnFilter columnKey="completedScripts" currentFilter={paperColFilters.completedScripts} setFilter={setPaperColFilter} placeholder="e.g. 10, >0, 100%..." title="Filter by Evaluated Scripts" align="right" />
                            </div>
                          </th>}
                          {visibleProjectCols.allocated && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('allocatedScripts')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Allocated</span>
                              {renderSortIndicator('allocatedScripts')}
                              <ColumnFilter columnKey="allocatedScripts" currentFilter={paperColFilters.allocatedScripts} setFilter={setPaperColFilter} placeholder="e.g. 5, >0..." title="Filter by Allocated Scripts" align="right" />
                            </div>
                          </th>}
                          {visibleProjectCols.pending && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('pendingScripts')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Pending</span>
                              {renderSortIndicator('pendingScripts')}
                              <ColumnFilter columnKey="pendingScripts" currentFilter={paperColFilters.pendingScripts} setFilter={setPaperColFilter} placeholder="e.g. 0, >0..." title="Filter by Pending Scripts" align="right" />
                            </div>
                          </th>}
                          {visibleProjectCols.allottedExaminers && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleSort('examiner')}>
                            <div className="inline-flex items-center justify-center">
                              <span>Allotted Examiners</span>
                              {renderSortIndicator('examiner')}
                              <ColumnFilter columnKey="examinerQuery" currentFilter={paperColFilters.examinerQuery} setFilter={setPaperColFilter} placeholder="Name, email, Not Allotted..." title="Filter by Allotted Examiners" align="right" />
                            </div>
                          </th>}
                          <th className="py-3 px-4 text-center sticky right-0 z-20 bg-gray-50 border-l border-gray-200/90 shadow-[-2px_0_6px_-2px_rgba(0,0,0,0.06)]">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white">
                        {displayedPapers.length === 0 ? (
                          <tr>
                            <td colSpan={14} className="p-12 text-center">
                              <p className="text-sm font-black text-gray-700">No papers found</p>
                              <p className="text-xs text-gray-400 mt-1">Try adjusting your search or column filter options</p>
                              {(hasAnyPaperColFilter || qpFilter !== 'all' || sectionFilter !== 'all' || examinerFilter !== 'all' || search.trim() !== '') && (
                                <button
                                  type="button"
                                  onClick={clearAllPaperFilters}
                                  className="mt-3 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 transition cursor-pointer"
                                >
                                  <X size={12} /> Clear All Filters
                                </button>
                              )}
                            </td>
                          </tr>
                        ) : (
                          displayedPapers.map((paper, idx) => {
                          const rowNum = (page - 1) * pageSize + idx + 1;
                          const isConfigured = paper.isSectionConfigured || paper.isSectionsConfigured || !!paper.batchId;
                          const hasQp = !!paper.questionPaperPdfUrl;
                          const evaluated = paper.completedScripts || 0;
                          const total = paper.totalScripts || 0;
                          const evalPct = total > 0 ? Math.round((evaluated / total) * 100) : 0;
                          const examiners = paper.assignedExaminers || [];

                          return (
                            <tr key={paper.paperId} className="group hover:bg-teal-50/40 transition-colors">
                              {/* Row Index */}
                              {visibleProjectCols.sno && <td className="py-3 px-3 w-12 min-w-[48px] max-w-[48px] text-center font-bold text-gray-400 sticky left-0 z-10 bg-white group-hover:bg-[#f2fbf9] transition-colors">
                                {rowNum}
                              </td>}

                              {/* Paper Code */}
                              {visibleProjectCols.paperCode && <td className="py-3 px-4 font-black text-gray-900 sticky left-12 z-10 bg-white group-hover:bg-[#f2fbf9] border-r border-gray-200/90 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)] transition-colors">
                                <span className="inline-block px-2 py-0.5 bg-gray-100 rounded text-gray-800 font-mono text-[11px] border border-gray-200">
                                  {paper.paperCode || '-'}
                                </span>
                              </td>}

                              {/* Paper Name */}
                              {visibleProjectCols.paperName && <td className="py-3 px-4 font-bold text-gray-800 max-w-[220px] truncate" title={paper.paperName}>
                                {paper.paperName || '-'}
                              </td>}

                              {/* Subject */}
                              {visibleProjectCols.subject && <td className="py-3 px-4 text-gray-600 font-semibold">
                                {paper.subjectName || (paper.subjectNames?.length > 0 ? paper.subjectNames.join(', ') : '-')}
                              </td>}

                              {/* Catch No */}
                              {visibleProjectCols.catchNo && <td className="py-3 px-4 font-mono text-gray-600 text-[11px]">
                                {paper.catchNo ? (
                                  <span className="px-1.5 py-0.5 bg-gray-50 border border-gray-200 rounded">
                                    {paper.catchNo}
                                  </span>
                                ) : (
                                  <span className="text-gray-300">-</span>
                                )}
                              </td>}

                              {/* Max Marks / Qs */}
                              {visibleProjectCols.maxMarksQs && <td className="py-3 px-4 text-center">
                                <span className="font-bold text-gray-900">{paper.maxMarks || 0}m</span>
                                <span className="text-[10px] text-gray-400 font-medium block">
                                  {paper.totalQuestions || 0} Questions
                                </span>
                              </td>}

                              {/* Section Batch Configured */}
                              {visibleProjectCols.sectionBatch && <td className="py-3 px-4 text-center">
                                {isConfigured ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    <Check size={10} className="stroke-[3]" />
                                    {paper.batchId ? `Batch ${paper.batchId}` : 'Configured'}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                    <AlertCircle size={10} />
                                    Not Configured
                                  </span>
                                )}
                              </td>}

                              {/* Question Paper (QP) */}
                              {visibleProjectCols.questionPaper && <td className="py-3 px-4 text-center">
                                {hasQp ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setQpModalUrl(getPdfUrl(paper.questionPaperPdfUrl));
                                      setQpModalPaper(paper);
                                    }}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300/80 transition-all cursor-pointer shadow-2xs"
                                    title="Preview Question Paper PDF"
                                  >
                                    <Eye size={11} className="text-emerald-700" />
                                    <span>VIEW PDF</span>
                                  </button>
                                ) : (
                                  <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-gray-50 text-gray-400 border border-gray-200">
                                    No QP
                                  </span>
                                )}
                              </td>}

                              {/* Total Scripts */}
                              {visibleProjectCols.totalScripts && <td className="py-3 px-4 text-center font-bold text-gray-800">
                                <span className="px-2 py-0.5 bg-gray-50 rounded-md border border-gray-200 text-gray-900 font-mono">
                                  {paper.totalScripts || 0}
                                </span>
                              </td>}

                              {/* Evaluated Scripts */}
                              {visibleProjectCols.evaluated && <td className="py-3 px-4 text-center">
                                <div className="inline-flex flex-col items-center">
                                  <span className={`font-black text-xs ${evalPct === 100 ? 'text-emerald-700' : 'text-gray-800'}`}>
                                    {evaluated} <span className="text-[10px] text-gray-400 font-semibold">({evalPct}%)</span>
                                  </span>
                                  <div className="w-14 bg-gray-100 rounded-full h-1.5 mt-1 overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all ${
                                        evalPct === 100 ? 'bg-emerald-500' : evalPct > 0 ? 'bg-teal-600' : 'bg-transparent'
                                      }`}
                                      style={{ width: `${evalPct}%` }}
                                    />
                                  </div>
                                </div>
                              </td>}

                              {/* Allocated Scripts */}
                              {visibleProjectCols.allocated && <td className="py-3 px-4 text-center font-semibold text-gray-700">
                                {paper.allocatedScripts || 0}
                              </td>}

                              {/* Pending Scripts */}
                              {visibleProjectCols.pending && <td className="py-3 px-4 text-center">
                                <span className={`inline-flex items-center gap-1 font-bold ${
                                  (paper.pendingScripts || 0) > 0 ? 'text-amber-700' : 'text-gray-400'
                                }`}>
                                  {(paper.pendingScripts || 0) > 0 && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                  )}
                                  {paper.pendingScripts || 0}
                                </span>
                              </td>}

                              {/* Allotted Examiners */}
                              {visibleProjectCols.allottedExaminers && <td className="py-3 px-4 text-center">
                                {examiners.length > 0 ? (
                                  <div className="inline-flex items-center gap-1 justify-center">
                                    <span className="px-2 py-0.5 bg-teal-50 text-teal-800 border border-teal-200 rounded text-[10.5px] font-bold max-w-[120px] truncate" title={examiners[0].name || examiners[0].email}>
                                      {examiners[0].name || examiners[0].email || `Examiner #${examiners[0].id}`}
                                    </span>
                                    {examiners.length > 1 && (
                                      <span
                                        className="px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded text-[10px] font-bold border border-gray-200 cursor-pointer hover:bg-gray-200"
                                        title={examiners.map(e => e.name || e.email).join(', ')}
                                      >
                                        +{examiners.length - 1}
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-gray-400 font-medium italic">
                                    Not Allotted
                                  </span>
                                )}
                              </td>}

                              {/* Standardized Actions Column */}
                              <td className="py-2.5 px-4 text-center whitespace-nowrap sticky right-0 z-10 bg-white group-hover:bg-[#f2fbf9] border-l border-gray-200/90 shadow-[-2px_0_6px_-2px_rgba(0,0,0,0.06)] transition-colors">
                                <div className="flex items-center justify-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setDetailPaper(paper)}
                                    className="p-2 bg-teal-50 hover:bg-teal-100 text-teal-700 rounded-xl border border-teal-100 transition cursor-pointer"
                                    title="View Full Paper Report Details"
                                  >
                                    <Eye size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                        )}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* ── BOTTOM PAGINATION ── */}
                <TablePagination
                  page={page}
                  totalPages={effectiveTotalPages}
                  totalCount={effectiveTotalCount}
                  pageSize={pageSize}
                  setPage={setPage}
                  setPageSize={setPageSize}
                  position="bottom"
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* ── DEPARTMENT PERFORMANCE REPORT ───────────────────────────────── */}
      {reportType === 'department' && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden w-full max-w-full min-w-0">
          <div className="p-4 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-sm font-black text-gray-900 uppercase tracking-wide">
                Department-Wise Evaluation Progress
              </h2>
              <p className="text-xs text-gray-400">Total scripts, evaluation status, and average marks across departments</p>
            </div>
            <div className="flex items-center gap-2">
              {hasAnyDeptColFilter && (
                <button
                  type="button"
                  onClick={() => { setDeptColFilters(INITIAL_DEPT_COL_FILTERS); setDeptPage(1); }}
                  className="flex items-center gap-1 px-2.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                  title="Clear all department column filters"
                >
                  <X size={12} />
                  <span>Clear Filters</span>
                </button>
              )}
              <ReportColumnSelector
                columns={DEPT_REPORT_COLUMNS}
                visibleColumns={visibleDeptCols}
                onToggle={toggleCol(setVisibleDeptCols)}
                onReset={() => setVisibleDeptCols(buildAllVisible(DEPT_REPORT_COLUMNS))}
              />
              <ReportExportDropdown
                disabled={filteredDeptStats.length === 0}
                onExportExcel={() => handleExportDepartment('excel')}
                onExportPdf={() => handleExportDepartment('pdf')}
              />
              <button
                onClick={fetchDeptStats}
                className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-600 rounded-xl border border-gray-200 transition cursor-pointer"
                title="Refresh Department Stats"
              >
                <RotateCcw size={13} className={loadingDept ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {!loadingDept && deptStats.length > 0 && (
            <TablePagination
              page={deptPage}
              totalPages={deptTotalPages}
              totalCount={deptTotalCount}
              pageSize={deptPageSize}
              setPage={setDeptPage}
              setPageSize={(size) => { setDeptPageSize(size); setDeptPage(1); }}
              position="top"
            />
          )}

          <div className="w-full max-w-full overflow-x-auto whitespace-nowrap custom-scrollbar">
            {loadingDept ? (
              <div className="p-16 text-center">
                <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                <p className="text-xs font-bold text-gray-500">Loading department statistics...</p>
              </div>
            ) : deptStats.length === 0 ? (
              <div className="p-16 text-center text-gray-400 text-xs">No department data available</div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black text-gray-500 uppercase tracking-wider select-none">
                    {visibleDeptCols.department && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleDeptSort('department')}>
                      <div className="inline-flex items-center">
                        <span>Department</span>
                        {renderDeptSortIndicator('department')}
                        <ColumnFilter columnKey="department" currentFilter={deptColFilters.department} setFilter={setDeptColFilter} placeholder="Filter department..." title="Filter by Department" />
                      </div>
                    </th>}
                    {visibleDeptCols.total && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleDeptSort('total')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Total Scripts</span>
                        {renderDeptSortIndicator('total')}
                        <ColumnFilter columnKey="total" currentFilter={deptColFilters.total} setFilter={setDeptColFilter} placeholder="e.g. 50, >0, 10-50..." title="Filter by Total Scripts" />
                      </div>
                    </th>}
                    {visibleDeptCols.evaluated && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleDeptSort('evaluated')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Evaluated</span>
                        {renderDeptSortIndicator('evaluated')}
                        <ColumnFilter columnKey="evaluated" currentFilter={deptColFilters.evaluated} setFilter={setDeptColFilter} placeholder="e.g. 10, >0..." title="Filter by Evaluated" />
                      </div>
                    </th>}
                    {visibleDeptCols.pending && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleDeptSort('pending')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Pending</span>
                        {renderDeptSortIndicator('pending')}
                        <ColumnFilter columnKey="pending" currentFilter={deptColFilters.pending} setFilter={setDeptColFilter} placeholder="e.g. 0, >0..." title="Filter by Pending" align="right" />
                      </div>
                    </th>}
                    {visibleDeptCols.avgScore && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleDeptSort('avgScore')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Avg Score</span>
                        {renderDeptSortIndicator('avgScore')}
                        <ColumnFilter columnKey="avgScore" currentFilter={deptColFilters.avgScore} setFilter={setDeptColFilter} placeholder="e.g. >50, 75%..." title="Filter by Avg Score" align="right" />
                      </div>
                    </th>}
                    {visibleDeptCols.progress && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleDeptSort('progress')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Progress</span>
                        {renderDeptSortIndicator('progress')}
                        <ColumnFilter columnKey="progress" currentFilter={deptColFilters.progress} setFilter={setDeptColFilter} placeholder="e.g. >50, 100%..." title="Filter by Progress" align="right" />
                      </div>
                    </th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {displayedDeptStats.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-12 text-center">
                        <p className="text-sm font-black text-gray-700">No matching departments found</p>
                        <button
                          type="button"
                          onClick={() => { setDeptColFilters(INITIAL_DEPT_COL_FILTERS); setDeptPage(1); }}
                          className="mt-3 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 transition cursor-pointer"
                        >
                          <X size={12} /> Clear Filters
                        </button>
                      </td>
                    </tr>
                  ) : (
                    displayedDeptStats.map((dept, index) => (
                      <tr key={index} className="hover:bg-teal-50/20 transition-colors">
                        {visibleDeptCols.department && <td className="py-3 px-4 font-bold text-gray-900">{dept.department}</td>}
                        {visibleDeptCols.total && <td className="py-3 px-4 text-center font-bold text-gray-700">{dept.total}</td>}
                        {visibleDeptCols.evaluated && <td className="py-3 px-4 text-center font-bold text-emerald-700">{dept.evaluated}</td>}
                        {visibleDeptCols.pending && <td className="py-3 px-4 text-center font-bold text-amber-700">{dept.pending}</td>}
                        {visibleDeptCols.avgScore && <td className="py-3 px-4 text-center font-bold text-gray-800">{dept.avgScore}%</td>}
                        {visibleDeptCols.progress && <td className="py-3 px-4 text-center">
                          <div className="inline-flex items-center gap-2">
                            <div className="w-24 bg-gray-100 rounded-full h-2 overflow-hidden">
                              <div className="bg-teal-600 h-full rounded-full" style={{ width: `${dept.progress}%` }} />
                            </div>
                            <span className="text-[10px] font-bold text-gray-600">{dept.progress}%</span>
                          </div>
                        </td>}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>

          {!loadingDept && deptStats.length > 0 && (
            <TablePagination
              page={deptPage}
              totalPages={deptTotalPages}
              totalCount={deptTotalCount}
              pageSize={deptPageSize}
              setPage={setDeptPage}
              setPageSize={(size) => { setDeptPageSize(size); setDeptPage(1); }}
              position="bottom"
            />
          )}
        </div>
      )}

      {/* ── EXAMINER PERFORMANCE REPORT ─────────────────────────────────── */}
      {reportType === 'examiner' && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden w-full max-w-full min-w-0">
          <div className="p-4 border-b border-gray-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-gray-900 uppercase tracking-wide">
                Examiner Evaluation Performance
              </h2>
              <p className="text-xs text-gray-400">
                Paper-code wise evaluated vs. pending status across projects and subjects
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* Project Filter */}
              <div className="relative">
                <select
                  value={examinerProjectFilter}
                  onChange={(e) => {
                    setExaminerProjectFilter(e.target.value);
                    setExaminerPage(1);
                  }}
                  className="appearance-none bg-gray-50 hover:bg-gray-100 text-gray-800 text-xs font-bold pl-3 pr-8 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition cursor-pointer max-w-[230px] truncate"
                  title="Filter by Project"
                >
                  <option value="">All Projects</option>
                  {examinerProjects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName}{p.session?.sessionName ? ` (${p.session.sessionName})` : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} className="text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              {/* Subject Filter */}
              <div className="relative">
                <select
                  value={examinerSubjectFilter}
                  onChange={(e) => {
                    setExaminerSubjectFilter(e.target.value);
                    setExaminerPage(1);
                  }}
                  className="appearance-none bg-gray-50 hover:bg-gray-100 text-gray-800 text-xs font-bold pl-3 pr-8 py-2 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 transition cursor-pointer max-w-[220px] truncate"
                  title="Filter by Subject"
                >
                  <option value="">All Subjects</option>
                  {examinerSubjects.map((s) => (
                    <option key={s.subjectId} value={s.subjectId}>
                      {s.subName}{s.subCode ? ` (${s.subCode})` : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown size={13} className="text-gray-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              {(hasAnyExaminerColFilter || examinerProjectFilter || examinerSubjectFilter) && (
                <button
                  type="button"
                  onClick={clearAllExaminerFilters}
                  className="flex items-center gap-1 px-2.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                  title="Clear all examiner filters"
                >
                  <X size={12} />
                  <span>Clear Filters</span>
                </button>
              )}

              <ReportColumnSelector
                columns={EXAMINER_REPORT_COLUMNS}
                visibleColumns={visibleExaminerCols}
                onToggle={toggleCol(setVisibleExaminerCols)}
                onReset={() => setVisibleExaminerCols(buildAllVisible(EXAMINER_REPORT_COLUMNS))}
              />

              <ReportExportDropdown
                disabled={filteredExaminerStats.length === 0}
                onExportExcel={() => handleExportExaminer('excel')}
                onExportPdf={() => handleExportExaminer('pdf')}
              />

              <button
                onClick={fetchExaminerStats}
                className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-600 rounded-xl border border-gray-200 transition cursor-pointer"
                title="Refresh Examiner Stats"
              >
                <RotateCcw size={13} className={loadingExaminer ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {!loadingExaminer && examinerStats.length > 0 && (
            <TablePagination
              page={examinerPage}
              totalPages={examinerTotalPages}
              totalCount={examinerTotalCount}
              pageSize={examinerPageSize}
              setPage={setExaminerPage}
              setPageSize={(size) => { setExaminerPageSize(size); setExaminerPage(1); }}
              position="top"
            />
          )}

          <div className="w-full max-w-full overflow-x-auto whitespace-nowrap custom-scrollbar">
            {loadingExaminer ? (
              <div className="p-16 text-center">
                <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
                <p className="text-xs font-bold text-gray-500">Loading examiner performance data...</p>
              </div>
            ) : examinerStats.length === 0 ? (
              <div className="p-16 text-center space-y-2">
                <p className="text-sm font-black text-gray-700">No examiner performance data found</p>
                <p className="text-xs text-gray-400">
                  {(examinerProjectFilter || examinerSubjectFilter)
                    ? 'Try selecting a different project or subject filter'
                    : 'No examiner assignments or markings recorded yet'}
                </p>
                {(examinerProjectFilter || examinerSubjectFilter) && (
                  <button
                    type="button"
                    onClick={clearAllExaminerFilters}
                    className="mt-2 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 transition cursor-pointer"
                  >
                    <X size={12} /> Clear Filters
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-black text-gray-500 uppercase tracking-wider select-none">
                    {visibleExaminerCols.examiner && <th className="py-3 px-4 cursor-pointer hover:text-teal-700 sticky left-0 z-20 bg-gray-50 border-r border-gray-200/90 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)]" onClick={() => handleExaminerSort('examiner')}>
                      <div className="inline-flex items-center">
                        <span>Examiner Name</span>
                        {renderExaminerSortIndicator('examiner')}
                        <ColumnFilter columnKey="examiner" currentFilter={examinerColFilters.examiner} setFilter={setExaminerColFilter} placeholder="Filter examiner name..." title="Filter by Examiner Name" />
                      </div>
                    </th>}
                    {visibleExaminerCols.email && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('email')}>
                      <div className="inline-flex items-center">
                        <span>Email</span>
                        {renderExaminerSortIndicator('email')}
                        <ColumnFilter columnKey="email" currentFilter={examinerColFilters.email} setFilter={setExaminerColFilter} placeholder="Filter email..." title="Filter by Email" />
                      </div>
                    </th>}
                    {visibleExaminerCols.paperCode && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('paperCode')}>
                      <div className="inline-flex items-center">
                        <span>Paper Code</span>
                        {renderExaminerSortIndicator('paperCode')}
                        <ColumnFilter columnKey="paperCode" currentFilter={examinerColFilters.paperCode} setFilter={setExaminerColFilter} placeholder="Filter paper code..." title="Filter by Paper Code" />
                      </div>
                    </th>}
                    {visibleExaminerCols.paperName && <th className="py-3 px-4 cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('paperName')}>
                      <div className="inline-flex items-center">
                        <span>Paper Name</span>
                        {renderExaminerSortIndicator('paperName')}
                        <ColumnFilter columnKey="paperName" currentFilter={examinerColFilters.paperName} setFilter={setExaminerColFilter} placeholder="Filter paper name..." title="Filter by Paper Name" />
                      </div>
                    </th>}
                    {visibleExaminerCols.allocated && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('allocated')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Allocated</span>
                        {renderExaminerSortIndicator('allocated')}
                        <ColumnFilter columnKey="allocated" currentFilter={examinerColFilters.allocated} setFilter={setExaminerColFilter} placeholder="e.g. 10, >0..." title="Filter by Allocated Scripts" />
                      </div>
                    </th>}
                    {visibleExaminerCols.evaluated && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('evaluated')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Evaluated</span>
                        {renderExaminerSortIndicator('evaluated')}
                        <ColumnFilter columnKey="evaluated" currentFilter={examinerColFilters.evaluated} setFilter={setExaminerColFilter} placeholder="e.g. 5, >0..." title="Filter by Evaluated Scripts" />
                      </div>
                    </th>}
                    {visibleExaminerCols.notEvaluated && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('notEvaluated')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Not Evaluated</span>
                        {renderExaminerSortIndicator('notEvaluated')}
                        <ColumnFilter columnKey="notEvaluated" currentFilter={examinerColFilters.notEvaluated} setFilter={setExaminerColFilter} placeholder="e.g. 0, >0..." title="Filter by Not Evaluated Scripts" align="right" />
                      </div>
                    </th>}
                    {visibleExaminerCols.status && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('status')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Status</span>
                        {renderExaminerSortIndicator('status')}
                        <ColumnFilter
                          columnKey="status"
                          currentFilter={examinerColFilters.status}
                          setFilter={setExaminerColFilter}
                          options={['Completed', 'In Progress', 'Pending', 'No Scripts', 'Unassigned']}
                          title="Filter by Status"
                          align="right"
                        />
                      </div>
                    </th>}
                    {visibleExaminerCols.avgMarks && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('avgMarks')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Avg Marks</span>
                        {renderExaminerSortIndicator('avgMarks')}
                        <ColumnFilter columnKey="avgMarks" currentFilter={examinerColFilters.avgMarks} setFilter={setExaminerColFilter} placeholder="e.g. >50, 0-100..." title="Filter by Avg Marks" align="right" />
                      </div>
                    </th>}
                    {visibleExaminerCols.accuracy && <th className="py-3 px-4 text-center cursor-pointer hover:text-teal-700" onClick={() => handleExaminerSort('accuracy')}>
                      <div className="inline-flex items-center justify-center">
                        <span>Accuracy</span>
                        {renderExaminerSortIndicator('accuracy')}
                        <ColumnFilter columnKey="accuracy" currentFilter={examinerColFilters.accuracy} setFilter={setExaminerColFilter} placeholder="e.g. >90, 95%, N/A..." title="Filter by Accuracy" align="right" />
                      </div>
                    </th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {displayedExaminerStats.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="p-12 text-center">
                        <p className="text-sm font-black text-gray-700">No matching examiners found</p>
                        <button
                          type="button"
                          onClick={clearAllExaminerFilters}
                          className="mt-3 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 transition cursor-pointer"
                        >
                          <X size={12} /> Clear Filters
                        </button>
                      </td>
                    </tr>
                  ) : (
                    displayedExaminerStats.map((ex, index) => {
                      const evaluatedVal = ex.evaluated ?? ex.scriptsEvaluated ?? 0;
                      const allocatedVal = ex.allocated ?? evaluatedVal;
                      const notEvaluatedVal = ex.notEvaluated ?? Math.max(0, allocatedVal - evaluatedVal);
                      const evalPct = allocatedVal > 0 ? Math.round((evaluatedVal / allocatedVal) * 100) : 0;
                      const statusVal = ex.status || (allocatedVal === 0 ? 'Unassigned' : notEvaluatedVal === 0 ? 'Completed' : evaluatedVal > 0 ? 'In Progress' : 'Pending');

                      const statusStyles =
                        statusVal === 'Completed'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : statusVal === 'In Progress'
                            ? 'bg-teal-50 text-teal-700 border-teal-200'
                            : statusVal === 'Pending'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-gray-50 text-gray-500 border-gray-200';

                      return (
                        <tr key={index} className="group hover:bg-teal-50/40 transition-colors">
                          {visibleExaminerCols.examiner && <td className="py-3 px-4 font-bold text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-[#f2fbf9] border-r border-gray-200/90 shadow-[2px_0_6px_-2px_rgba(0,0,0,0.06)] transition-colors">
                            {ex.examiner}
                          </td>}
                          {visibleExaminerCols.email && <td className="py-3 px-4 text-gray-500 font-mono text-[11px]">{ex.email || '-'}</td>}
                          {visibleExaminerCols.paperCode && <td className="py-3 px-4 font-black text-gray-900">
                            {ex.paperCode && ex.paperCode !== '-' ? (
                              <span className="inline-block px-2 py-0.5 bg-gray-100 rounded text-gray-800 font-mono text-[11px] border border-gray-200">
                                {ex.paperCode}
                              </span>
                            ) : (
                              <span className="text-gray-300">-</span>
                            )}
                          </td>}
                          {visibleExaminerCols.paperName && <td className="py-3 px-4 text-gray-700 font-semibold max-w-[200px] truncate" title={ex.paperName}>
                            {ex.paperName || '-'}
                          </td>}
                          {visibleExaminerCols.allocated && <td className="py-3 px-4 text-center font-bold text-gray-800">{allocatedVal}</td>}
                          {visibleExaminerCols.evaluated && <td className="py-3 px-4 text-center font-bold text-emerald-700">{evaluatedVal}</td>}
                          {visibleExaminerCols.notEvaluated && <td className="py-3 px-4 text-center">
                            <span className={`font-bold ${notEvaluatedVal > 0 ? 'text-amber-700' : 'text-gray-400'}`}>
                              {notEvaluatedVal}
                            </span>
                          </td>}
                          {visibleExaminerCols.status && <td className="py-3 px-4 text-center">
                            <div className="inline-flex flex-col items-center gap-1">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusStyles}`}>
                                {statusVal} {allocatedVal > 0 ? `(${evaluatedVal}/${allocatedVal})` : ''}
                              </span>
                              {allocatedVal > 0 && (
                                <div className="w-20 bg-gray-100 rounded-full h-1.5 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      evalPct === 100 ? 'bg-emerald-500' : evalPct > 0 ? 'bg-teal-600' : 'bg-transparent'
                                    }`}
                                    style={{ width: `${evalPct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                          </td>}
                          {visibleExaminerCols.avgMarks && <td className="py-3 px-4 text-center font-bold text-gray-800">{ex.avgMarks ?? 0}</td>}
                          {visibleExaminerCols.accuracy && <td className="py-3 px-4 text-center font-bold text-emerald-700">{ex.accuracy || 'N/A'}</td>}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>

          {!loadingExaminer && examinerStats.length > 0 && (
            <TablePagination
              page={examinerPage}
              totalPages={examinerTotalPages}
              totalCount={examinerTotalCount}
              pageSize={examinerPageSize}
              setPage={setExaminerPage}
              setPageSize={(size) => { setExaminerPageSize(size); setExaminerPage(1); }}
              position="bottom"
            />
          )}
        </div>
      )}

      {/* ── PAPER DETAILS MODAL ─────────────────────────────────────────── */}
      {detailPaper && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-xl border border-gray-100 max-w-xl w-full p-6 space-y-5 animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-4 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center font-black">
                  <FileText size={20} />
                </div>
                <div>
                  <h3 className="text-base font-black text-gray-900">
                    {detailPaper.paperName || 'Paper Details'}
                  </h3>
                  <p className="text-xs font-mono text-gray-400 mt-0.5">
                    {detailPaper.paperCode} • Catch No: {detailPaper.catchNo || 'None'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setDetailPaper(null)}
                className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body: Stats Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                <span className="text-[10px] font-bold text-gray-400 uppercase">Total Scripts</span>
                <p className="text-lg font-black text-gray-800 mt-1">{detailPaper.totalScripts || 0}</p>
              </div>
              <div className="bg-emerald-50 p-3 rounded-xl border border-emerald-100">
                <span className="text-[10px] font-bold text-emerald-700 uppercase">Evaluated</span>
                <p className="text-lg font-black text-emerald-800 mt-1">{detailPaper.completedScripts || 0}</p>
              </div>
              <div className="bg-teal-50 p-3 rounded-xl border border-teal-100">
                <span className="text-[10px] font-bold text-teal-700 uppercase">Allocated</span>
                <p className="text-lg font-black text-teal-800 mt-1">{detailPaper.allocatedScripts || 0}</p>
              </div>
              <div className="bg-amber-50 p-3 rounded-xl border border-amber-100">
                <span className="text-[10px] font-bold text-amber-700 uppercase">Pending</span>
                <p className="text-lg font-black text-amber-800 mt-1">{detailPaper.pendingScripts || 0}</p>
              </div>
            </div>

            {/* Config & QP Info */}
            <div className="space-y-2 bg-gray-50/70 p-4 rounded-xl border border-gray-100 text-xs">
              <div className="flex justify-between py-1 border-b border-gray-200/60">
                <span className="font-bold text-gray-500">Subject:</span>
                <span className="font-semibold text-gray-800">{detailPaper.subjectName || '-'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-gray-200/60">
                <span className="font-bold text-gray-500">Questions & Marks:</span>
                <span className="font-semibold text-gray-800">{detailPaper.totalQuestions} Questions • {detailPaper.maxMarks} Max Marks</span>
              </div>
              <div className="flex justify-between py-1 border-b border-gray-200/60">
                <span className="font-bold text-gray-500">Section Batch Configured:</span>
                <span className={`font-bold ${detailPaper.isSectionConfigured || detailPaper.batchId ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {detailPaper.isSectionConfigured || detailPaper.batchId ? `Configured (Batch ${detailPaper.batchId || 1})` : 'Not Configured'}
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="font-bold text-gray-500">Question Paper PDF:</span>
                {detailPaper.questionPaperPdfUrl ? (
                  <a
                    href={getPdfUrl(detailPaper.questionPaperPdfUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-teal-700 hover:text-teal-800 underline"
                  >
                    Open PDF <ExternalLink size={11} />
                  </a>
                ) : (
                  <span className="text-gray-400 font-semibold">Not Uploaded</span>
                )}
              </div>
            </div>

            {/* Assigned Examiners */}
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-2">
                Allotted Examiners ({detailPaper.assignedExaminers?.length || 0})
              </p>
              {detailPaper.assignedExaminers && detailPaper.assignedExaminers.length > 0 ? (
                <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scrollbar">
                  {detailPaper.assignedExaminers.map((ex, i) => (
                    <div key={i} className="flex items-center justify-between p-2 rounded-lg bg-teal-50/50 border border-teal-100 text-xs">
                      <span className="font-bold text-teal-900">{ex.name || `Examiner #${ex.id}`}</span>
                      <span className="text-gray-500 font-mono text-[11px]">{ex.email || ''}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-gray-400 italic">No examiners allotted to this paper yet.</p>
              )}
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-gray-100 flex justify-end">
              <button
                onClick={() => setDetailPaper(null)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-xl text-xs transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── QUESTION PAPER PDF VIEWER MODAL ─────────────────────────────── */}
      {qpModalUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl border border-gray-100 max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between bg-white shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                  <FileText size={16} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">
                    Question Paper: {qpModalPaper?.paperName || 'PDF Viewer'}
                  </h3>
                  <p className="text-[11px] text-gray-400 font-mono">{qpModalPaper?.paperCode}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={qpModalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-50 text-teal-700 hover:bg-teal-100 border border-teal-200 transition"
                  title="Open in new window"
                >
                  <ExternalLink size={12} />
                  <span>Open Tab</span>
                </a>
                <button
                  onClick={() => { setQpModalUrl(null); setQpModalPaper(null); }}
                  className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Modal Body: Embedded PDF */}
            <div className="flex-1 bg-gray-100 relative">
              <iframe
                src={qpModalUrl}
                className="w-full h-full border-none"
                title="Question Paper Preview"
              />
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
