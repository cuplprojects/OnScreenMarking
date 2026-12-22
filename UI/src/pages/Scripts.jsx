import { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  Search, 
  Eye, 
  CheckCircle, 
  Clock, 
  ArrowUp, 
  ArrowDown, 
  ArrowUpDown, 
  FileText,
  Zap,
  X
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { setContextId } from '../utils/urlContext';
import apiCall from '../services/api';
import { useTable } from '../services/tableService';
import TablePagination from '../components/TablePagination';
import ColumnFilter from '../components/ColumnFilter';
import { ScriptStatus } from '../constants/enums';
import { encryptId } from '../utils/encryption';

const ScriptSortHeader = ({ label, field, sortField, sortOrder, handleSort, isCenter = false, filterElement = null }) => {
  const isSorted = sortField === field;
  return (
    <th
      onClick={() => handleSort(field)}
      className={`px-5 py-3.5 cursor-pointer hover:bg-gray-100/80 transition-colors select-none group/header ${isCenter ? 'text-center' : ''}`}
    >
      <div className={`flex items-center gap-1.5 ${isCenter ? 'justify-center' : ''}`}>
        <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{label}</span>
        <span className="text-gray-400 group-hover/header:text-gray-655 transition-colors flex items-center">
          {isSorted ? (
            sortOrder === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />
          ) : (
            <ArrowUpDown size={12} className="opacity-40 group-hover/header:opacity-100" />
          )}
        </span>
        {filterElement && (
          <span onClick={(e) => e.stopPropagation()} className="inline-flex items-center">
            {filterElement}
          </span>
        )}
      </div>
    </th>
  );
};

const Scripts = () => {
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();

  const fetchFn = useCallback(async (params) => {
    if (!user?.id) {
      return { items: [], totalCount: 0, page: 1, pageSize: 10, totalPages: 1 };
    }
    const searchVal = params.search || '';
    const pageVal = params.page || 1;
    const pageSizeVal = params.pageSize || 10;
    const statusFilterVal = params.statusFilter || 'all';
    const sortFieldVal = params.sortField || '';
    const sortOrderVal = params.sortOrder || '';

    const queryParams = new URLSearchParams();
    queryParams.append('page', pageVal);
    queryParams.append('pageSize', pageSizeVal);
    if (searchVal) queryParams.append('search', searchVal);
    if (sortFieldVal) queryParams.append('sortField', sortFieldVal);
    if (sortOrderVal) queryParams.append('sortOrder', sortOrderVal);
    if (statusFilterVal && statusFilterVal !== 'all') queryParams.append('statusFilter', statusFilterVal);

    const response = await apiCall(`/scripts/examiner/${user.id}?${queryParams.toString()}`);
    
    return {
      items: response.items || [],
      totalCount: response.totalCount || 0,
      page: response.page || 1,
      pageSize: response.pageSize || 10,
      totalPages: response.totalPages || 1
    };
  }, [user]);

  const {
    items: scripts,
    totalCount,
    totalPages,
    page,
    setPage,
    pageSize,
    setPageSize,
    search,
    setSearch,
    loading,
    filters,
    setFilter,
    sortField,
    sortOrder,
    handleSort,
  } = useTable({
    fetchFn,
    initialParams: { pageSize: 10, filters: { statusFilter: '' } }
  });

  const handleStartMarking = (script) => {
    setContextId('scriptId', script.id);
    navigate('/marking', {
      state: {
        scriptId: script.id,
        paperId: script.paperId || script.PaperId,
        projectPaperId: script.projectPaperId || script.ProjectPaperId,
        barCode: script.generatedBarcode || script.GeneratedBarcode,
        allocationId: script.allocationId || script.AllocationId,
        examinerId: user?.id,
        studentName: script.studentName || script.StudentName,
        rollNo: script.rollNumber || script.rollNo,
        subject: script.subjectName || script.subject,
        cleanPdfUrl: script.cleanPdfUrl || script.answerSheetPdfUrl || '',
        questionPaperPdfUrl: script.questionPaperPdfUrl || ''
      }
    });
  };

  return (
    <div className="min-h-[calc(100vh-64px)] bg-transparent w-full max-w-none px-4 py-3 lg:px-8 lg:py-4 pb-10 flex flex-col">
      <div className="w-full flex flex-col gap-4">
      
        {/* Header & Controls */}
        <div className="bg-white px-4 py-2.5 rounded-xl border border-gray-100 shadow-sm shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-black text-gray-900 tracking-tight leading-none">
                My Allocated Scripts
              </h1>
              <p className="text-xs text-gray-500 mt-1">View and mark your assigned answer sheets</p>
            </div>
            
            <div className="flex items-center gap-2 shrink-0">
              {/* Search Input */}
              <div className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-xl border border-gray-100 focus-within:ring-2 focus-within:ring-teal-500/20 focus-within:border-teal-500 transition-all w-64">
                <Search size={13} className="text-gray-400 shrink-0" />
                <input
                  type="text"
                  placeholder="Search by Barcode, Paper..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full bg-transparent text-gray-800 placeholder-gray-400 font-semibold text-[11px] focus:outline-none"
                />
                {search && (
                  <button
                    onClick={() => setSearch("")}
                    className="text-gray-300 hover:text-gray-500 transition"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Scripts Data Table */}
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col overflow-hidden animate-fade-in">
        {loading && scripts.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-gray-400 font-bold text-xs gap-3">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600"></div>
            <span>Fetching allocated scripts...</span>
          </div>
        ) : (
          <div className="overflow-x-auto bg-white relative">
            {scripts.length > 0 && (
              <TablePagination
                page={page}
                totalPages={totalPages}
                totalCount={totalCount}
                pageSize={pageSize}
                setPage={setPage}
                setPageSize={setPageSize}
                position="top"
              />
            )}
            <table className="w-full text-left min-w-[900px] border-collapse">
              <thead className="bg-gray-50 border-b border-gray-100 text-[10px] font-black text-gray-450 uppercase tracking-widest select-none sticky top-0 z-10 shadow-sm">
                <tr>
                  <ScriptSortHeader label="Barcode / Script ID" field="barcode" sortField={sortField} sortOrder={sortOrder} handleSort={handleSort} />
                  <ScriptSortHeader label="Subject" field="subjectName" sortField={sortField} sortOrder={sortOrder} handleSort={handleSort} />
                  <ScriptSortHeader label="Paper Name" field="paperName" sortField={sortField} sortOrder={sortOrder} handleSort={handleSort} />
                  <ScriptSortHeader
                    label="Status"
                    field="status"
                    sortField={sortField}
                    sortOrder={sortOrder}
                    handleSort={handleSort}
                    filterElement={
                      <ColumnFilter
                        columnKey="statusFilter"
                        currentFilter={filters.statusFilter && filters.statusFilter !== 'all' ? filters.statusFilter : ''}
                        setFilter={(_, val) => setFilter('statusFilter', val || 'all')}
                        title="Filter by Status"
                        options={[
                          { label: 'Pending', value: 'pending' },
                          { label: 'In Progress', value: 'marking' },
                          { label: 'Completed', value: 'completed' }
                        ]}
                      />
                    }
                  />
                  <ScriptSortHeader label="Marks Obtained" field="totalMarks" sortField={sortField} sortOrder={sortOrder} handleSort={handleSort} />
                  <ScriptSortHeader label="Last Activity" field="submittedAt" sortField={sortField} sortOrder={sortOrder} handleSort={handleSort} />
                  <th className="px-5 py-3.5 text-[10px] font-black text-gray-400 uppercase tracking-widest text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {scripts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-gray-450 space-y-2">
                      <FileText size={38} className="mx-auto text-gray-300 opacity-80" />
                      <p className="text-xs font-bold uppercase tracking-wider">No matching scripts found</p>
                      <p className="text-[10px] text-gray-400">Try adjusting your search query or status filter</p>
                    </td>
                  </tr>
                ) : (
                scripts.map((script) => (
                  <tr key={script.id} className="hover:bg-gray-50/50 transition-colors group">
                    <td className="px-5 py-3 font-bold text-xs text-gray-900">
                      {script.generatedBarcode}
                    </td>
                    <td className="px-5 py-3 text-xs text-gray-600 font-medium">
                      {script.subjectName}
                    </td>
                    <td className="px-5 py-3 text-xs text-gray-800 font-semibold">
                      {script.paperName}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                          script.status === ScriptStatus.COMPLETED
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-100'
                            : (script.status === ScriptStatus.MARKING || script.status === ScriptStatus.IN_PROGRESS || script.status === 'draft')
                            ? 'bg-amber-50 text-amber-700 border-amber-100'
                            : 'bg-rose-50 text-rose-700 border-rose-100'
                        }`}
                      >
                        <span className={`w-1 h-1 rounded-full ${
                          script.status === ScriptStatus.COMPLETED ? 'bg-emerald-500' : (script.status === ScriptStatus.MARKING || script.status === ScriptStatus.IN_PROGRESS || script.status === 'draft') ? 'bg-amber-500' : 'bg-rose-500'
                        }`}></span>
                        {script.status === ScriptStatus.COMPLETED ? 'Completed' : (script.status === ScriptStatus.MARKING || script.status === ScriptStatus.IN_PROGRESS || script.status === 'draft') ? 'In Progress' : 'Pending'}
                      </span>
                    </td>
                    <td className="px-5 py-3 font-black text-xs text-gray-900">
                      {script.totalMarks !== null ? (
                        <span className="px-2 py-0.5 bg-teal-50 text-teal-700 rounded-md border border-teal-100">
                          {script.totalMarks} marks
                        </span>
                      ) : (
                        <span className="text-gray-400 font-medium text-[10px] uppercase">Not evaluated</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-[10px] text-gray-500 font-medium">
                      {(script.submittedAt || script.createdAt) ? new Date(script.submittedAt || script.createdAt).toLocaleDateString() : '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {(hasPermission('CREATE_MARKING') || hasPermission('UPDATE_MARKING') || hasPermission('READ_MARKING')) && (
                        script.status === ScriptStatus.COMPLETED ? (
                          <button
                            onClick={() => handleStartMarking(script)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-bold text-xs transition-all cursor-pointer shadow-sm border border-gray-200"
                          >
                            <Eye size={14} />
                            Review
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStartMarking(script)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-bold text-xs transition-all shadow-sm cursor-pointer"
                          >
                            <Eye size={14} className="fill-white" />
                            Mark
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Standard Pagination Fixed at Bottom */}
        {!loading && scripts.length > 0 && (
          <div className="border-t border-gray-100 bg-white shrink-0">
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
    </div>
  );
};

export default Scripts;
