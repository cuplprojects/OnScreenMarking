import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useSearchParams, useNavigate } from 'react-router-dom';
import {
  Building2, BookOpen, Calendar, School,
  GraduationCap, FileText, ChevronDown, Loader2, Plus, Search, X, Layers, ClipboardList, Download, Upload
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useConfigHeader } from '../context/ConfigHeaderContext';
import apiCall from '../services/api';
import universityService from '../services/universityService';
import { setContextId, useContextId } from '../utils/urlContext';

/** Map pathname → section id */
export const SECTION_MAP = {
  '/admin/departments': 'departments',
  '/departments':       'departments',
  '/admin/courses':     'courses',
  '/courses':           'courses',
  '/admin/subjects':    'subjects',
  '/subjects':          'subjects',
  '/admin/sessions':    'sessions',
  '/sessions':          'sessions',
  '/admin/master-papers': 'master-papers',
  '/master-papers':       'master-papers',
  '/admin/papers':      'master-papers',
  '/papers':            'master-papers',
  '/admin/section-masters': 'section-masters',
  '/section-masters':       'section-masters',
  '/admin/question-types':  'question-types',
  '/question-types':        'question-types',
  '/admin/projects': 'projects',
  '/projects': 'projects',
};

export const SECTIONS = [
  { id: 'sessions',        label: 'Sessions',        icon: Calendar },
  { id: 'projects',        label: 'Projects',        icon: ClipboardList },
  { id: 'subjects',        label: 'Subjects',        icon: BookOpen },
  { id: 'question-types',  label: 'Question Types',  icon: Layers },
  { id: 'section-masters', label: 'Sections',        icon: Layers },
  { id: 'master-papers',   label: 'Papers',          icon: FileText },
  { id: 'courses',         label: 'Courses',         icon: GraduationCap },
  { id: 'departments',     label: 'Departments',     icon: Building2 },
];

/**
 * Clean top identity header for University Config (like ProjectConfigHeader)
 */
