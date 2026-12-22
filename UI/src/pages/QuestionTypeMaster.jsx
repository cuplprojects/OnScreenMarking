import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Trash2, Layers, X, Download, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { questionTypeService } from '../services';
import { useBreadcrumb } from '../context/BreadcrumbContext';
import { useConfigHeader } from '../context/ConfigHeaderContext';
import message from '../services/messageService';
import MasterImportModal from '../components/MasterImportModal';
import TablePagination from '../components/TablePagination';
import { useTable } from '../services/tableService';
import { MASTER_TEMPLATES } from '../constants/masterTemplates';
import { downloadMasterExcelTemplate } from '../utils/masterExcel';
import { UniversityConfigTabBar } from '../components/UniversityConfigHeader';

export default function QuestionTypeMaster() {
  const { userType, hasPermission } = useAuth();
  const { setBreadcrumb } = useBreadcrumb();
  const { setConfigHeader } = useConfigHeader();
  
  const [showForm, setShowForm] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [formData, setFormData] = useState({
    questionTypeName: ''
  });
  const [submitting, setSubmitting] = useState(false);

  const fetchFn = useCallback((params) => {
    return questionTypeService.getAllQuestionTypes(params);
  }, []);

  const {
    items: questionTypes,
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

  useEffect(() => {
    const parentPath = userType === 'admin' ? '/admin/dashboard' : '/coordinator/dashboard';
    setBreadcrumb([
      { label: 'Dashboard', path: parentPath, icon: 'Home' },
      { label: 'Question Types', path: '/admin/question-types', icon: 'Layers' }
    ]);
  }, [userType, setBreadcrumb]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.questionTypeName.trim()) {
      message.error('Question type name is required.');
      return;
    }
    
    try {
      setSubmitting(true);
      
      await questionTypeService.createQuestionType(formData);
      message.success('Question type created successfully');
      setFormData({ questionTypeName: '' });
      setShowForm(false);
      refresh();
    } catch (err) {
      message.error(err.message || 'Error saving question type');
      console.error(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id, name) => {
    if (window.confirm(`Are you sure you want to delete the question type "${name}"?`)) {
      try {
        setSubmitting(true);
        
        await questionTypeService.deleteQuestionType(id);
        message.success('Question type deleted successfully');
        refresh();
      } catch (err) {
        message.error(err.message || 'Failed to delete question type');
        console.error(err);
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleCancel = () => {
    setFormData({ questionTypeName: '' });
    setShowForm(false);
  };

  useEffect(() => {
    const canManage = hasPermission('MANAGE_QUESTIONS');
    setConfigHeader({
      title: 'Question Types',
      search,
      setSearch,
      searchPlaceholder: 'Search question types…',
      onDownloadTemplate: canManage ? () => {
        downloadMasterExcelTemplate(MASTER_TEMPLATES.questionTypes);
        message.success('Downloaded question types template.');
      } : undefined,
      onOpenImport: canManage ? () => setShowImportModal(true) : undefined,
      actionLabel: canManage ? 'Add Type' : undefined,
      onAction: canManage ? () => setShowForm(true) : undefined,
      count: totalCount,
    });
    return () => setConfigHeader(null);
  }, [search, setSearch, setConfigHeader, totalCount, hasPermission]);

  return (
    <div className="w-full space-y-4">
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
        <UniversityConfigTabBar />
        <div>
          {loading && questionTypes.length === 0 ? (
            <div className="p-12 text-center text-gray-400 font-bold text-xs flex flex-col items-center gap-3">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600"></div>
              <span>Loading question types...</span>
            </div>
          ) : questionTypes.length === 0 ? (
            <div className="p-16 text-center text-gray-500 font-medium leading-relaxed max-w-sm mx-auto space-y-3">
              <div>
                <h3 className="font-extrabold text-gray-900 text-xs uppercase tracking-wider">No Question Types Defined</h3>
                <p className="text-[10px] text-gray-400 mt-1">Create the master list of question types for examinations</p>
              </div>
            </div>
          ) : (
            <div>
              <TablePagination
                page={page}
                totalPages={totalPages}
                totalCount={totalCount}
                pageSize={pageSize}
                setPage={setPage}
                setPageSize={setPageSize}
                position="top"
              />
              <div className="py-2.5 bg-gray-50 border-b border-gray-100 flex items-center justify-between md:px-6 px-4">
                <div className="flex items-center gap-6">
                  <span className="w-12 text-[10px] font-black text-gray-450 uppercase tracking-widest">S.No</span>
                  <span className="text-[10px] font-black text-gray-450 uppercase tracking-widest">Active Question Types</span>
                </div>
              </div>
              <div className="divide-y divide-gray-100">
                {questionTypes.map((qt, idx) => (
                  <div
                    key={qt.questionTypeId}
                    className="flex justify-between items-center py-3 hover:bg-gray-50/50 transition-colors group md:px-6 px-4"
                  >
                    <div className="flex items-center gap-6">
                      <span className="w-12 text-xs font-bold text-gray-500 tabular-nums">
                        {(page - 1) * pageSize + idx + 1}
                      </span>
                      <span className="font-extrabold text-gray-900">{qt.questionTypeName}</span>
                    </div>
                    {hasPermission('MANAGE_QUESTIONS') && (
                      <button
                        onClick={() => handleDelete(qt.questionTypeId, qt.questionTypeName)}
                        disabled={submitting}
                        className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                        title="Delete"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <TablePagination
                page={page}
                totalPages={totalPages}
                totalCount={totalCount}
                pageSize={pageSize}
                setPage={setPage}
                setPageSize={setPageSize}
                position="bottom"
              />
            </div>
          )}
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 select-none">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-hidden border border-gray-100 shadow-2xl flex flex-col animate-scale-up">
            
            {/* Header */}
            <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <div>
                <h3 className="text-lg font-black text-gray-900 tracking-tight leading-none">
                  Add New Question Type
                </h3>
              </div>
              <button 
                onClick={handleCancel}
                className="p-1.5 bg-white hover:bg-gray-100 border border-gray-200 text-gray-500 rounded-md transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Form */}
            <form id="question-type-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto space-y-5 p-4 md:p-6">
              <div>
                <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">Question Type Name *</label>
                <input
                  type="text"
                  required
                  value={formData.questionTypeName}
                  onChange={(e) => setFormData({ ...formData, questionTypeName: e.target.value })}
                  placeholder="e.g. MCQ, SA, LA, EXP, LIT"
                  className="w-full bg-gray-50/50 border border-gray-200 text-gray-900 px-4 py-2 rounded-xl text-xs focus:outline-none focus:border-teal-600 font-medium transition"
                />
              </div>
            </form>

            {/* Footer */}
            <div className="p-4 border-t border-gray-100 flex items-center justify-end gap-3 bg-gray-50">
              <button
                type="button"
                onClick={handleCancel}
                className="px-4 py-2 bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 rounded-md font-bold text-xs cursor-pointer transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="question-type-form"
                disabled={submitting}
                className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-bold text-xs cursor-pointer shadow transition disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Create Question Type'}
              </button>
            </div>
          </div>
        </div>
      )}

      <MasterImportModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        title="Import Question Types from Excel"
        templateConfig={MASTER_TEMPLATES.questionTypes}
        onImportRows={(rows) => questionTypeService.bulkImportQuestionTypes(rows)}
        onSuccess={refresh}
      />
    </div>
  );
}

