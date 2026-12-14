import { useState, useCallback, useEffect } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useConfigHeader } from '../context/ConfigHeaderContext';
import { UniversityConfigTabBar } from '../components/UniversityConfigHeader';
import projectService from '../services/projectService';
import sessionService from '../services/sessionService';
import apiCall from '../services/api';
import { useTable } from '../services/tableService';
import TablePagination from '../components/TablePagination';
import AddProjectModal from '../components/AddProjectModal';
import MasterImportModal from '../components/MasterImportModal';
import { MASTER_TEMPLATES } from '../constants/masterTemplates';
import { downloadMasterExcelTemplate } from '../utils/masterExcel';
import ColumnFilter from '../components/ColumnFilter';
import { encryptId } from '../utils/encryption';
import {
  ClipboardList,
  Edit2,
  Trash2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  FileText,
  BarChart3
} from 'lucide-react';
import message from '../services/messageService';

export default function ProjectManagement() {
  const [searchParams] = useSearchParams();
  const { userType, universityId: userUniversityId, hasPermission } = useAuth();
  const universityIdFromUrl = searchParams.get('universityId');
  const activeUniversityId = userType === 'coordinator' ? userUniversityId : universityIdFromUrl;

  // Fetch active sessions for the modal
  const [sessions, setSessions] = useState([]);
  const [togglingAutoAllocId, setTogglingAutoAllocId] = useState(null);

  const handleToggleAutoAllocation = async (project) => {
    const nextEnabled = !Boolean(project.autoAllocationEnabled);
    try {
      setTogglingAutoAllocId(project.projectId);
      const res = await apiCall(`/settings/project-auto-allocation/${project.projectId}`, {
        method: 'PUT',
        body: JSON.stringify({ autoAllocationEnabled: nextEnabled }),
      });
      if (res?.success) {
        message.success(res.message || `Auto allocation ${nextEnabled ? 'enabled' : 'disabled'}.`);
        refresh();
      }
    } catch (err) {
      message.error(err?.message || 'Failed to update auto allocation setting');
    } finally {
      setTogglingAutoAllocId(null);
    }
  };

  useEffect(() => {
    const fetchSessions = async () => {
      try {
        const res = await sessionService.getAllSessions({ pageSize: 0 }); // Fetch all
        setSessions(res.items || []);
      } catch (err) {
        console.error("Failed to load sessions", err);
      }
    };
    fetchSessions();
  }, []);

  // Define fetch function for useTable hook
  const fetchFn = useCallback((params) => {
    return projectService.getAllProjects(activeUniversityId, params);
  }, [activeUniversityId]);

  // Centralized hook for table states
  const {
    items: projects,
    totalCount,
    totalPages,
    page,
    setPage,
    pageSize,
    setPageSize,
    search,
    setSearch,
    loading,
    error,
    setError,
    filters,
    setFilter,
    refresh
  } = useTable({
    fetchFn,
    initialParams: { pageSize: 10 }
  });

  useEffect(() => {
    if (error) {
      message.error(error);
      setError('');
    }
  }, [error, setError]);

  const handleSort = (field) => {
    if (filters.sortField === field) {
      if (filters.sortOrder === 'asc') {
        setFilter('sortOrder', 'desc');
      } else if (filters.sortOrder === 'desc') {
        setFilter('sortField', '');
        setFilter('sortOrder', '');
      }
    } else {
      setFilter('sortField', field);
      setFilter('sortOrder', 'asc');
    }
  };

  const getSortIcon = (field) => {
    if (filters.sortField !== field) return <ArrowUpDown size={12} className="text-gray-300" />;
    return filters.sortOrder === 'asc' ? <ArrowUp size={12} className="text-teal-600" /> : <ArrowDown size={12} className="text-teal-600" />;
  };

  const [showForm, setShowForm] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({
    projectName: '',
    sessionId: '',
    isActive: true,
    autoAllocationEnabled: false
  });

  // Register into the unified header bar
  const { setConfigHeader } = useConfigHeader();
  useEffect(() => {
    const canCreate = hasPermission('CREATE_PROJECT');
    setConfigHeader({
      title: 'Projects',
      search,
      setSearch,
      searchPlaceholder: 'Search projects…',
      onDownloadTemplate: canCreate ? () => {
        downloadMasterExcelTemplate(MASTER_TEMPLATES.projects);
        message.success('Downloaded projects template.');
      } : undefined,
      onOpenImport: canCreate ? () => setShowImportModal(true) : undefined,
      actionLabel: canCreate ? 'Add Project' : undefined,
      onAction: canCreate ? () => {
        setEditingId(null);
        setFormData({ projectName: '', sessionId: '', isActive: true, autoAllocationEnabled: false });
        setShowForm(true);
      } : undefined,
      count: totalCount,
    });
    return () => setConfigHeader(null);
  }, [search, setSearch, setConfigHeader, totalCount, hasPermission]);

  const handleEdit = (project) => {
    setFormData({
      projectName: project.projectName,
      sessionId: project.sessionId || project.session?.sessionId || '',
      universityId: project.universityId || activeUniversityId || 1,
      isActive: project.isActive !== undefined ? project.isActive : true,
      autoAllocationEnabled: Boolean(project.autoAllocationEnabled)
    });
    setEditingId(project.projectId);
    setShowForm(true);
  };

  const handleCancel = () => {
    setFormData({ projectName: '', sessionId: '', universityId: '', isActive: true, autoAllocationEnabled: false });
    setEditingId(null);
    setShowForm(false);
  };

  const getIncompleteProjectScriptsCount = async (projectId) => {
    try {
      const firstRes = await apiCall(`/papers/dashboard-stats?projectId=${projectId}&page=1&pageSize=100`);
      let allItems = firstRes?.items || [];
      const totalPagesCount = firstRes?.totalPages || 1;
      for (let p = 2; p <= totalPagesCount; p++) {
        const nextRes = await apiCall(`/papers/dashboard-stats?projectId=${projectId}&page=${p}&pageSize=100`);
        if (nextRes?.items?.length) {
          allItems = allItems.concat(nextRes.items);
        }
      }
      return allItems.reduce((sum, paper) => {
        const total = paper.totalScripts || 0;
        const completed = paper.completedScripts || 0;
        return sum + Math.max(0, total - completed);
      }, 0);
    } catch {
      return 0;
    }
  };

  const handleDelete = async (projectId) => {
    const pendingCount = await getIncompleteProjectScriptsCount(projectId);
    if (pendingCount > 0) {
      message.error(`Cannot mark project inactive: still ${pendingCount} pending script(s) are there.`);
      return;
    }

    if (!window.confirm('Are you sure you want to delete this project? It will be marked as inactive.')) {
      return;
    }

    try {
      await projectService.deleteProject(projectId);
      message.success('Project deactivated successfully!');
      refresh();
    } catch (err) {
      console.error(err);
      if (err.message) message.error(err.message);
    }
  };

  const handleProjectSubmit = async (data) => {
    try {
      if (editingId && formData.isActive !== false && data.isActive === false) {
        const pendingCount = await getIncompleteProjectScriptsCount(editingId);
        if (pendingCount > 0) {
          message.error(`Cannot mark project inactive: still ${pendingCount} pending script(s) are there.`);
          return;
        }
      }

      const payload = {
        ...data,
        universityId: data.universityId || formData.universityId || (activeUniversityId ? parseInt(activeUniversityId, 10) : 1)
      };
      if (editingId) {
        await projectService.updateProject(editingId, payload);
      } else {
        await projectService.createProject(payload);
      }
      message.success(editingId ? 'Project updated successfully!' : 'Project created successfully!');
      refresh();
      handleCancel();
    } catch (err) {
      if (!err?.message) {
        message.error('Error saving project');
      }
    }
  };

  return (
    <div className="w-full space-y-3">
      <AddProjectModal
        isOpen={showForm}
        onClose={handleCancel}
        onSubmit={handleProjectSubmit}
        editingId={editingId}
        initialData={formData}
        sessions={sessions}
      />

      <MasterImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import Projects from Excel"
        templateConfig={MASTER_TEMPLATES.projects}
        onImportRows={(rows) => projectService.bulkImportProjects(activeUniversityId, rows)}
        onSuccess={refresh}
      />

      {/* Main List */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        <UniversityConfigTabBar />
        {loading && projects.length === 0 ? (
          <div className="p-12 text-center text-gray-400 font-bold text-xs flex flex-col items-center gap-3">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600"></div>
            <span>Loading projects...</span>
          </div>
        ) : projects.length === 0 ? (
          <div className="p-16 text-center text-gray-500 leading-relaxed max-w-sm mx-auto space-y-3">
            <ClipboardList className="mx-auto text-gray-400" size={32} />
            <div>
              <h3 className="font-extrabold text-gray-900 text-xs uppercase tracking-wider">No Projects Configured</h3>
              <p className="text-[10px] text-gray-400 mt-1">Create an evaluation project to map papers.</p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <TablePagination
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              pageSize={pageSize}
              setPage={setPage}
              setPageSize={setPageSize}
              position="top"
            />
            <table className="block w-full overflow-x-auto whitespace-nowrap md:table md:whitespace-normal w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100 text-[10px] font-black text-gray-450 uppercase tracking-widest select-none">
                  <th
                    className="py-2.5 cursor-pointer hover:bg-gray-100 transition-colors group md:px-6 px-4"
                    onClick={() => handleSort('projectName')}
                  >
                    <div className="flex items-center gap-1.5">
                      Project Name {getSortIcon('projectName')}
                      <ColumnFilter columnKey="projectName" currentFilter={filters.projectName} setFilter={setFilter} placeholder="Filter project name..." />
                    </div>
                  </th>
                  <th
                    className="py-2.5 cursor-pointer hover:bg-gray-100 transition-colors group md:px-6 px-4"
                    onClick={() => handleSort('sessionName')}
                  >
                    <div className="flex items-center gap-1.5">
                      Session {getSortIcon('sessionName')}
                      <ColumnFilter columnKey="sessionName" currentFilter={filters.sessionName} setFilter={setFilter} placeholder="Filter session name..." />
                    </div>
                  </th>
                  <th
                    className="py-2.5 text-center cursor-pointer hover:bg-gray-100 transition-colors group md:px-6 px-4"
                    onClick={() => handleSort('isActive')}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      Status {getSortIcon('isActive')}
                      <ColumnFilter 
                        columnKey="isActive" 
                        currentFilter={filters.isActive} 
                        setFilter={setFilter}
                        options={[
                          { label: 'Active', value: 'true' },
                          { label: 'Inactive', value: 'false' }
                        ]}
                      />
                    </div>
                  </th>
                  <th className="py-2.5 text-center md:px-6 px-4">Auto Allocation</th>
                  <th className="py-2.5 text-right md:px-6 px-4">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {projects.map((project) => (
                  <tr key={project.projectId} className="hover:bg-gray-50/50 transition-colors">
                    <td className="py-2.5 md:px-6 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-gray-50 rounded-xl flex items-center justify-center text-gray-600 font-extrabold shadow-sm shrink-0 border border-gray-100">
                          <ClipboardList size={18} />
                        </div>
                        <div>
                          <span className="font-extrabold text-gray-900 tracking-tight block text-sm">{project.projectName}</span>
                          {project.createdAt && (
                            <span className="text-[10px] text-gray-400 font-semibold mt-0.5 block">
                              Created: {new Date(project.createdAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 md:px-6 px-4">
                      <span className="px-2.5 py-1 bg-gray-100 border border-gray-200 text-gray-700 rounded-md font-bold text-[10px] tracking-wide">
                        {project.session.sessionName}
                      </span>
                    </td>
                    <td className="py-2.5 text-center md:px-6 px-4">
                      <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-black text-[9px] uppercase tracking-wider border ${
                        project.isActive
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                          : 'bg-rose-50 text-rose-700 border-rose-100'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${project.isActive ? 'bg-emerald-500' : 'bg-rose-500'}`}></span>
                        {project.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="py-2.5 text-center md:px-6 px-4">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(project.autoAllocationEnabled)}
                          disabled={!project.isActive || togglingAutoAllocId === project.projectId || !hasPermission('UPDATE_PROJECT')}
                          onClick={() => handleToggleAutoAllocation(project)}
                          title={project.isActive ? (project.autoAllocationEnabled ? 'Auto Allocation ON' : 'Auto Allocation OFF (Manual only)') : 'Activate project to configure'}
                          className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
                            project.autoAllocationEnabled ? 'bg-teal-700' : 'bg-gray-300'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              project.autoAllocationEnabled ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                        <span className={`text-[10px] font-bold uppercase ${project.autoAllocationEnabled ? 'text-teal-700' : 'text-gray-400'}`}>
                          {project.autoAllocationEnabled ? 'ON' : 'OFF'}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap md:px-6 px-4">
                      <div className="flex items-center justify-end gap-2">
                        {hasPermission('UPDATE_PROJECT') && (
                          <button
                            onClick={() => handleEdit(project)}
                            className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-600 rounded-xl border border-gray-200 transition cursor-pointer"
                            title="Edit Project"
                          >
                            <Edit2 size={13} />
                          </button>
                        )}
                        {hasPermission('DELETE_PROJECT') && (
                          <button
                            onClick={() => handleDelete(project.projectId)}
                            className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl border border-rose-100 transition cursor-pointer"
                            title="Delete Project"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                        {project.isActive ? (
                          (hasPermission('CREATE_PAPER') || hasPermission('IMPORT_PAPERS') || hasPermission('UPDATE_PAPER') || hasPermission('MANAGE_SECTIONS')) && (
                            <Link
                              to={userType === 'admin'
                                ? `/admin/project-dashboard?projectId=${encryptId(project.projectId)}&tab=papers`
                                : `/project-dashboard?projectId=${encryptId(project.projectId)}&tab=papers`}
                              className="p-2 bg-teal-50 hover:bg-teal-100 text-teal-700 rounded-xl border border-teal-100 transition cursor-pointer"
                              title="Configure Papers & Sections"
                            >
                              <FileText size={13} />
                            </Link>
                          )
                        ) : (
                          (userType === 'admin' || userType === 'coordinator' || hasPermission('VIEW_REPORTS')) && (
                            <Link
                              to={(() => {
                                const encProj = encryptId(project.projectId);
                                const uniId = project.universityId || activeUniversityId;
                                return userType === 'admin'
                                  ? `/admin/reports?type=archive-projects&projectId=${encProj}${uniId ? `&universityId=${uniId}` : ''}`
                                  : `/reports?type=archive-projects&projectId=${encProj}`;
                              })()}
                              className="p-2 bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-xl border border-amber-200 transition cursor-pointer"
                              title="View Archive Project Report"
                            >
                              <BarChart3 size={13} />
                            </Link>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <TablePagination
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              pageSize={pageSize}
              setPage={setPage}
              setPageSize={setPageSize}
            />
          </div>
        )}
      </div>
    </div>
  );
}