export default function UniversityConfigHeader() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { userType, universityId: userUniversityId } = useAuth();
  const { headerExtras } = useConfigHeader();

  // Coordinators have a fixed university; admins use context/sessionStorage
  const storedUniversityId = useContextId('universityId');
  const urlUniversityId =
    userType === 'coordinator'
      ? String(userUniversityId)
      : storedUniversityId || '';

  // ── University dropdown state ──────────────────────────────────────────
  const [universities, setUniversities]   = useState([]);
  const [activeUni, setActiveUni]         = useState(null);
  const [uniStats, setUniStats]           = useState(null);
  const [searchQuery, setSearchQuery]     = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedId, setSelectedId]       = useState(urlUniversityId);
  const [loadingUnis, setLoadingUnis]     = useState(false);
  const [uniOpen, setUniOpen]             = useState(false);
  const [hasMore, setHasMore]             = useState(false);
  const [skip, setSkip]                   = useState(0);
  const debounceTimerRef                  = useRef(null);
  const uniRef                            = useRef(null);

  const currentSection = SECTION_MAP[location.pathname] || 'sessions';

  // Sync selectedId when URL param changes, but NOT if on papers page
  useEffect(() => {
    const isPapersPage = location.pathname.includes('/papers');
    if (urlUniversityId && !isPapersPage) {
      setSelectedId(urlUniversityId);
    }
  }, [urlUniversityId, location.pathname]);

  // Load university details and stats whenever selectedId changes
  useEffect(() => {
    if (!selectedId) {
      setActiveUni(null);
      setUniStats(null);
      return;
    }

    const found = universities.find(u => String(u.universityId) === String(selectedId));
    if (found) {
      setActiveUni(found);
    } else {
      universityService.getUniversityById(selectedId)
        .then(u => {
          if (u) setActiveUni(u);
        })
        .catch(err => console.error('Failed to fetch university details:', err));
    }

    apiCall(`/stats/counts?universityId=${selectedId}`)
      .then(counts => {
        if (counts) setUniStats(counts);
      })
      .catch(err => console.error('Failed to fetch university stats:', err));
  }, [selectedId, universities]);

  // Close university dropdown on outside click
  useEffect(() => {
    const close = (e) => {
      if (uniRef.current && !uniRef.current.contains(e.target)) setUniOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  // Debounce search query
  useEffect(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);

    debounceTimerRef.current = setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setSkip(0);
    }, 2000);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [searchQuery]);

  // Fetch universities
  useEffect(() => {
    if (debouncedQuery.length === 0 && skip === 0) {
      fetchUniversitiesWithSearch();
      return;
    }

    if (debouncedQuery.length > 0 || skip > 0) {
      fetchUniversitiesWithSearch();
    }
  }, [debouncedQuery, skip]);

  useEffect(() => {
    if (uniOpen && universities.length === 0 && searchQuery.length === 0) {
      fetchUniversitiesWithSearch();
    }
  }, [uniOpen]);

  const fetchUniversitiesWithSearch = async () => {
    try {
      setLoadingUnis(true);
      const data = await universityService.searchUniversities(debouncedQuery, skip, 10);
      
      if (skip === 0) {
        setUniversities(data.items || []);
      } else {
        setUniversities(prev => [...prev, ...(data.items || [])]);
      }
      
      setHasMore(data.hasMore || false);
    } catch (err) {
      console.error('Failed to search universities:', err);
    } finally {
      setLoadingUnis(false);
    }
  };

  const handleSearchChange = (e) => {
    setSearchQuery(e.target.value);
    setSkip(0);
  };

  const handleShowMore = () => {
    setSkip(prev => prev + 10);
  };

  const handleSelectUniversity = (uni) => {
    const newId = String(uni.universityId);
    setSelectedId(newId);
    setActiveUni(uni);
    setUniOpen(false);
    setSearchQuery('');
    setSkip(0);
    
    setContextId('universityId', newId);
    navigate(location.pathname, { replace: true });
  };

  const currentUni = activeUni || universities.find(u => String(u.universityId) === selectedId);

  const getSectionInfo = () => {
    const pageCount = headerExtras?.count ?? headerExtras?.totalCount;
    let count = pageCount;
    let unit = 'Items';

    switch (currentSection) {
      case 'departments':
        if (count === undefined || count === null) count = uniStats?.departments ?? currentUni?.departments?.length ?? 0;
        unit = 'Depts';
        break;
      case 'courses':
        if (count === undefined || count === null) count = uniStats?.courses ?? 0;
        unit = 'Courses';
        break;
      case 'subjects':
        if (count === undefined || count === null) count = uniStats?.subjects ?? 0;
        unit = 'Subjects';
        break;
      case 'sessions':
        if (count === undefined || count === null) count = uniStats?.sessions ?? 0;
        unit = 'Sessions';
        break;
      case 'projects':
        if (count === undefined || count === null) count = uniStats?.projects?.length ?? currentUni?.projects?.length ?? 0;
        unit = 'Projects';
        break;
      case 'master-papers':
        if (count === undefined || count === null) count = uniStats?.papers ?? 0;
        unit = 'Papers';
        break;
      case 'section-masters':
        if (count === undefined || count === null) count = uniStats?.sectionMasters ?? 0;
        unit = 'Sections';
        break;
      case 'question-types':
        if (count === undefined || count === null) count = 0;
        unit = 'Types';
        break;
      default:
        if (count === undefined || count === null) count = uniStats?.departments ?? currentUni?.departments?.length ?? 0;
        unit = 'Depts';
        break;
    }

    return `${count} ${unit}`;
  };

  const initials = (name) =>
    name ? name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase() : '?';

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm mb-4 select-none">
      <div className="flex items-center justify-between gap-4 px-5 py-3.5">
        {/* Left: University Avatar + Dropdown */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-teal-700 rounded-xl flex items-center justify-center text-white shrink-0 text-sm font-bold shadow-sm">
            {currentUni ? initials(currentUni.universityName) : <School size={15} />}
          </div>

          <div className="relative" ref={uniRef}>
            <button
              onClick={() => userType !== 'coordinator' && setUniOpen(o => !o)}
              disabled={userType === 'coordinator'}
              className={`flex items-center gap-2 ${userType === 'coordinator' ? 'cursor-default' : 'cursor-pointer'}`}
            >
              <div className="text-left">
                <p className="text-sm font-black text-gray-900 leading-tight truncate max-w-[280px]">
                  {currentUni ? currentUni.universityName : 'Select a university'}
                </p>
                <p className="text-[11px] text-gray-500 mt-0.5 font-medium flex items-center gap-2">
                  {currentUni ? (
                    <>
                      <span>{getSectionInfo()}</span>
                      <span className={`font-bold ${currentUni.isActive ? 'text-emerald-600' : 'text-red-500'}`}>
                        ● {currentUni.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </>
                  ) : (
                    'Click to choose'
                  )}
                </p>
              </div>
              {userType !== 'coordinator' && (
                <ChevronDown
                  size={14}
                  className={`text-gray-400 shrink-0 transition-transform duration-200 ${uniOpen ? 'rotate-180' : ''}`}
                />
              )}
            </button>

            {/* University dropdown panel */}
            {uniOpen && (
              <div className="absolute left-0 top-full mt-2 w-72 bg-white border border-gray-100 rounded-xl shadow-xl z-50 overflow-hidden">
                <div className="px-3 py-2 border-b border-gray-50">
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Search Universities</p>
                  <div className="bg-gray-50 px-2 py-1.5 rounded-lg border border-gray-100 focus-within:ring-2 focus-within:ring-teal-500/20 transition-all flex items-center gap-2">
                    <Search size={12} className="text-gray-400 shrink-0" />
                    <input
                      type="text"
                      placeholder="Search universities…"
                      value={searchQuery}
                      onChange={handleSearchChange}
                      className="w-full bg-transparent text-gray-800 placeholder-gray-400 font-semibold text-[11px] focus:outline-none"
                      autoFocus
                    />
                    {searchQuery && (
                      <button
                        onClick={() => { setSearchQuery(''); setSkip(0); }}
                        className="text-gray-300 hover:text-gray-500 transition shrink-0"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
                <div className={`overflow-y-auto ${universities.length > 5 ? 'max-h-96' : 'max-h-56'}`}>
                  {loadingUnis && (debouncedQuery.length > 0 || (debouncedQuery.length === 0 && universities.length === 0)) ? (
                    <div className="px-4 py-4 text-center"><Loader2 size={16} className="animate-spin inline text-gray-400" /></div>
                  ) : universities.length === 0 ? (
                    <div className="px-4 py-6 text-center text-gray-400 text-xs">No universities found</div>
                  ) : (
                    universities.map((uni) => {
                      const isSel = String(uni.universityId) === selectedId;
                      return (
                        <button
                          key={uni.universityId}
                          onClick={() => handleSelectUniversity(uni)}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 transition-all text-left ${
                            isSel ? 'bg-teal-50 text-teal-700' : 'text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          <div className={`w-7 h-7 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0 ${
                            isSel ? 'bg-teal-700 text-white' : 'bg-gray-100 text-gray-600'
                          }`}>
                            {initials(uni.universityName)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className={`text-[12px] font-semibold truncate ${isSel ? 'text-teal-700' : 'text-gray-800'}`}>
                              {uni.universityName}
                            </p>
                            <p className="text-[10px] text-gray-400">{uni.isActive ? '● Active' : '● Inactive'}</p>
                          </div>
                          {isSel && <span className="w-1.5 h-1.5 rounded-full bg-teal-600 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                  {hasMore && universities.length > 0 && (
                    <button
                      onClick={handleShowMore}
                      disabled={loadingUnis}
                      className="w-full px-3 py-2.5 text-center text-[11px] font-semibold text-teal-700 hover:bg-teal-50 transition border-t border-gray-50 disabled:opacity-50"
                    >
                      {loadingUnis ? <Loader2 size={12} className="animate-spin inline" /> : 'Show More'}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Tab navigator toolbar attached to the top of the table card
 * (Identical to PapersManagement papers & sections tab bar)
 */
export function UniversityConfigTabBar() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { userType, universityId: userUniversityId, hasPermission } = useAuth();
  const { headerExtras } = useConfigHeader();

  const selectedId =
    userType === 'coordinator'
      ? String(userUniversityId)
      : searchParams.get('universityId') || '';

  const currentSection = SECTION_MAP[location.pathname] || 'sessions';

  const handleSelectSection = (section) => {
    const basePath =
      userType === 'admin'
        ? `/admin/${section.id}`
        : `/${section.id}`;
    navigate(basePath);
  };

  const allowedSections = SECTIONS.filter(s => {
    if (!hasPermission) return true;
    switch (s.id) {
      case 'departments': return hasPermission('READ_DEPARTMENT');
      case 'courses': return hasPermission('READ_COURSE');
      case 'subjects': return hasPermission('READ_SUBJECT');
      case 'master-papers': return hasPermission('READ_PAPER');
      case 'sessions': return hasPermission('READ_SESSION') || hasPermission('READ_PROJECT');
      case 'section-masters': return hasPermission('MANAGE_SECTIONS');
      case 'question-types': return hasPermission('MANAGE_QUESTIONS');
      case 'projects': return hasPermission('READ_PROJECT');
      default: return true;
    }
  });

  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between border-b border-gray-100 bg-white">
      {/* LEFT: Section Tabs */}
      <div className="flex items-stretch h-full shrink-0 overflow-x-auto scrollbar-none">
        {allowedSections.map((section) => {
          const Icon = section.icon;
          const isActive = section.id === currentSection;
          return (
            <button
              key={section.id}
              onClick={() => handleSelectSection(section)}
              className={`flex items-center gap-2 px-5 py-4 text-xs font-extrabold tracking-wide border-b-2 transition-all duration-150 whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'border-teal-600 text-teal-700 bg-teal-50/50'
                  : 'border-transparent text-gray-500 hover:text-gray-800 hover:bg-gray-50'
              }`}
            >
              <Icon
                size={14}
                className={isActive ? 'text-teal-700' : 'text-gray-400'}
              />
              <span>{section.label}</span>
            </button>
          );
        })}
      </div>

      {/* DIVIDER */}
      <div className="hidden lg:block flex-1 min-w-4" />

      {/* RIGHT: Search + Template/Import + Action button */}
      {(headerExtras?.search !== undefined || headerExtras?.actionLabel || headerExtras?.onDownloadTemplate || headerExtras?.onOpenImport) && (
        <div className="flex items-center gap-2 px-4 py-2.5 shrink-0 self-end lg:self-center border-t lg:border-t-0 border-gray-100 w-full lg:w-auto justify-end flex-wrap">
          {/* Search bar (injected by page) */}
          {headerExtras?.search !== undefined && (
            <div className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-100 focus-within:ring-2 focus-within:ring-teal-500/20 focus-within:border-teal-500 transition-all w-48 sm:w-56">
              <Search size={13} className="text-gray-400 shrink-0" />
              <input
                type="text"
                placeholder={headerExtras.searchPlaceholder || 'Search…'}
                value={headerExtras.search}
                onChange={(e) => headerExtras.setSearch(e.target.value)}
                className="w-full bg-transparent text-gray-800 placeholder-gray-400 font-semibold text-[11px] focus:outline-none"
              />
              {headerExtras.search && (
                <button
                  onClick={() => headerExtras.setSearch('')}
                  className="text-gray-300 hover:text-gray-500 transition"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          {headerExtras?.onDownloadTemplate && (
            <button
              type="button"
              onClick={headerExtras.onDownloadTemplate}
              title="Download Excel Template (.xlsx)"
              className="flex items-center gap-1.5 px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200 rounded-md font-bold text-[10px] uppercase tracking-wider transition-all shadow-sm shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Download size={13} />
              <span>Template</span>
            </button>
          )}

          {headerExtras?.onOpenImport && (
            <button
              type="button"
              onClick={headerExtras.onOpenImport}
              title="Import Data from Excel"
              className="flex items-center gap-1.5 px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200 rounded-md font-bold text-[10px] uppercase tracking-wider transition-all shadow-sm shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Upload size={13} />
              <span>Import Excel</span>
            </button>
          )}

          {/* Action button (injected by page) */}
          {headerExtras?.actionLabel && (
            <button
              onClick={headerExtras.onAction}
              className="flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-bold text-[10px] uppercase tracking-wider transition-all shadow-sm hover:shadow shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Plus size={13} />
              <span>{headerExtras.actionLabel}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
