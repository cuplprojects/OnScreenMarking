import { useState, useEffect, useRef } from 'react';
import { X, Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

function CalendarYearField({ label, value, minYear, onChange }) {
  const currentYear = new Date().getFullYear();
  const [open, setOpen] = useState(false);
  const [decadeStart, setDecadeStart] = useState(() => {
    const base = value || currentYear;
    return Math.floor(base / 12) * 12;
  });
  const containerRef = useRef(null);

  useEffect(() => {
    if (value) {
      setDecadeStart(Math.floor(value / 12) * 12);
    }
  }, [value]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const years = Array.from({ length: 12 }, (_, idx) => decadeStart + idx);

  return (
    <div className="relative" ref={containerRef}>
      <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">
        {label}
      </label>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between bg-gray-50/50 hover:bg-white border border-gray-200 hover:border-teal-500 text-gray-900 px-3.5 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-500/20"
      >
        <span className={value ? 'text-gray-900' : 'text-gray-400 font-medium'}>
          {value || 'Select year'}
        </span>
        <Calendar size={15} className="text-teal-700 shrink-0" />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-60 bg-white border border-gray-200 rounded-xl shadow-xl z-50 p-3 select-none">
          <div className="flex items-center justify-between mb-2.5 pb-2 border-b border-gray-100">
            <button
              type="button"
              onClick={() => setDecadeStart((d) => d - 12)}
              className="p-1 hover:bg-gray-100 rounded-lg text-gray-600 cursor-pointer"
              title="Previous years"
            >
              <ChevronLeft size={15} />
            </button>
            <span className="text-xs font-black text-gray-800 tracking-wide">
              {years[0]} – {years[years.length - 1]}
            </span>
            <button
              type="button"
              onClick={() => setDecadeStart((d) => d + 12)}
              className="p-1 hover:bg-gray-100 rounded-lg text-gray-600 cursor-pointer"
              title="Next years"
            >
              <ChevronRight size={15} />
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {years.map((yr) => {
              const disabled = minYear !== undefined && minYear !== null && yr < minYear;
              const isSelected = Number(value) === yr;
              const isCurrent = yr === currentYear;
              return (
                <button
                  key={yr}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    onChange(yr);
                    setOpen(false);
                  }}
                  className={`py-2 rounded-lg text-xs font-bold transition ${
                    disabled
                      ? 'text-gray-300 bg-gray-50 cursor-not-allowed'
                      : isSelected
                      ? 'bg-teal-700 text-white shadow-sm cursor-pointer'
                      : isCurrent
                      ? 'bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100 cursor-pointer'
                      : 'text-gray-700 hover:bg-gray-100 cursor-pointer'
                  }`}
                >
                  {yr}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function parseSessionYears(sessionName) {
  if (!sessionName) return { from: null, to: null };
  const match = String(sessionName).trim().match(/^(\d{4})\s*-\s*(\d{2,4})$/);
  if (!match) return { from: null, to: null };
  const from = parseInt(match[1], 10);
  let to = parseInt(match[2], 10);
  if (match[2].length === 2) {
    to = Math.floor(from / 100) * 100 + to;
  }
  return { from, to };
}

export default function AddSessionModal({
  isOpen,
  onClose,
  onSubmit,
  editingId,
  initialData,
  activeSessionName
}) {
  const [fromYear, setFromYear] = useState(null);
  const [toYear, setToYear] = useState(null);
  const [isActive, setIsActive] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (editingId && initialData) {
      const parsed = parseSessionYears(initialData.sessionName);
      setFromYear(parsed.from || null);
      setToYear(parsed.to || null);
      setIsActive(initialData.isActive !== undefined ? initialData.isActive : null);
    } else {
      setFromYear(null);
      setToYear(null);
      setIsActive(null);
    }
  }, [editingId, initialData, isOpen]);

  if (!isOpen) return null;

  const handleFromChange = (yr) => {
    setFromYear(yr);
    setError('');
    if (toYear && toYear < yr) {
      setToYear(null);
    }
  };

  const handleToChange = (yr) => {
    setToYear(yr);
    setError('');
  };

  const formattedSessionName = fromYear && toYear ? `${fromYear}-${toYear}` : '';

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!fromYear || !toYear) {
      setError('Please select both From Year and To Year.');
      return;
    }
    if (toYear < fromYear) {
      setError('To Year must be greater than or equal to From Year.');
      return;
    }
    if (isActive === null || isActive === undefined) {
      setError('Please select a status.');
      return;
    }
    onSubmit({
      sessionName: formattedSessionName,
      isActive
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 select-none">
      <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-visible border border-gray-100 shadow-2xl flex flex-col animate-scale-up">

        {/* Header */}
        <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50 rounded-t-2xl">
          <div>
            <h3 className="text-lg font-black text-gray-900 tracking-tight leading-none">
              {editingId ? 'Edit Session' : 'Create Term Session'}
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

        {/* Form wrapping body and footer */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1">
          <div className="p-6 space-y-5">
            {error && (
              <div className="p-3 text-xs bg-red-50 text-red-600 rounded-xl border border-red-100 font-semibold">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <CalendarYearField
                label="From Year *"
                value={fromYear}
                onChange={handleFromChange}
              />
              <CalendarYearField
                label="To Year *"
                value={toYear}
                minYear={fromYear}
                onChange={handleToChange}
              />
            </div>

            <div className="flex items-center justify-between px-4 py-2.5 bg-teal-50/70 border border-teal-100 rounded-xl">
              <span className="text-[10px] font-black uppercase tracking-wider text-teal-800">
                Session Value (Hyphen Separated)
              </span>
              <span className="text-sm font-black text-teal-900 font-mono">
                {formattedSessionName || '—'}
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-black uppercase text-gray-500 tracking-wider mb-1.5">Status *</label>
              <div className="flex items-center gap-6 text-xs text-gray-700 bg-gray-50/50 border border-gray-200 px-4 py-2 rounded-xl">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="session-status"
                    checked={isActive === true}
                    onChange={() => setIsActive(true)}
                    className="w-3.5 h-3.5 text-teal-700 focus:ring-teal-500 accent-teal-600"
                  />
                  <span className="font-semibold">Active</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="session-status"
                    checked={isActive === false}
                    onChange={() => setIsActive(false)}
                    className="w-3.5 h-3.5 text-teal-700 focus:ring-teal-500 accent-teal-600"
                  />
                  <span className="font-semibold">Inactive</span>
                </label>
              </div>
              {isActive && activeSessionName && (
                <p className="mt-1.5 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                  Only one session can be active at a time. Saving as Active will automatically deactivate <span className="font-bold">{activeSessionName}</span>.
                </p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-gray-100 flex items-center justify-end gap-3 bg-gray-50 rounded-b-2xl shrink-0">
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
              {editingId ? 'Update' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
