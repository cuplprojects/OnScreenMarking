import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Filter, X, Check } from 'lucide-react';

export default function ColumnFilter({ columnKey, currentFilter, setFilter, placeholder = "Search...", options = null, title = null, align = "left" }) {
  const [isOpen, setIsOpen] = useState(false);
  const [value, setValue] = useState(currentFilter || '');
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });
  const wrapperRef = useRef(null);
  const popoverRef = useRef(null);

  const updatePosition = () => {
    if (!wrapperRef.current) return;
    const rect = wrapperRef.current.getBoundingClientRect();
    const width = 192; // w-48
    const estimatedHeight = 112;
    const rawLeft = align === 'right' ? rect.right - width : rect.left;
    const clampedLeft = Math.min(window.innerWidth - width - 8, Math.max(8, rawLeft));
    const fitsBelow = rect.bottom + 4 + estimatedHeight <= window.innerHeight - 8;
    const top = fitsBelow
      ? rect.bottom + 4
      : Math.max(8, rect.top - estimatedHeight - 4);
    setPopoverPos({ top, left: clampedLeft });
  };

  // Close when clicking outside both trigger wrapper and portaled popover
  useEffect(() => {
    function handleClickOutside(event) {
      const clickedInsideTrigger = wrapperRef.current && wrapperRef.current.contains(event.target);
      const clickedInsidePopover = popoverRef.current && popoverRef.current.contains(event.target);
      if (!clickedInsideTrigger && !clickedInsidePopover) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [isOpen, align]);

  // Sync external changes
  useEffect(() => {
    setValue(currentFilter || '');
  }, [currentFilter]);

  const handleApply = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setFilter(columnKey, value);
    setIsOpen(false);
  };

  const handleClear = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setValue('');
    setFilter(columnKey, '');
    setIsOpen(false);
  };

  const toggleOpen = (e) => {
    e.stopPropagation();
    updatePosition();
    setIsOpen(prev => !prev);
  };

  return (
    <div className="relative inline-block ml-1.5" ref={wrapperRef}>
      <button
        type="button"
        onClick={toggleOpen}
        className={`p-1 rounded transition-colors ${
          currentFilter
            ? 'bg-teal-100 text-teal-700'
            : 'text-gray-300 hover:text-gray-500 hover:bg-gray-100'
        }`}
        title={title || `Filter by ${columnKey}`}
      >
        <Filter size={12} />
      </button>

      {isOpen && createPortal(
        <div
          ref={popoverRef}
          style={{ position: 'fixed', top: `${popoverPos.top}px`, left: `${popoverPos.left}px`, zIndex: 9999 }}
          className="w-48 bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden font-sans"
          onClick={(e) => e.stopPropagation()}
        >
          <form onSubmit={handleApply} className="p-3">
            <div className="mb-2">
              {options ? (
                <select
                  autoFocus
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full text-xs font-semibold px-2.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                >
                  <option value="">All</option>
                  {options.map((opt, i) => (
                    <option key={i} value={typeof opt === 'string' ? opt : opt.value}>
                      {typeof opt === 'string' ? opt : opt.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  autoFocus
                  type="text"
                  placeholder={placeholder}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full text-xs font-semibold px-2.5 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              )}
            </div>
            <div className="flex items-center justify-end gap-1.5 mt-2">
              <button
                type="button"
                onClick={handleClear}
                className="flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-bold text-gray-500 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-md transition-colors cursor-pointer"
              >
                <X size={10} /> Clear
              </button>
              <button
                type="submit"
                className="flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer"
              >
                <Check size={10} /> Apply
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}
    </div>
  );
}
