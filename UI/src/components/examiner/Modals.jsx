import React, { useState, useEffect } from "react";
import { Type, X, AlertCircle } from "lucide-react";

export const RemarksModal = ({ isOpen, remarks, onClose, onSave, readOnly = false }) => {
  const [localRemarks, setLocalRemarks] = useState(remarks);

  useEffect(() => {
    setLocalRemarks(remarks);
  }, [remarks, isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-[80] p-4">
      <div className="bg-white rounded-xl border border-gray-200 shadow-2xl w-full max-w-md animate-in zoom-in-95 duration-150 overflow-hidden">
        <div className="bg-gray-900 text-white px-4 py-3 flex justify-between items-center">
          <div className="flex items-center gap-2">
            <Type size={16} className="text-teal-400" />
            <h3 className="font-bold text-sm uppercase tracking-wide">Examiner Remarks</h3>
          </div>
          <button 
            onClick={onClose}
            className="text-gray-400 hover:text-white p-1 rounded hover:bg-gray-800 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-xs text-gray-600">
            {readOnly
              ? "Examiner feedback recorded for this answer script:"
              : "Provide overall feedback or observations for this answer script:"}
          </p>
          <textarea
            value={localRemarks}
            onChange={(e) => {
              if (!readOnly) setLocalRemarks(e.target.value);
            }}
            readOnly={readOnly}
            disabled={readOnly}
            placeholder={readOnly ? "No remarks recorded." : "Enter feedback or examiner observations..."}
            className={`w-full p-3 border border-gray-300 rounded-lg bg-gray-50 text-sm font-medium outline-none transition-all ${
              readOnly
                ? "text-gray-700 cursor-default"
                : "focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-100"
            }`}
            rows="4"
            autoFocus={!readOnly}
          />
          <div className="flex justify-end gap-2 pt-2">
            {readOnly ? (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                Close
              </button>
            ) : (
              <button
                onClick={() => {
                  onSave(localRemarks);
                  onClose();
                }}
                className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-xs font-bold transition-colors shadow-sm cursor-pointer"
              >
                Save Remarks
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const GroupSwitchModal = ({
  modalData,
  questionMarks,
  onConfirmSwitch,
  onClose
}) => {
  if (!modalData) return null;
  const {
    targetQuestion,
    conflictingQuestion,
    groupCode,
    conflictingParts,
    conflictItems,
    limitCount,
    sectionName,
    isSectionLimit
  } = modalData;

  const formatPart = (p) => (p && p !== 'Part' ? (String(p).startsWith('(') ? p : `(${p})`) : '');
  const targetLabel = targetQuestion?.part && targetQuestion.part !== 'Part'
    ? `${targetQuestion.questionNo}${formatPart(targetQuestion.part)}`
    : targetQuestion?.questionNo;

  // Build list of awarded questions user can choose to clear (supports both 3-of-5 attempt limit & multi-question/single-question groups)
  const itemsToDisplay = Array.isArray(conflictItems) && conflictItems.length > 0
    ? conflictItems
    : (conflictingQuestion
        ? [{
            questionNo: conflictingQuestion.questionNo,
            parts: conflictingParts && conflictingParts.length > 0 ? conflictingParts : [conflictingQuestion]
          }]
        : []);

  const resolvedLimit = limitCount || 1;
  const headerSubtitle = isSectionLimit
    ? `${sectionName || 'This section'} allows only ${resolvedLimit} question${resolvedLimit > 1 ? 's' : ''} to be awarded marks`
    : `Optional Group ${groupCode} allows only ${resolvedLimit} question${resolvedLimit > 1 ? 's' : ''} to be evaluated`;

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-[80] p-4">
      <div className="bg-white rounded-xl shadow-2xl border border-gray-200 max-w-md w-full p-5 animate-in zoom-in-95 duration-150">
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
            <AlertCircle size={22} className="text-amber-600" />
          </div>
          <div>
            <h3 className="font-bold text-gray-900 text-sm">Switch & Award Marks to Question {targetLabel}?</h3>
            <p className="text-xs text-gray-500">{headerSubtitle}</p>
          </div>
        </div>

        <div className="bg-amber-50/80 border border-amber-200 rounded-lg p-3 text-xs text-gray-700 mb-3 space-y-2">
          <p className="font-semibold text-gray-800">
            You have already awarded marks to {itemsToDisplay.length} question{itemsToDisplay.length > 1 ? 's' : ''}, and only {resolvedLimit} can be awarded. Clear one below to award marks to <strong>Question {targetLabel}</strong>:
          </p>

          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
            {itemsToDisplay.map((item) => {
              const partsList = item.parts || [];
              const totalMarks = partsList.reduce((sum, p) => sum + (Number(questionMarks[p.questionId]?.marksAwarded) || 0), 0);
              const partBreakdown = partsList
                .filter(p => p.part && p.part !== 'Part')
                .map(p => `${p.questionNo}${formatPart(p.part)}: ${Number(questionMarks[p.questionId]?.marksAwarded) || 0}m`);
              const qLabel = partBreakdown.length > 0
                ? `Q${item.questionNo} (${partBreakdown.join(', ')})`
                : `Q${item.questionNo}`;

              return (
                <div
                  key={item.questionNo}
                  className="flex items-center justify-between gap-2 bg-white border border-amber-200/80 rounded-lg px-2.5 py-2 shadow-2xs"
                >
                  <div className="min-w-0">
                    <span className="font-bold text-gray-900 block truncate">{qLabel}</span>
                    <span className="text-[11px] font-bold text-teal-700">{totalMarks} marks awarded</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onConfirmSwitch(targetQuestion, partsList[0] || item, partsList);
                      onClose();
                    }}
                    className="px-2.5 py-1.5 text-[11px] font-bold text-white bg-teal-600 hover:bg-teal-700 rounded-md shadow-2xs transition-colors cursor-pointer shrink-0"
                  >
                    Clear Q{item.questionNo}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
