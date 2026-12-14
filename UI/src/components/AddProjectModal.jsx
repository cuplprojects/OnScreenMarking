import { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export default function AddProjectModal({
  isOpen,
  onClose,
  onSubmit,
  editingId,
  initialData,
  sessions = []
}) {
  const [projectName, setProjectName] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [autoAllocationEnabled, setAutoAllocationEnabled] = useState(false);

  useEffect(() => {
    if (editingId && initialData) {
      setProjectName(initialData.projectName || '');
      setSessionId(initialData.sessionId ? initialData.sessionId.toString() : '');
      setIsActive(initialData.isActive !== undefined ? initialData.isActive : true);
      setAutoAllocationEnabled(Boolean(initialData.autoAllocationEnabled));
    } else {
      setProjectName('');
      setSessionId('');
      setIsActive(true);
      setAutoAllocationEnabled(false);
    }
  }, [editingId, initialData, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onSubmit({
      projectName: projectName.trim(),
      sessionId: parseInt(sessionId, 10),
      isActive,
      autoAllocationEnabled
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 select-none">
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-hidden border border-gray-100 shadow-2xl flex flex-col animate-scale-up">
        
        {/* Header */}
        <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
          <div>
            <h3 className="text-lg font-black text-gray-900 tracking-tight leading-none">
              {editingId ? 'Edit Exam Project' : 'Create Exam Project'}
            </h3>
          </div>
          <button 
            type="button"
            onClick={onClose} 
            className="p-1.5 bg-white hover:bg-gray-100 border border-gray-200 text-gray-500 rounded-md transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form wrapping both scrollable body and footer */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
          {/* Scrollable Fields */}
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            <div>
              <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">Session *</label>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full bg-gray-50/50 border border-gray-200 text-gray-900 px-4 py-2 rounded-xl text-xs focus:outline-none focus:border-teal-600 font-medium transition cursor-pointer"
                required
              >
                <option value="" disabled>-- Select a Session --</option>
                {sessions
                  .filter(s => s.isActive || (editingId && String(s.sessionId) === String(sessionId)))
                  .map(s => (
                    <option key={s.sessionId} value={s.sessionId}>
                      {s.sessionName} {s.isActive ? '(Active)' : ''}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">Project Title *</label>
              <input
                type="text"
                required
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g. B.Tech Mid-Term Valuation"
                className="w-full bg-gray-50/50 border border-gray-200 text-gray-900 px-4 py-2 rounded-xl text-xs focus:outline-none focus:border-teal-600 font-medium transition"
              />
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">Status *</label>
              <div className="flex items-center gap-6 text-xs text-gray-700 bg-gray-50/50 border border-gray-200 px-4 py-2 rounded-xl">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="project-status"
                    checked={isActive === true}
                    onChange={() => setIsActive(true)}
                    className="w-3.5 h-3.5 text-teal-700 focus:ring-teal-500 accent-teal-600"
                  />
                  <span className="font-semibold">Active</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="project-status"
                    checked={isActive === false}
                    onChange={() => setIsActive(false)}
                    className="w-3.5 h-3.5 text-teal-700 focus:ring-teal-500 accent-teal-600"
                  />
                  <span className="font-semibold">Inactive</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">Auto Allocation</label>
              <div className="flex items-center justify-between bg-gray-50/50 border border-gray-200 px-4 py-2.5 rounded-xl">
                <div>
                  <span className="text-xs font-bold text-gray-800 block">
                    {autoAllocationEnabled ? 'Auto Allocation ON' : 'Manual Allocation Only'}
                  </span>
                  <span className="text-[10px] text-gray-500">
                    {autoAllocationEnabled
                      ? 'Scripts allocate automatically using configured university rule'
                      : 'Coordinator allocates scripts manually'}
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoAllocationEnabled}
                  onClick={() => setAutoAllocationEnabled(prev => !prev)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                    autoAllocationEnabled ? 'bg-teal-700' : 'bg-gray-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                      autoAllocationEnabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Footer inside the form */}
          <div className="p-4 border-t border-gray-100 flex items-center justify-end gap-3 bg-gray-50 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 rounded-md font-bold text-xs cursor-pointer transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-bold text-xs cursor-pointer shadow transition"
            >
              {editingId ? 'Update Project' : 'Save Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
