import React from "react";
import { Save, RotateCcw, Type } from "lucide-react";

export const MarkingActions = ({
  isMarkingSubmitted,
  isEffectiveReadOnly,
  isFaceDetectionBlocked = false,
  saving = false,
  onSaveMarks
}) => {
  if (isMarkingSubmitted) return null;
  const isDisabled = isEffectiveReadOnly || saving || isFaceDetectionBlocked;
  return (
    <div className="flex flex-col gap-2 shrink-0">
      <div className="grid gap-2 grid-cols-2">
        <button 
          onClick={onSaveMarks}
          disabled={isDisabled}
          className="flex items-center justify-center gap-1.5 bg-white border border-teal-200 text-teal-700 hover:bg-teal-50 disabled:bg-gray-100 disabled:text-gray-400 font-semibold py-2 rounded-md shadow-sm transition-colors text-xs uppercase disabled:cursor-not-allowed cursor-pointer"
          title={isFaceDetectionBlocked ? "Camera and face verification required to save draft" : "Save draft marks"}
        >
          <Save size={15} /> Save
        </button>
        <button 
          onClick={() => { if (window.confirm("Reset all marks?")) window.location.reload(); }}
          disabled={isEffectiveReadOnly || isFaceDetectionBlocked}
          className="flex items-center justify-center gap-1.5 bg-white border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:bg-gray-100 disabled:text-gray-400 font-semibold py-2 rounded-md shadow-sm transition-colors text-xs uppercase disabled:cursor-not-allowed cursor-pointer"
        >
          <RotateCcw size={15} /> Reset
        </button>
      </div>
    </div>
  );
};

export const RemarksSection = ({ remarks, onOpenRemarksModal, isReadOnly = false }) => {
  const trimmedRemarks = remarks?.trim();
  if (isReadOnly && !trimmedRemarks) return null;

  if (isReadOnly) {
    return (
      <div className="shrink-0">
        <button
          type="button"
          onClick={onOpenRemarksModal}
          className="w-full text-left p-2.5 bg-white border border-gray-200 hover:border-teal-400 rounded-lg shadow-xs transition-all cursor-pointer space-y-1"
          title="View full examiner remarks"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <Type size={12} className="text-teal-600 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wide text-gray-500">Remarks</span>
            </div>
            <span className="text-[9px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded border border-gray-200 uppercase font-bold">
              View
            </span>
          </div>
          <p className="text-[11px] font-medium text-gray-800 line-clamp-3 break-words leading-snug">
            {trimmedRemarks}
          </p>
        </button>
      </div>
    );
  }

  return (
    <div className="shrink-0">
      <button
        onClick={onOpenRemarksModal}
        className="w-full flex items-center justify-between px-3 py-1.5 bg-white border border-gray-300 hover:border-teal-500 rounded-lg shadow-xs text-xs font-semibold text-gray-700 hover:bg-teal-50 hover:text-teal-900 transition-all cursor-pointer"
        title="Add or edit examiner remarks"
      >
        <div className="flex items-center gap-1.5 truncate">
          <Type size={13} className="text-teal-600 shrink-0" />
          <span className="truncate text-[11px]">{trimmedRemarks ? `Remarks: "${trimmedRemarks.slice(0, 16)}..."` : "Add Remarks"}</span>
        </div>
        <span className="text-[9px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded border border-gray-200 shrink-0 uppercase font-bold">
          {trimmedRemarks ? "Edit" : "+"}
        </span>
      </button>
    </div>
  );
};
