import { useState, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useConfigHeader } from '../context/ConfigHeaderContext';
import { UniversityConfigTabBar } from '../components/UniversityConfigHeader';
import departmentService from '../services/departmentService';
import { useTable } from '../services/tableService';
import TablePagination from '../components/TablePagination';
import AddDepartmentModal from '../components/AddDepartmentModal';
import MasterImportModal from '../components/MasterImportModal';
import { MASTER_TEMPLATES } from '../constants/masterTemplates';
import { downloadMasterExcelTemplate } from '../utils/masterExcel';
import ColumnFilter from '../components/ColumnFilter';
import { 
  Building2, 
  Plus, 
  Edit2,
  Trash2, 
  ArrowUpDown,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import message from '../services/messageService';

export default function DepartmentManagement() {
  const [searchParams] = useSearchParams();
  const universityId = searchParams.get('universityId');
  const { userType, universityId: userUniversityId, hasPermission } = useAuth();

  // For coordinators, use their university ID; for admins, use URL param
  const activeUniversityId = userType === 'coordinator' ? userUniversityId : universityId;

  // Define fetch function for useTable hook
  const fetchFn = useCallback((params) => {
    if (activeUniversityId) {
      return departmentService.getDepartmentsByUniversity(activeUniversityId, params);
    }
    return departmentService.getAllDepartments(params);
  }, [activeUniversityId]);

  // Centralized hook for table states
  const {
    items: departments,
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
    name: '',
    universityId: activeUniversityId,
    isActive: true
  });

  // Register header extras into the unified UniversityConfigHeader bar
  const { setConfigHeader } = useConfigHeader();
  useEffect(() => {
    const canCreate = hasPermission('CREATE_DEPARTMENT');
    setConfigHeader({
      title: 'Departments',
      search,
      setSearch,
      searchPlaceholder: 'Search departments…',
      onDownloadTemplate: canCreate ? () => {
        downloadMasterExcelTemplate(MASTER_TEMPLATES.departments);
        message.success('Downloaded departments template.');
      } : undefined,
      onOpenImport: canCreate ? () => setShowImportModal(true) : undefined,
      actionLabel: canCreate ? 'Add Department' : undefined,
      onAction: canCreate ? () => setShowForm(true) : undefined,
      count: totalCount,
    });
    return () => setConfigHeader(null);
  }, [search, setSearch, setConfigHeader, totalCount, hasPermission]);


  const handleEdit = (department) => {
    setFormData({
      name: department.name,
      universityId: department.universityId,
      isActive: department.isActive
    });
    setEditingId(department.departmentId);
    setShowForm(true);
  };

  const handleCancel = () => {
    setFormData({ name: '', universityId: activeUniversityId || '', isActive: true });
    setEditingId(null);
    setShowForm(false);
    
  };

  const handleSuccess = (msg) => {
    message.success(msg);
    refresh();
    
  };

  const handleDelete = async (departmentId) => {
    if (!window.confirm('Are you sure you want to delete this department? It will be marked as inactive.')) {
      return;
    }

    try {
      await departmentService.deleteDepartment(departmentId);
      message.success('Department deactivated successfully!');
      refresh();
    } catch (err) {
      console.error(err);
      message.error(err.message || 'Failed to deactivate department.');
    }
  };

  return (
    <div className="w-full space-y-3">
      {/* Form Modal */}
      <AddDepartmentModal
          isOpen={showForm}
          onClose={handleCancel}
          onSuccess={handleSuccess}
          editingId={editingId}
          initialData={formData}
          activeUniversityId={activeUniversityId}
        />

      <MasterImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import Departments from Excel"
        templateConfig={MASTER_TEMPLATES.departments}
        onImportRows={(rows) => departmentService.bulkImportDepartments(activeUniversityId, rows)}
        onSuccess={refresh}
      />

        {/* Departments List Table */}
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
          <UniversityConfigTabBar />
          {loading && departments.length === 0 ? (
            <div className="p-12 text-center text-gray-400 font-bold text-xs flex flex-col items-center gap-3">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600"></div>
              <span>Fetching departments...</span>
            </div>
          ) : departments.length === 0 ? (
            <div className="p-16 text-center text-gray-500 max-w-md mx-auto space-y-4">
              <div className="w-16 h-16 bg-gray-50 rounded-xl flex items-center justify-center text-gray-400 mx-auto">
                <Building2 size={32} />
              </div>
              <div className="space-y-1">
                <h3 className="font-extrabold text-sm text-gray-900 uppercase tracking-wide">No Departments Found</h3>
                <p className="text-xs text-gray-400">There are no departments matching your criteria. Add one to get started.</p>
              </div>
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="px-4 py-2 text-[10px] font-black uppercase tracking-wider text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-xl transition cursor-pointer"
                >
                  Clear Filters
                </button>
              )}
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
              <table className=" block w-full overflow-x-auto whitespace-nowrap md:table md:whitespace-normal w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100 text-[10px] font-black text-gray-450 uppercase tracking-widest select-none">
                    <th 
                      className="py-2.5 cursor-pointer hover:bg-gray-100 transition-colors group md:px-6 px-4"
                      onClick={() => handleSort('name')}
                    >
                      <div className="flex items-center gap-1.5">
                        Department Info {getSortIcon('name')}
                        <ColumnFilter columnKey="name" currentFilter={filters.name} setFilter={setFilter} placeholder="Filter department..." />
                      </div>
                    </th>
                    <th className="py-2.5 md:px-6 px-4">Courses</th>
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
                    <th className="py-2.5 text-right md:px-6 px-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {departments.map((department) => (
                    <tr key={department.departmentId} className="hover:bg-gray-50/50 transition-colors">
                      <td className="py-2.5 md:px-6 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 bg-gray-50 rounded-xl flex items-center justify-center text-gray-600 font-extrabold shadow-sm">
                            <Building2 size={18} />
                          </div>
                          <div>
                            <span className="font-extrabold text-gray-900 tracking-tight block">{department.name}</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 max-w-xs md:px-6 px-4">
                        {department.courses && department.courses.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {department.courses.map((course) => (
                              <span 
                                key={course.id}
                                className="px-2 py-1 bg-gray-100 border border-gray-200 text-gray-650 rounded-md font-bold text-[9px] uppercase tracking-wider"
                              >
                                {course.name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-gray-400 font-medium text-[10px]">No courses assigned</span>
                        )}
                      </td>
                      <td className="py-2.5 text-center md:px-6 px-4">
                        <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-black text-[9px] uppercase tracking-wider border ${
                          department.isActive 
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-100' 
                            : 'bg-rose-50 text-rose-700 border-rose-100'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${department.isActive ? 'bg-emerald-500' : 'bg-rose-500'}`}></span>
                          {department.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap md:px-6 px-4">
                        <div className="flex items-center justify-end gap-2">
                          {hasPermission('UPDATE_DEPARTMENT') && (
                            <button
                              onClick={() => handleEdit(department)}
                              className="p-2 bg-gray-50 hover:bg-gray-100 text-gray-600 rounded-xl border border-gray-200 transition cursor-pointer"
                              title="Edit Department"
                            >
                              <Edit2 size={13} />
                            </button>
                          )}
                          {hasPermission('DELETE_DEPARTMENT') && (
                            <button
                              onClick={() => handleDelete(department.departmentId)}
                              className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl border border-rose-100 transition cursor-pointer"
                              title="Delete Department"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Standard Centralized Table Pagination */}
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

