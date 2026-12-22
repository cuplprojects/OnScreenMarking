import React, { useState, useRef, useEffect } from 'react';
import { Columns3, ChevronDown, Download, FileSpreadsheet, FileText } from 'lucide-react';

export function ReportColumnSelector({ columns, visibleColumns, onToggle, onReset }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const visibleCount = columns.filter((c) => visibleColumns[c.key]).length;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 px-3 py-2 bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-xl text-xs font-bold transition cursor-pointer"
        title="Select visible columns"
      >
        <Columns3 size={13} className="text-teal-700" />
        <span className="hidden sm:inline">Columns</span>
        <span className="text-[10px] font-black text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded">
          {visibleCount}/{columns.length}
        </span>
        <ChevronDown size={12} className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-xl border border-gray-100 z-50 overflow-hidden">
          <div className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-gray-500">
              Visible Columns
            </span>
            <button
              type="button"
              onClick={onReset}
              className="text-[10px] font-bold text-teal-700 hover:underline cursor-pointer"
            >
              Show All
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto py-1.5">
            {columns.map((col) => {
              const checked = !!visibleColumns[col.key];
              const isOnlyOne = checked && visibleCount === 1;
              return (
                <label
                  key={col.key}
                  className={`flex items-center gap-2.5 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer select-none ${
                    isOnlyOne ? 'opacity-60 cursor-not-allowed' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isOnlyOne}
                    onChange={() => onToggle(col.key)}
                    className="w-3.5 h-3.5 rounded border-gray-300 text-teal-700 focus:ring-teal-500 cursor-pointer"
                  />
                  <span>{col.label}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function ReportExportDropdown({ disabled, onExportExcel, onExportPdf }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => !disabled && setOpen((o) => !o)}
        disabled={disabled}
        className="flex items-center gap-1.5 px-3.5 py-2 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-2xs cursor-pointer"
        title="Export report"
      >
        <Download size={13} />
        <span className="hidden sm:inline">Export</span>
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && !disabled && (
        <div className="absolute right-0 mt-2 w-44 bg-white rounded-xl shadow-xl border border-gray-100 z-50 overflow-hidden py-1">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onExportExcel();
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-gray-700 hover:bg-teal-50 hover:text-teal-800 transition cursor-pointer text-left"
          >
            <FileSpreadsheet size={14} className="text-emerald-600" />
            <span>Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onExportPdf();
            }}
            className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-gray-700 hover:bg-teal-50 hover:text-teal-800 transition cursor-pointer text-left"
          >
            <FileText size={14} className="text-rose-600" />
            <span>PDF (.pdf)</span>
          </button>
        </div>
      )}
    </div>
  );
}
