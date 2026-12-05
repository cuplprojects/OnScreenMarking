import React, { useEffect, useState } from "react";
import { FileText, ChevronLeft, AlertCircle } from "lucide-react";

/**
 * Validates and sanitizes the Question Paper PDF URL.
 * Only allows relative paths or origins matching window.location or VITE_API_URL.
 * Rejects javascript:, data:, and untrusted external domains to prevent iframe phishing.
 */
export const sanitizeIframeUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();

  // Disallow javascript:, data:, vbscript:
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return '';
  }

  // If absolute URL, ensure it is on the same origin or API origin
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
      const apiEnv = import.meta.env.VITE_API_URL || '';
      const apiOrigin = apiEnv.startsWith('http') ? new URL(apiEnv).origin : appOrigin;

      if (parsed.origin !== appOrigin && parsed.origin !== apiOrigin) {
        console.warn('Blocked untrusted external iframe origin:', parsed.origin);
        return '';
      }
      return trimmed;
    } catch {
      return '';
    }
  }

  // Safe relative path
  const apiBase = (import.meta.env.VITE_API_URL || '').replace(/\/api\/?$/, '');
  return `${apiBase}/${trimmed.replace(/^\//, '')}`;
};

export const QuestionPaperViewer = ({
  effectiveQpPdfUrl,
  isQpCollapsed,
  qpWidth,
  qpDragRef,
  onCollapse,
  onDragStart
}) => {
  const safeUrl = sanitizeIframeUrl(effectiveQpPdfUrl);
  const [blobUrl, setBlobUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if (!safeUrl || isQpCollapsed) {
      return;
    }

    let isCancelled = false;
    let createdObjectUrl = "";

    const loadPdf = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const token = typeof window !== "undefined"
          ? (localStorage.getItem("token") || sessionStorage.getItem("token"))
          : null;
        const response = await fetch(safeUrl, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}`, "X-Session-Id": token } : {}
        });

        if (!response.ok) {
          throw new Error(`Unable to load Question Paper (${response.status})`);
        }

        const pdfBlob = await response.blob();
        createdObjectUrl = URL.createObjectURL(pdfBlob);
        if (!isCancelled) {
          setBlobUrl(createdObjectUrl);
        } else {
          URL.revokeObjectURL(createdObjectUrl);
        }
      } catch (err) {
        if (!isCancelled) {
          setBlobUrl("");
          setLoadError(err?.message || "Failed to load Question Paper PDF");
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    loadPdf();

    return () => {
      isCancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [safeUrl, isQpCollapsed]);

  if (!safeUrl || isQpCollapsed) return null;

  return (
    <>
      <section
        className="shrink-0 bg-white rounded-lg shadow-md border border-gray-200 overflow-hidden flex flex-col transition-none"
        style={{ width: qpWidth }}
      >
        <div className="bg-gray-900 text-white px-3 py-2 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <FileText size={14} className="text-teal-400" />
            <h3 className="font-semibold text-xs uppercase tracking-wide">Question Paper</h3>
          </div>
          <button 
            type="button"
            onClick={onCollapse}
            className="p-1 hover:bg-gray-800 text-gray-300 hover:text-white rounded transition-colors flex items-center gap-1 text-[11px] cursor-pointer"
            title="Collapse Question Paper"
          >
            <ChevronLeft size={16} />
            <span className="hidden sm:inline">Collapse</span>
          </button>
        </div>
        <div className="flex-1 bg-gray-100 relative">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center text-gray-500 text-xs gap-2 p-4">
              <div className="w-7 h-7 rounded-full border-2 border-teal-200 border-t-teal-600 animate-spin" />
              <span>Loading Question Paper...</span>
            </div>
          ) : loadError ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-red-600 text-xs gap-2 p-4">
              <AlertCircle size={22} className="text-red-500" />
              <span className="font-semibold">{loadError}</span>
            </div>
          ) : blobUrl ? (
            <iframe 
              src={blobUrl}
              className="w-full h-full border-0"
              title="Question Paper"
            />
          ) : null}
        </div>
      </section>

      {/* Drag handle to resize QP panel */}
      <div
        ref={qpDragRef}
        onMouseDown={onDragStart}
        className="w-1.5 shrink-0 rounded-full cursor-col-resize bg-gray-200 hover:bg-teal-400 active:bg-teal-500 transition-colors self-stretch relative group"
        title="Drag to resize Question Paper panel"
      >
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
          <span className="w-1 h-1 rounded-full bg-teal-600" />
          <span className="w-1 h-1 rounded-full bg-teal-600" />
          <span className="w-1 h-1 rounded-full bg-teal-600" />
        </div>
      </div>
    </>
  );
};
export default QuestionPaperViewer;
