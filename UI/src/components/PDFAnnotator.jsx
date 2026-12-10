import { useState, useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import { RotateCcw, Copy, Type, ZoomIn, ZoomOut, Check, X, Undo, Move, Trash2, FileText, ChevronLeft, ChevronRight, ChevronDown, ChevronUp, Edit3, Pencil, Minus, Plus, AlertTriangle, Bold, Italic } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import message from '../services/messageService';

// Set up PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

const isStandaloneOptionalCode = (code) => {
  if (!code) return true;
  const norm = String(code).trim().toUpperCase();
  return !norm || norm === '__OPTIONAL__' || norm.endsWith('-OPTIONAL');
};

const PDFAnnotator = forwardRef(({ onAnnotationsChange, currentQuestion, currentQuestionId, onNextQuestion, onSelectQuestion, maxMarks, sections = [], pdfUrl, scriptId, examinerId, readOnly, showAnnotationTools = true, onToggleQp, isQpOpen, onTotalPagesChange, canAttemptQuestion, getQuestionBlockedReason, questionMarks = {}, onSetQuestionSkipped, onAttemptConflict }, ref) => {
  const canvasRef = useRef(null);
  const canvasContainerRef = useRef(null);
  const panStateRef = useRef({ isPanning: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });
  const [isDrawing, setIsDrawing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [draggedItem, setDraggedItem] = useState(null);
  const [tool, setTool] = useState(null);
  const [color, setColor] = useState('#FF0000');
  const [lineWidth, setLineWidth] = useState(2);
  const [annoSize, setAnnoSize] = useState(48);
  const [annoBold, setAnnoBold] = useState(true);
  const [annoItalic, setAnnoItalic] = useState(false);
  const DEFAULT_MARK_ANNO_SIZE = 48;
  const DEFAULT_MARK_ANNO_BOLD = true;
  const FIXED_MARK_SYMBOL_SIZE = 18;
  const isMarkAnno = (anno) => Boolean(anno?.questionId && (anno.marks !== undefined || anno.isSkipped));
  const [selectedText, setSelectedText] = useState('');
  const canvasContextRef = useRef(null);
  const [imageSource, setImageSource] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 600 });
  const [pdfPages, setPdfPages] = useState([]);
  const [currentPage, setCurrentPage] = useState(0);
  const [showTextInput, setShowTextInput] = useState(false);
  const [annotations, setAnnotations] = useState([]);
  const [selectedAnno, setSelectedAnno] = useState(null);
  const [textInput, setTextInput] = useState('');
  const [textPosition, setTextPosition] = useState({ x: 0, y: 0 });
  const [currentPath, setCurrentPath] = useState([]);
  const [showMarkPopup, setShowMarkPopup] = useState(false);
  const [markInput, setMarkInput] = useState('');
  const [stepName, setStepName] = useState('');
  const [pendingAnno, setPendingAnno] = useState(null);
  const [isSkipped, setIsSkipped] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pageLoading, setPageLoading] = useState(false);
  const [pdfError, setPdfError] = useState(null);
  const [isToolbarOpen, setIsToolbarOpen] = useState(true);

  const resolvedExaminerKey = (() => {
    if (examinerId) return String(examinerId);
    try {
      const storedUser = localStorage.getItem('user');
      if (storedUser) {
        const parsed = JSON.parse(storedUser);
        if (parsed?.id) return String(parsed.id);
      }
    } catch { }
    return 'default';
  })();
  const pageFilterStorageKey = `osm_page_bubble_filter_${resolvedExaminerKey}`;
  const [pageBubbleFilter, setPageBubbleFilter] = useState(() => {
    try {
      const saved = localStorage.getItem(`osm_page_bubble_filter_${resolvedExaminerKey}`);
      return saved === 'annotated' || saved === 'unannotated' ? saved : 'all';
    } catch {
      return 'all';
    }
  });

  useEffect(() => {
    try {
      const saved = localStorage.getItem(pageFilterStorageKey);
      if (saved === 'annotated' || saved === 'unannotated' || saved === 'all') {
        setPageBubbleFilter(saved);
      }
    } catch { }
  }, [pageFilterStorageKey]);

  const handleChangePageBubbleFilter = (nextFilter) => {
    setPageBubbleFilter(nextFilter);
    try {
      localStorage.setItem(pageFilterStorageKey, nextFilter);
    } catch { }
  };
  const pdfDocRef = useRef(null);
  const pdfPagesRef = useRef([]);
  const renderingPagesRef = useRef(new Set());
  const pageBubbleStripRef = useRef(null);

  useEffect(() => {
    const strip = pageBubbleStripRef.current;
    if (!strip) return;
    const activeBtn = strip.querySelector(`[data-page-bubble="${currentPage}"]`);
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [currentPage, pdfPages.length]);

  // Blank-page and skipped-question helpers
  const isPageMarkedBlank = (pageIndex, annos = annotations) =>
    annos.some(anno => anno.type === 'blank_page' && (anno.page ?? 0) === pageIndex);

  const isCurrentPageBlank = isPageMarkedBlank(currentPage);
  const isFirstPage = currentPage === 0;

  // Notify parent of total pages
  useEffect(() => {
    if (pdfPages.length > 0 && onTotalPagesChange) {
      onTotalPagesChange(pdfPages.length);
    }
  }, [pdfPages.length, onTotalPagesChange]);

  // Clean up drag state when switching to a drawing tool
  useEffect(() => {
    if (tool && tool !== 'move') {
      setIsDragging(false);
      setDraggedItem(null);
    }
    if (tool === 'pen') {
      setSelectedAnno(null);
    }
  }, [tool]);

  // Clear active tools & selection on first page (cover sheet) or blank pages
  useEffect(() => {
    if (isFirstPage) {
      if (tool) setTool(null);
      setSelectedAnno(null);
      setIsDragging(false);
      setDraggedItem(null);
      setIsDrawing(false);
      setCurrentPath([]);
      setShowTextInput(false);
    } else if (isCurrentPageBlank && tool && tool !== 'move') {
      setTool(null);
    }
  }, [isFirstPage, isCurrentPageBlank, tool]);

  // Expose PDF generation and uploading to the parent component
  // Helper function to check if a position overlaps with existing annotations
  const findNonOverlappingPosition = (initialX, initialY, pageNum, minDistance = 100) => {
    let x = initialX;
    let y = initialY;
    const maxAttempts = 20;
    let attempt = 0;

    // Get all annotations on the same page that have coordinates
    const pageAnnotations = annotations.filter(a => 
      a.page === pageNum && a.x !== undefined && a.y !== undefined
    );

    while (attempt < maxAttempts) {
      let hasOverlap = false;

      // Check distance to all existing annotations
      for (const anno of pageAnnotations) {
        const distance = Math.sqrt(Math.pow(anno.x - x, 2) + Math.pow(anno.y - y, 2));
        if (distance < minDistance) {
          hasOverlap = true;
          break;
        }
      }

      if (!hasOverlap) {
        return { x, y }; // Found a good position
      }

      // Try a new position in a spiral pattern
      attempt++;
      const angle = (attempt * 137.5) * (Math.PI / 180); // Golden angle for better distribution
      const radius = 30 * attempt;
      x = initialX + radius * Math.cos(angle);
      y = initialY + radius * Math.sin(angle);

      // Keep within canvas bounds
      const maxWidth = canvasSize.width || 800;
      const maxHeight = canvasSize.height || 600;
      x = Math.max(50, Math.min(maxWidth - 50, x));
      y = Math.max(50, Math.min(maxHeight - 50, y));
    }

    return { x, y }; // Return last attempt if all fail
  };

  const resolveQuestion = (target) => {
    if (target && typeof target === 'object' && target.questionNo !== undefined) {
      return target;
    }
    if (!target) return currentQuestion || null;
    const str = String(target).trim().toLowerCase();
    for (const sec of sections) {
      for (const q of (sec.questions || [])) {
        if (String(q.questionId).toLowerCase() === str) return q;
        const full = q.part ? `${q.questionNo}${q.part}`.toLowerCase() : String(q.questionNo).toLowerCase();
        if (full === str) return q;
      }
    }
    for (const sec of sections) {
      for (const q of (sec.questions || [])) {
        if (String(q.questionNo).toLowerCase() === str) return q;
      }
    }
    return currentQuestion || null;
  };

  useImperativeHandle(ref, () => ({
    generateEvaluatedPdf: async (mId) => {
      try {
        if (pdfPages.length === 0) return "";
        
        const { jsPDF } = await import('jspdf');
        
        // Setup PDF with identical dimensions
        const pdf = new jsPDF({
          orientation: canvasSize.width > canvasSize.height ? 'landscape' : 'portrait',
          unit: 'px',
          format: [canvasSize.width, canvasSize.height]
        });

        for (let i = 0; i < pdfPages.length; i++) {
          const tempCanvas = document.createElement('canvas');
          tempCanvas.width = canvasSize.width;
          tempCanvas.height = canvasSize.height;
          const tempCtx = tempCanvas.getContext('2d');
          
          // Clear background
          tempCtx.fillStyle = '#ffffff';
          tempCtx.fillRect(0, 0, tempCanvas.width, tempCanvas.height);
          
          // Draw clean page image (render on demand if not yet cached)
          let pageCanvas = pdfPages[i];
          if (!pageCanvas && pdfDocRef.current) {
            pageCanvas = await renderPageCanvas(i);
          }
          if (pageCanvas) {
            tempCtx.drawImage(pageCanvas, 0, 0, tempCanvas.width, tempCanvas.height);
          }
          
          // Draw annotations at standard zoom scale of 1
          annotations
            .filter(anno => anno.page === undefined || anno.page === i)
            .forEach(anno => {
              drawAnnotation(tempCtx, anno, 1);
            });

          // Draw dynamic evaluation summary at top right of the front page (page index 0)
          if (i === 0) {
            drawSummaryStamp(tempCtx, 1);
          }

          const imgData = tempCanvas.toDataURL('image/jpeg', 0.95);
          
          if (i > 0) {
            pdf.addPage([canvasSize.width, canvasSize.height], canvasSize.width > canvasSize.height ? 'landscape' : 'portrait');
          }
          pdf.addImage(imgData, 'JPEG', 0, 0, canvasSize.width, canvasSize.height);
        }

        const pdfBlob = pdf.output('blob');
        const formData = new FormData();
        formData.append('file', pdfBlob, `evaluated_${scriptId}.pdf`);

        const uploadUrl = mId 
          ? `${import.meta.env.VITE_API_URL}/upload?markingId=${mId}`
          : `${import.meta.env.VITE_API_URL}/upload`;

        const uploadResponse = await fetch(uploadUrl, {
          method: 'POST',
          credentials: 'include',
          body: formData
        });
        
        const uploadResult = await uploadResponse.json();
        return uploadResult.url || "";
      } catch (err) {
        console.error("Failed to generate evaluated PDF:", err);
        return "";
      }
    },
    getTotalPages: () => pdfPages.length,
    getAnnotations: () => annotations,
    navigateToQuestionPage: (target) => {
      setShowMarkPopup(false);
      setPendingAnno(null);
      const qObj = resolveQuestion(target);
      const qMasterId = qObj?.questionId;
      const qLabel = qObj?.part ? `${qObj.questionNo}${qObj.part}` : String(qObj?.questionNo || target);
      const existing = annotations.find(a => 
        ((qMasterId && a.questionMasterId === qMasterId) || String(a.questionId).toLowerCase() === qLabel.toLowerCase() || String(a.questionId) === String(target)) && 
        (a.marks !== undefined || a.isSkipped)
      );
      if (existing && existing.page !== undefined && existing.page !== currentPage) {
        setCurrentPage(existing.page);
      }
    },
    openMarkModalForQuestion: (target) => {
      if (readOnly) return;
      const qObj = resolveQuestion(target);
      const qMasterId = qObj ? qObj.questionId : null;
      const qNo = qObj ? qObj.questionNo : target;
      const part = qObj?.part || '';
      const qLabel = part ? `${qNo}${part}` : String(qNo);

      const activeSectionName = sections.find(sec => 
        sec.questions?.some(q => (qMasterId && q.questionId === qMasterId) || q.questionNo === qNo)
      )?.name || (sections[0]?.name || '');

      // Check if an annotation for this question already exists
      const existing = annotations.find(a => 
        ((qMasterId && a.questionMasterId === qMasterId) || String(a.questionId).toLowerCase() === qLabel.toLowerCase() || String(a.questionId) === String(target)) && 
        (a.marks !== undefined || a.isSkipped)
      );

      const isExistingSkipped = Boolean(qMasterId && questionMarks?.[qMasterId]?.isSkipped);

      if (existing) {
        // Navigate to the page of the existing annotation and open the mark modal in edit mode
        if (existing.page !== undefined && existing.page !== currentPage) {
          setCurrentPage(existing.page);
        }
        setPendingAnno(existing);
        setMarkInput(existing.marks !== undefined ? String(existing.marks) : '');
        setStepName(existing.stepName || activeSectionName);
        setIsSkipped(!!existing.isSkipped);
        setShowMarkPopup(true);
        return;
      }

      if (isFirstPage && !isExistingSkipped) {
        message.warning("Annotations are disabled on the first page (cover sheet). Please move to Page 2 or later before marking.");
        return;
      }

      if (isPageMarkedBlank(currentPage) && !isExistingSkipped) {
        message.warning("This page is marked as Blank. Switch to another page or remove the Blank mark before marking.");
        return;
      }

      // Calculate a good position that doesn't overlap with existing annotations
      const initialX = (canvasSize.width || 800) / 2;
      const initialY = (canvasSize.height || 600) / 3;
      const { x, y } = findNonOverlappingPosition(initialX, initialY, currentPage);

      const centerAnno = {
        type: 'tick',
        x,
        y,
        color: '#00AA00',
        lineWidth: 2,
        size: DEFAULT_MARK_ANNO_SIZE,
        bold: DEFAULT_MARK_ANNO_BOLD,
        italic: annoItalic,
        questionId: qLabel,
        questionMasterId: qMasterId,
        questionNo: qNo,
        part: part,
        maxMarks: qObj?.marks,
        stepName: activeSectionName,
        page: currentPage,
        id: Date.now()
      };

      setPendingAnno(centerAnno);
      setShowMarkPopup(true);
      setMarkInput('');
      setStepName(activeSectionName);
      const cannotAttempt = canAttemptQuestion && !canAttemptQuestion(qObj || qLabel);
      setIsSkipped(isExistingSkipped || cannotAttempt);
    },
    clearQuestionMarks: (target) => {
      const qObj = resolveQuestion(target);
      const qMasterId = qObj?.questionId;
      const qLabel = qObj?.part ? `${qObj.questionNo}${qObj.part}` : String(qObj?.questionNo || target);
      const updated = annotations.filter(a => {
        const matches = (qMasterId && a.questionMasterId === qMasterId) ||
                        String(a.questionId).toLowerCase() === qLabel.toLowerCase() ||
                        String(a.questionId) === String(target);
        return !(matches && (a.marks !== undefined || a.isSkipped));
      });
      setAnnotations(updated);
      saveAnnotationsToStorage(updated);
      onAnnotationsChange?.(updated);
      setShowMarkPopup(false);
      setPendingAnno(null);
      setMarkInput('');
      setIsSkipped(false);
    },
    syncAnnotations: (externalAnnotations = null) => {
      if (Array.isArray(externalAnnotations)) {
        const cleaned = cleanAndDeduplicateAnnotations(externalAnnotations);
        setAnnotations(cleaned);
        saveAnnotationsToStorage(cleaned);
        return;
      }
      if (scriptId) {
        const saved = sessionStorage.getItem(`annotations_${scriptId}`);
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            const cleaned = cleanAndDeduplicateAnnotations(parsed);
            setAnnotations(cleaned);
          } catch (e) {}
        }
      }
    }
  }));

  // Helper to fit zoom to container width (Shrink to Fit)
  const fitZoomToContainer = (pageWidth) => {
    setTimeout(() => {
      const container = canvasRef.current?.parentNode;
      if (container) {
        const containerWidth = container.clientWidth - 32; // subtract padding
        if (containerWidth > 0 && pageWidth > 0) {
          const fitZoom = Math.min(1, containerWidth / pageWidth);
          setZoom(parseFloat(fitZoom.toFixed(2)));
        }
      }
    }, 150);
  };

  const removeQuestionMarkAnnotations = (annos, qMasterId, qId) =>
    annos.filter(a => {
      const matches = (qMasterId && a.questionMasterId === qMasterId) ||
                      (qId !== undefined && qId !== null && String(a.questionId).toLowerCase() === String(qId).toLowerCase());
      return !(matches && (a.marks !== undefined || a.isSkipped));
    });

  // Ensure non-mark annotations (pen/text) never carry questionId badges,
  // skipped questions never leave canvas annotations, blank pages contain no other annotations,
  // and only ONE allocated marks annotation exists per question.
  const cleanAndDeduplicateAnnotations = (annos) => {
    if (!Array.isArray(annos)) return [];
    const blankPages = new Set(annos.filter(a => a.type === 'blank_page').map(a => a.page ?? 0));
    const seenBlankPages = new Set();
    const seenQuestionIds = new Set();
    const result = [];
    // Process backwards to keep only the latest mark annotation for each questionId
    for (let i = annos.length - 1; i >= 0; i--) {
      const item = { ...annos[i] };
      const pageIdx = item.page ?? 0;

      if (item.type === 'blank_page') {
        if (!seenBlankPages.has(pageIdx)) {
          seenBlankPages.add(pageIdx);
          result.push(item);
        }
        continue;
      }

      // Pages marked as blank cannot contain any other annotations
      if (blankPages.has(pageIdx)) {
        continue;
      }

      // Skipped questions must not have canvas annotations
      if (item.isSkipped) {
        continue;
      }

      if (item.type === 'pen' || item.type === 'text') {
        delete item.questionId;
        delete item.stepName;
        result.push(item);
      } else if (item.questionId !== undefined) {
        // ANY annotation with a questionId should be deduplicated per unique question part
        const qKey = item.questionMasterId ? `m_${item.questionMasterId}` : String(item.questionId).toLowerCase();
        if (!seenQuestionIds.has(qKey)) {
          seenQuestionIds.add(qKey);
          if (!item.styleCustomized) {
            item.size = DEFAULT_MARK_ANNO_SIZE;
            item.bold = DEFAULT_MARK_ANNO_BOLD;
          }
          result.push(item);
        }
        // Older duplicates of this question mark are omitted
      } else {
        result.push(item);
      }
    }
    return result.reverse();
  };

  // Helper to save annotations to storage
  const saveAnnotationsToStorage = (updatedAnnos) => {
    if (scriptId) {
      sessionStorage.setItem(`annotations_${scriptId}`, JSON.stringify(updatedAnnos));
    }
  };

  // Sync annotations from sessionStorage based on scriptId
  useEffect(() => {
    if (scriptId) {
      const saved = sessionStorage.getItem(`annotations_${scriptId}`);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          const cleaned = cleanAndDeduplicateAnnotations(parsed);
          setAnnotations(cleaned);
          saveAnnotationsToStorage(cleaned);
          onAnnotationsChange?.(cleaned, { isInitialSync: true });
        } catch (e) {
          console.error("Failed to parse annotations from sessionStorage:", e);
        }
      } else {
        setAnnotations([]);
      }
      setSelectedAnno(null);
    }
  }, [scriptId]);

  // Global hotkeys
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      if (!readOnly && (e.key === 'Delete' || e.key === 'Backspace') && selectedAnno) {
        const updated = annotations.filter(anno => anno.id !== selectedAnno.id);
        setAnnotations(updated);
        saveAnnotationsToStorage(updated);
        onAnnotationsChange?.(updated);
        setSelectedAnno(null);
      }
      
      if (e.key === 'ArrowLeft') {
        setCurrentPage(prev => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight') {
        setCurrentPage(prev => Math.min(pdfPages.length - 1, prev + 1));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [readOnly, selectedAnno, annotations, pdfPages.length]);

  // Mouse Wheel Zooming
  useEffect(() => {
    const container = canvasContainerRef.current;
    if (!container) return;

    const handleWheel = (e) => {
      // Zoom unconditionally on wheel
      e.preventDefault();
      if (e.deltaY < 0) {
        setZoom(prev => parseFloat(Math.min(prev + 0.1, 3.0).toFixed(1)));
      } else {
        setZoom(prev => parseFloat(Math.max(prev - 0.1, 0.2).toFixed(1)));
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, []);

  // Render an individual page to an offscreen canvas and cache it
  const renderPageCanvas = async (pageIndex) => {
    if (!pdfDocRef.current || pageIndex < 0 || pageIndex >= pdfDocRef.current.numPages) {
      return null;
    }
    if (pdfPagesRef.current[pageIndex]) {
      return pdfPagesRef.current[pageIndex];
    }
    if (renderingPagesRef.current.has(pageIndex)) {
      return null;
    }

    renderingPagesRef.current.add(pageIndex);
    try {
      const page = await pdfDocRef.current.getPage(pageIndex + 1);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const context = canvas.getContext('2d');

      await page.render({
        canvasContext: context,
        viewport: viewport,
      }).promise;

      pdfPagesRef.current[pageIndex] = canvas;
      return canvas;
    } catch (err) {
      console.error(`Failed to render PDF page ${pageIndex + 1}:`, err);
      return null;
    } finally {
      renderingPagesRef.current.delete(pageIndex);
    }
  };

  // Clean up PDF.js document on unmount
  useEffect(() => {
    return () => {
      if (pdfDocRef.current) {
        try {
          pdfDocRef.current.destroy();
        } catch (e) {}
      }
    };
  }, []);

  // Auto-load PDF from URL with Lazy Loading:
  // Immediately render only Page 1 so examiner can begin working in < 1 second.
  // Other pages are rendered on-demand when navigated to, with background prefetching.
  useEffect(() => {
    if (pdfUrl) {
      loadPdfFromUrl(pdfUrl);
    }
  }, [pdfUrl]);

  const loadPdfFromUrl = async (url) => {
    try {
      setLoadingPdf(true);
      setPdfError(null);

      if (pdfDocRef.current) {
        try {
          pdfDocRef.current.destroy();
        } catch (e) {}
        pdfDocRef.current = null;
      }
      pdfPagesRef.current = [];
      setPdfPages([]);

      const token = localStorage.getItem('token') || sessionStorage.getItem('token');
      const headers = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const response = await fetch(url, {
        credentials: 'include',
        headers
      });

      if (!response.ok) {
        const errorMsg = response.status === 403 
          ? "Access Denied: You are not authorized to view this script PDF."
          : (response.status === 401
              ? "Authentication required. Please log in to view this script."
              : `Failed to load script PDF (HTTP ${response.status})`);
        throw new Error(errorMsg);
      }

      const arrayBuffer = await response.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({
        data: arrayBuffer,
        isEvalSupported: false
      }).promise;

      pdfDocRef.current = pdf;
      const numPages = pdf.numPages;
      const initialPages = new Array(numPages).fill(null);
      pdfPagesRef.current = initialPages;

      // Render ONLY the first page immediately
      const firstCanvas = await renderPageCanvas(0);
      initialPages[0] = firstCanvas;
      pdfPagesRef.current = initialPages;

      setPdfPages([...initialPages]);
      setCurrentPage(0);
      setImageSource(null);
      if (firstCanvas) {
        setCanvasSize({ width: firstCanvas.width, height: firstCanvas.height });
        fitZoomToContainer(firstCanvas.width);
      }

      // Hide loading spinner right away — first page is ready for marking!
      setLoadingPdf(false);

      // Proactively pre-render Page 2 in background if it exists
      if (numPages > 1) {
        renderPageCanvas(1).then((secondCanvas) => {
          if (secondCanvas) {
            initialPages[1] = secondCanvas;
            pdfPagesRef.current = initialPages;
            setPdfPages([...initialPages]);
          }
        }).catch(() => {});
      }
    } catch (err) {
      console.error("Failed to load PDF:", err);
      setPdfError(err.message || "Failed to load script PDF.");
      setLoadingPdf(false);
    }
  };

  // Ensure current page is rendered on demand and prefetch next page
  useEffect(() => {
    if (!pdfDocRef.current || pdfPages.length === 0) return;

    let isMounted = true;

    const ensureCurrentAndPrefetchNext = async () => {
      // If current page is not yet rendered, render it now
      if (!pdfPagesRef.current[currentPage]) {
        setPageLoading(true);
        const canvas = await renderPageCanvas(currentPage);
        if (isMounted && canvas) {
          const updated = [...pdfPagesRef.current];
          updated[currentPage] = canvas;
          pdfPagesRef.current = updated;
          setPdfPages(updated);
          setCanvasSize({ width: canvas.width, height: canvas.height });
        }
        if (isMounted) setPageLoading(false);
      } else {
        const canvas = pdfPagesRef.current[currentPage];
        if (canvas) {
          setCanvasSize({ width: canvas.width, height: canvas.height });
        }
      }

      // Prefetch next page in the background
      const nextPage = currentPage + 1;
      if (nextPage < pdfDocRef.current.numPages && !pdfPagesRef.current[nextPage]) {
        renderPageCanvas(nextPage).then((canvas) => {
          if (isMounted && canvas) {
            const updated = [...pdfPagesRef.current];
            updated[nextPage] = canvas;
            pdfPagesRef.current = updated;
            setPdfPages(updated);
          }
        }).catch(() => {});
      }
    };

    ensureCurrentAndPrefetchNext();

    return () => {
      isMounted = false;
    };
  }, [currentPage, pdfPages.length]);

  // Sync stepName to first section name when sections are loaded
  useEffect(() => {
    if (sections.length > 0 && !stepName) {
      setStepName(sections[0].name);
    }
  }, [sections]);

  // Redraw everything whenever relevant state changes
  useEffect(() => {
    redrawCanvas();
  }, [imageSource, zoom, canvasSize, pdfPages, currentPage, annotations, currentPath, selectedAnno, showTextInput, showMarkPopup]);

  const redrawCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const context = canvas.getContext('2d');
    canvasContextRef.current = context;

    // Set canvas size
    canvas.width = canvasSize.width * zoom;
    canvas.height = canvasSize.height * zoom;

    // Clear canvas
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);

    // Draw PDF page or image
    if (pdfPages.length > 0 && pdfPages[currentPage]) {
      context.drawImage(pdfPages[currentPage], 0, 0, canvas.width, canvas.height);
    } else if (imageSource) {
      context.drawImage(imageSource, 0, 0, canvas.width, canvas.height);
    } else {
      // Draw placeholder
      context.fillStyle = '#f0f0f0';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#999';
      context.font = '16px Arial';
      context.textAlign = 'center';
      context.fillText('Upload Answer Sheet Image or PDF', canvas.width / 2, canvas.height / 2 - 20);
      context.fillText('(JPG, PNG, PDF)', canvas.width / 2, canvas.height / 2 + 20);
      return;
    }

    // Draw all annotations for current page
    annotations.filter(anno => anno.page === undefined || anno.page === currentPage).forEach(anno => {
      drawAnnotation(context, anno);
    });

    // Highlight selected annotation
    if (selectedAnno && (selectedAnno.page === undefined || selectedAnno.page === currentPage)) {
      context.save();
      context.strokeStyle = '#3b82f6';
      context.lineWidth = 1.5 * zoom;
      context.setLineDash([5 * zoom, 5 * zoom]);
      const px = selectedAnno.x !== undefined ? selectedAnno.x * zoom : (selectedAnno.points?.[0]?.x * zoom);
      const py = selectedAnno.y !== undefined ? selectedAnno.y * zoom : (selectedAnno.points?.[0]?.y * zoom);
      if (selectedAnno.type === 'text') {
        const tSize = (selectedAnno.fontSize || selectedAnno.size || 16) * zoom;
        const tBold = selectedAnno.bold !== undefined ? selectedAnno.bold : true;
        const tItalic = Boolean(selectedAnno.italic);
        context.font = `${tItalic ? 'italic ' : ''}${tBold ? 'bold ' : ''}${tSize}px Arial`;
        const measuredW = Math.max(40 * zoom, context.measureText(selectedAnno.text || '').width);
        context.strokeRect(px - 6 * zoom, py - tSize, measuredW + 12 * zoom, tSize + 10 * zoom);
      } else {
        const halfBox = (isMarkAnno(selectedAnno)
          ? FIXED_MARK_SYMBOL_SIZE * 1.55
          : Math.max(15, selectedAnno.size ? selectedAnno.size * 1.55 : (selectedAnno.lineWidth || 2) * 10 + 4)) * zoom;
        context.strokeRect(px - halfBox, py - halfBox, halfBox * 2, halfBox * 2);
      }
      context.setLineDash([]);
      context.restore();
    }

    // Draw current path if drawing
    if (currentPath.length > 1) {
      drawAnnotation(context, {
        type: 'pen',
        points: currentPath,
        color: color,
        lineWidth: lineWidth,
        bold: annoBold,
        italic: annoItalic
      });
    }

    // Draw dynamic evaluation summary at top right of the front page (page index 0)
    if (currentPage === 0) {
      drawSummaryStamp(context, zoom);
    }
  };

  const drawSummaryStamp = (ctx, drawZoom) => {
    // Aggregate section-wise marks using questionMarks (capped per-question values)
    // This ensures Section A (multi-annotation questions) shows correct totals
    const secTotals = {};
    sections.forEach(sec => {
      secTotals[sec.name] = 0;
    });

    const hasQuestionMarks = questionMarks && Object.keys(questionMarks).length > 0;

    if (hasQuestionMarks) {
      // Use the authoritative questionMarks state (same source as right-hand panel)
      sections.forEach(sec => {
        const sectionTotal = (sec.questions || []).reduce((sum, q) => {
          const mark = questionMarks[q.questionId];
          return sum + (mark && !mark.isSkipped ? mark.marksAwarded || 0 : 0);
        }, 0);
        secTotals[sec.name] = sectionTotal;
      });
    } else {
      // Fallback: aggregate from annotations (may over-count for multi-annotation questions)
      annotations.forEach(anno => {
        if (anno.marks !== undefined && !anno.isSkipped) {
          const sName = anno.stepName || (sections[0]?.name || '');
          if (sName) {
            secTotals[sName] = (secTotals[sName] || 0) + (anno.marks || 0);
          }
        }
      });
    }

    const grandTotal = Object.values(secTotals).reduce((sum, v) => sum + v, 0);

    ctx.save();
    const boxWidth = 220 * drawZoom;
    const boxHeight = (40 + (sections.length * 18) + 30) * drawZoom;
    const boxX = ctx.canvas.width - boxWidth - 30 * drawZoom;
    const boxY = 30 * drawZoom;

    // Translucent backing
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.fillRect(boxX, boxY, boxWidth, boxHeight);

    // Double border effect
    ctx.strokeStyle = '#D32F2F'; // Rich Deep Red
    ctx.lineWidth = 3 * drawZoom;
    ctx.strokeRect(boxX, boxY, boxWidth, boxHeight);
    
    ctx.strokeStyle = '#FFCDD2';
    ctx.lineWidth = 1 * drawZoom;
    ctx.strokeRect(boxX + 3 * drawZoom, boxY + 3 * drawZoom, boxWidth - 6 * drawZoom, boxHeight - 6 * drawZoom);

    // Header text
    ctx.fillStyle = '#D32F2F';
    ctx.font = `bold ${12 * drawZoom}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('ON-SCREEN EVALUATION', boxX + boxWidth / 2, boxY + 20 * drawZoom);

    // Divider line
    ctx.beginPath();
    ctx.moveTo(boxX + 15 * drawZoom, boxY + 28 * drawZoom);
    ctx.lineTo(boxX + boxWidth - 15 * drawZoom, boxY + 28 * drawZoom);
    ctx.strokeStyle = '#D32F2F';
    ctx.lineWidth = 1 * drawZoom;
    ctx.stroke();

    // Draw section totals
    ctx.textAlign = 'left';
    ctx.fillStyle = '#333333';
    ctx.font = `${11 * drawZoom}px Arial`;
    let lineY = boxY + 45 * drawZoom;
    sections.forEach(sec => {
      const sTotal = secTotals[sec.name] || 0;
      ctx.fillText(`${sec.name}:`, boxX + 20 * drawZoom, lineY);
      ctx.textAlign = 'right';
      ctx.font = `bold ${11 * drawZoom}px Arial`;
      ctx.fillText(`${sTotal} Marks`, boxX + boxWidth - 20 * drawZoom, lineY);
      ctx.textAlign = 'left';
      ctx.font = `${11 * drawZoom}px Arial`;
      lineY += 18 * drawZoom;
    });

    // Divider line for grand total
    ctx.beginPath();
    ctx.moveTo(boxX + 15 * drawZoom, lineY - 4 * drawZoom);
    ctx.lineTo(boxX + boxWidth - 15 * drawZoom, lineY - 4 * drawZoom);
    ctx.strokeStyle = '#E0E0E0';
    ctx.stroke();

    // Draw grand total
    ctx.fillStyle = '#D32F2F';
    ctx.font = `bold ${13 * drawZoom}px Arial`;
    ctx.fillText('GRAND TOTAL:', boxX + 20 * drawZoom, lineY + 12 * drawZoom);
    ctx.textAlign = 'right';
    ctx.font = `bold ${14 * drawZoom}px Arial`;
    ctx.fillText(`${grandTotal} Marks`, boxX + boxWidth - 20 * drawZoom, lineY + 12 * drawZoom);

    ctx.restore();
  };

  const drawAnnotation = (ctx, anno, drawZoom = zoom) => {
    if (!anno || anno.isSkipped) return;
    const isMark = isMarkAnno(anno);
    const baseLineWidth = anno.lineWidth || 2;
    const effectiveLineWidth = anno.bold ? Math.max(baseLineWidth * 1.75, baseLineWidth + 1.5) : baseLineWidth;
    const symbolSize = (isMark
      ? FIXED_MARK_SYMBOL_SIZE * 1.35
      : (anno.size ? anno.size * 1.35 : baseLineWidth * 10)) * drawZoom;

    ctx.strokeStyle = anno.color;
    ctx.fillStyle = anno.color;
    ctx.lineWidth = effectiveLineWidth * drawZoom;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
 
    switch (anno.type) {
      case 'tick':
        ctx.save();
        if (anno.italic) {
          const cx = anno.x * drawZoom;
          const cy = anno.y * drawZoom;
          ctx.translate(cx, cy);
          ctx.transform(1, 0, -0.25, 1, 0, 0);
          ctx.translate(-cx, -cy);
        }
        drawTick(ctx, anno.x * drawZoom, anno.y * drawZoom, symbolSize);
        ctx.restore();
        break;
      case 'cross':
        ctx.save();
        if (anno.italic) {
          const cx = anno.x * drawZoom;
          const cy = anno.y * drawZoom;
          ctx.translate(cx, cy);
          ctx.transform(1, 0, -0.25, 1, 0, 0);
          ctx.translate(-cx, -cy);
        }
        drawCross(ctx, anno.x * drawZoom, anno.y * drawZoom, symbolSize);
        ctx.restore();
        break;
      case 'text': {
        ctx.save();
        const fontSize = (anno.fontSize || anno.size || 16) * drawZoom;
        const isTextBold = anno.bold !== undefined ? anno.bold : true;
        const isTextItalic = Boolean(anno.italic);
        ctx.font = `${isTextItalic ? 'italic ' : ''}${isTextBold ? 'bold ' : ''}${fontSize}px Arial`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(anno.text, anno.x * drawZoom, anno.y * drawZoom);
        ctx.restore();
        break;
      }
      case 'blank_page':
        ctx.strokeStyle = '#FF0000';
        ctx.lineWidth = 4 * drawZoom;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(ctx.canvas.width, ctx.canvas.height);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 0, 0, 0.85)';
        ctx.font = `bold ${32 * drawZoom}px Arial`;
        ctx.textAlign = 'center';
        ctx.fillText('BLANK PAGE', ctx.canvas.width / 2, ctx.canvas.height / 2);
        break;
      case 'pen': {
        if (!anno.points || anno.points.length < 2) break;
        ctx.save();
        if (anno.italic) {
          const cx = anno.points[0].x * drawZoom;
          const cy = anno.points[0].y * drawZoom;
          ctx.translate(cx, cy);
          ctx.transform(1, 0, -0.22, 1, 0, 0);
          ctx.translate(-cx, -cy);
        }
        ctx.beginPath();
        ctx.moveTo(anno.points[0].x * drawZoom, anno.points[0].y * drawZoom);
        // Smooth bezier curve through points
        for (let i = 1; i < anno.points.length - 1; i++) {
          const midX = ((anno.points[i].x + anno.points[i + 1].x) / 2) * drawZoom;
          const midY = ((anno.points[i].y + anno.points[i + 1].y) / 2) * drawZoom;
          ctx.quadraticCurveTo(
            anno.points[i].x * drawZoom,
            anno.points[i].y * drawZoom,
            midX,
            midY
          );
        }
        // Draw to last point
        const last = anno.points[anno.points.length - 1];
        ctx.lineTo(last.x * drawZoom, last.y * drawZoom);
        ctx.stroke();
        ctx.restore();
        break;
      }
    }
 
    // Draw question tag label ONLY for annotations that represent allocated marks / evaluation
    if (anno.questionId && (anno.marks !== undefined || anno.isSkipped)) {
      ctx.save();

      // Scale pill proportionally with annotation size, bold, italic, and zoom
      const basePillScale = anno.size ? anno.size / 18 : 1;
      const pillScale = basePillScale * drawZoom;
      const FONT_SIZE = Math.max(2, 11 * pillScale);
      const PILL_PAD_X = 6 * pillScale;
      const PILL_PAD_Y = 4 * pillScale;
      const BADGE_R = 9 * pillScale;
      const BADGE_GAP = 4 * pillScale;
      const CORNER_R = 4 * pillScale;
      const isPillBold = anno.bold !== undefined ? Boolean(anno.bold) : true;
      const isPillItalic = Boolean(anno.italic);
      const BORDER_W = Math.max(0.5, (isPillBold ? 2.2 : 1.3) * Math.max(0.85, basePillScale * 0.9) * drawZoom);
      const fontPrefix = `${isPillItalic ? 'italic ' : ''}${isPillBold ? 'bold ' : ''}`;

      ctx.font = `${fontPrefix}${FONT_SIZE}px Arial`;
      ctx.textBaseline = 'middle';

      const isCorrect = anno.marks > 0;
      const isSkipped = anno.isSkipped;
      const themeColor = isSkipped ? '#FF8C00' : (isCorrect ? '#008000' : '#CC0000');

      // Compact label: S:A|Q:13 or Q:01a (marks are already shown in the left badge circle)
      let displayQ = anno.questionId;
      if (anno.questionNo !== undefined && anno.part !== undefined) {
        const padded = !isNaN(anno.questionNo) && Number(anno.questionNo) < 10 ? '0' + anno.questionNo : anno.questionNo;
        displayQ = anno.part ? `${padded}${anno.part}` : padded;
      } else if (!isNaN(anno.questionId) && Number(anno.questionId) < 10) {
        displayQ = '0' + anno.questionId;
      }
      const secAbbr = anno.stepName
        ? (anno.stepName.match(/section\s*(\w+)/i)?.[1] || anno.stepName.substring(0, 2)).toUpperCase()
        : '';
      const label = secAbbr ? `S:${secAbbr}|Q:${displayQ}` : `Q:${displayQ}`;

      // Annotation screen position
      const px = anno.x ? anno.x * drawZoom : (anno.points?.[0]?.x * drawZoom);
      const py = anno.y ? anno.y * drawZoom : (anno.points?.[0]?.y * drawZoom);

      const textW = ctx.measureText(label).width;
      // Total pill width = badge circle diameter + gap + text + padding
      const totalW = BADGE_R * 2 + BADGE_GAP + textW + PILL_PAD_X * 2;
      const totalH = Math.max(BADGE_R * 2, FONT_SIZE) + PILL_PAD_Y * 2;

      // RIGHT-ALIGNED: pill right edge anchors at px, pill grows leftward above the symbol
      const pillRight = px + 4 * pillScale;
      const pillLeft  = pillRight - totalW;
      const pillTop   = py - symbolSize - totalH - 4 * drawZoom;
      const pillCenterY = pillTop + totalH / 2;

      // Pill background
      ctx.fillStyle = isSkipped
        ? 'rgba(255,140,0,0.18)'
        : (isCorrect ? 'rgba(0,128,0,0.14)' : 'rgba(204,0,0,0.12)');
      ctx.beginPath();
      ctx.moveTo(pillLeft + CORNER_R, pillTop);
      ctx.lineTo(pillRight - CORNER_R, pillTop);
      ctx.quadraticCurveTo(pillRight, pillTop, pillRight, pillTop + CORNER_R);
      ctx.lineTo(pillRight, pillTop + totalH - CORNER_R);
      ctx.quadraticCurveTo(pillRight, pillTop + totalH, pillRight - CORNER_R, pillTop + totalH);
      ctx.lineTo(pillLeft + CORNER_R, pillTop + totalH);
      ctx.quadraticCurveTo(pillLeft, pillTop + totalH, pillLeft, pillTop + totalH - CORNER_R);
      ctx.lineTo(pillLeft, pillTop + CORNER_R);
      ctx.quadraticCurveTo(pillLeft, pillTop, pillLeft + CORNER_R, pillTop);
      ctx.closePath();
      ctx.fill();

      // Pill border
      ctx.strokeStyle = themeColor;
      ctx.lineWidth = BORDER_W;
      ctx.stroke();

      // Badge circle (left side of pill, marks number)
      const badgeCX = pillLeft + PILL_PAD_X + BADGE_R;
      ctx.beginPath();
      ctx.arc(badgeCX, pillCenterY, BADGE_R, 0, 2 * Math.PI);
      ctx.fillStyle = themeColor;
      ctx.fill();

      ctx.font = `${fontPrefix}${Math.max(1.5, 9 * pillScale)}px Arial`;
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.fillText(isSkipped ? 'S' : String(anno.marks ?? ''), badgeCX, pillCenterY);

      // Label text (right of badge)
      const textX = badgeCX + BADGE_R + BADGE_GAP;
      ctx.font = `${fontPrefix}${FONT_SIZE}px Arial`;
      ctx.fillStyle = themeColor;
      ctx.textAlign = 'left';
      ctx.fillText(label, textX, pillCenterY);

      ctx.restore();
    }
  };

  const drawTick = (ctx, x, y, size) => {
    ctx.beginPath();
    ctx.moveTo(x - size, y);
    ctx.lineTo(x - size / 3, y + size);
    ctx.lineTo(x + size, y - size);
    ctx.stroke();
  };

  const drawCross = (ctx, x, y, size) => {
    ctx.beginPath();
    ctx.moveTo(x - size, y - size);
    ctx.lineTo(x + size, y + size);
    ctx.moveTo(x + size, y - size);
    ctx.lineTo(x - size, y + size);
    ctx.stroke();
  };


  const findAnnotationAtPoint = (x, y, screenX, screenY) => {
    return [...annotations].reverse().find(anno => {
      if (anno.page !== undefined && anno.page !== currentPage) return false;
      if (anno.x !== undefined) {
        if (anno.type === 'text') {
          const textSize = anno.fontSize || anno.size || 16;
          const estW = Math.max(40, (anno.text?.length || 1) * textSize * 0.65);
          if (x >= anno.x - 12 && x <= anno.x + estW + 12 && y >= anno.y - textSize - 10 && y <= anno.y + 12) {
            return true;
          }
        }
        const hitRadius = Math.max(30, (anno.size || 20) * 1.6);
        const dist = Math.sqrt(Math.pow(anno.x - x, 2) + Math.pow(anno.y - y, 2));
        if (dist < hitRadius) return true;

        if (anno.questionId && (anno.marks !== undefined || anno.isSkipped)) {
          const pillScale = (anno.size ? anno.size / 18 : 1) * zoom;
          const FONT_SIZE = Math.max(2, 11 * pillScale);
          const PILL_PAD_X = 6 * pillScale;
          const PILL_PAD_Y = 4 * pillScale;
          const BADGE_R = 9 * pillScale;
          const BADGE_GAP = 4 * pillScale;
          const estimatedTextW = 95 * pillScale;
          const totalW = BADGE_R * 2 + BADGE_GAP + estimatedTextW + PILL_PAD_X * 2;
          const totalH = Math.max(BADGE_R * 2, FONT_SIZE) + PILL_PAD_Y * 2;

          const symSz = (FIXED_MARK_SYMBOL_SIZE * 1.35) * zoom;
          const px = anno.x * zoom;
          const py = anno.y * zoom;
          const pillRight = px + 4 * pillScale;
          const pillLeft  = pillRight - totalW;
          const pillTop   = py - symSz - totalH - 4 * zoom;
          const pillBot   = pillTop + totalH;

          return screenX >= pillLeft - 4 * zoom && screenX <= pillRight + 4 * zoom &&
                 screenY >= pillTop - 4 * zoom  && screenY <= pillBot  + 4 * zoom;
        }
        return false;
      }
      if (anno.points) {
        return anno.points.some(p => Math.sqrt(Math.pow(p.x - x, 2) + Math.pow(p.y - y, 2)) < 20);
      }
      return false;
    });
  };

  const selectExistingAnnotation = (item) => {
    setSelectedAnno(item);
    if (item && item.type !== 'blank_page') {
      setAnnoSize(item.fontSize || item.size || (item.type === 'text' ? 16 : DEFAULT_MARK_ANNO_SIZE));
      setAnnoBold(item.bold !== undefined ? Boolean(item.bold) : true);
      setAnnoItalic(Boolean(item.italic));
      if (item.color) setColor(item.color);
      if (item.lineWidth) setLineWidth(item.lineWidth);
    }
  };

  const startDrawing = (e) => {
    if (!canvasRef.current || readOnly) return;
    if (e.button !== 0) return; // Ignore right-clicks and middle-clicks

    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;

    // Disable all annotations, selection, and drawing on Page 1 (cover sheet); allow panning
    if (isFirstPage) {
      const container = canvasContainerRef.current;
      if (container) {
        panStateRef.current = {
          isPanning: true,
          startX: e.clientX,
          startY: e.clientY,
          scrollLeft: container.scrollLeft,
          scrollTop: container.scrollTop
        };
      }
      return;
    }

    if (tool === 'move' || !tool) {
      const item = findAnnotationAtPoint(x, y, screenX, screenY);

      if (item) {
        setIsDragging(true);
        setDraggedItem({ ...item, originalIndex: annotations.indexOf(item), offsetX: (item.x || item.points?.[0]?.x) - x, offsetY: (item.y || item.points?.[0]?.y) - y });
        selectExistingAnnotation(item);
      } else {
        setSelectedAnno(null);
        // Pan the canvas
        const container = canvasContainerRef.current;
        if (container) {
          panStateRef.current = {
            isPanning: true,
            startX: e.clientX,
            startY: e.clientY,
            scrollLeft: container.scrollLeft,
            scrollTop: container.scrollTop
          };
        }
      }
      return;
    }

    if (isCurrentPageBlank && tool !== 'move') {
      if (tool === 'tick' || tool === 'cross' || tool === 'text' || tool === 'pen') {
        message.warning("This page is marked as Blank. Remove the Blank Page mark before adding annotations.");
      }
      return;
    }

    if (tool === 'text') {
      setTextPosition({ x, y });
      setShowTextInput(true);
      setTool('move'); // Switch back to select/move mode immediately
      return;
    }

    if (tool === 'pen') {
      setIsDrawing(true);
      setCurrentPath([{ x, y }]);
      return;
    }

    // Direct Tick and Cross tools: select if clicking directly on an existing annotation, otherwise place & select new one
    if (tool === 'tick' || tool === 'cross') {
      const snapX = (canvasSize.width || 800) - 50;
      const existingAtClick =
        findAnnotationAtPoint(x, y, screenX, screenY) ||
        findAnnotationAtPoint(snapX, y, snapX * zoom, screenY);
      if (existingAtClick && existingAtClick.type !== 'blank_page') {
        selectExistingAnnotation(existingAtClick);
        return;
      }

      const directAnno = {
        type: tool,
        x: snapX, y,
        color: tool === 'tick' ? '#00AA00' : '#FF0000',
        lineWidth: 3,
        size: annoSize,
        bold: annoBold,
        italic: annoItalic,
        page: currentPage,
        id: Date.now()
      };
      const updated = [...annotations, directAnno];
      setAnnotations(updated);
      saveAnnotationsToStorage(updated);
      onAnnotationsChange?.(updated);
      selectExistingAnnotation(directAnno);
      return;
    }

    // Other tools (pen path drawn in draw/stopDrawing, handled above)
  };

  const draw = (e) => {
    if (panStateRef.current.isPanning) {
      const container = canvasContainerRef.current;
      if (container) {
        const dx = e.clientX - panStateRef.current.startX;
        const dy = e.clientY - panStateRef.current.startY;
        container.scrollLeft = panStateRef.current.scrollLeft - dx;
        container.scrollTop = panStateRef.current.scrollTop - dy;
      }
      return;
    }

    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;

    if (isDragging && draggedItem) {
      const updated = [...annotations];
      const item = updated[draggedItem.originalIndex];
      if (item.x !== undefined) {
        item.x = x + draggedItem.offsetX;
        item.y = y + draggedItem.offsetY;
      } else if (item.points) {
        const dx = x + draggedItem.offsetX - item.points[0].x;
        const dy = y + draggedItem.offsetY - item.points[0].y;
        item.points = item.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
      }
      setAnnotations(updated);
      return;
    }

    if (!isDrawing || tool !== 'pen') return;
    setCurrentPath(prev => [...prev, { x, y }]);
  };

  const stopDrawing = () => {
    if (panStateRef.current.isPanning) {
      panStateRef.current.isPanning = false;
      return;
    }

    if (isDragging) {
      setIsDragging(false);
      setDraggedItem(null);
      saveAnnotationsToStorage(annotations);
      onAnnotationsChange?.(annotations);
      return;
    }

    if (!isDrawing) return;
    setIsDrawing(false);

    if (currentPath.length > 1) {
      const newAnno = {
        type: 'pen',
        points: currentPath,
        color,
        lineWidth,
        bold: annoBold,
        italic: annoItalic,
        page: currentPage,
        id: Date.now()
      };
      const updated = [...annotations, newAnno];
      setAnnotations(updated);
      saveAnnotationsToStorage(updated);
      onAnnotationsChange?.(updated);
    }
    setCurrentPath([]);
  };
  const handleUndo = () => {
    const updated = annotations.slice(0, -1);
    setAnnotations(updated);
    saveAnnotationsToStorage(updated);
    onAnnotationsChange?.(updated);
    setSelectedAnno(null);
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!canvasRef.current || readOnly) return;
    if (isFirstPage) {
      message.warning("Annotations and marking are disabled on the first page (cover sheet). Please move to Page 2 or later.");
      return;
    }
    if (isCurrentPageBlank) {
      message.warning("This page is marked as Blank. Remove the Blank Page mark before adding annotations or marks.");
      return;
    }
    
    // Find active question (currentQuestion, currentQuestionId or first question in any section)
    let activeQ = currentQuestion || resolveQuestion(currentQuestionId) || sections.flatMap(s => s.questions || [])[0] || null;
    if (!activeQ && !currentQuestionId) {
      message.warning("Please select a question from the right panel before you begin marking or annotating!");
      return;
    }

    let qMasterId = activeQ?.questionId || null;
    let qNo = activeQ?.questionNo || currentQuestionId;
    let part = activeQ?.part || '';
    let qLabel = part ? `${qNo}${part}` : String(qNo);

    const rect = canvasRef.current.getBoundingClientRect();
    const rawY = (e.clientY - rect.top) / zoom;
    // Snap X to right edge; label pill grows leftward so it always stays visible
    const x = (canvasSize.width || 800) - 50;
    const y = Math.max(10, Math.min((canvasSize.height || 600) - 20, rawY));

    // Check if an annotation already exists for this question part
    let existing = annotations.find(a => 
      ((qMasterId && a.questionMasterId === qMasterId) || String(a.questionId).toLowerCase() === qLabel.toLowerCase() || String(a.questionId) === String(qNo)) && 
      (a.marks !== undefined || a.isSkipped)
    );

    // If active question cannot be attempted (e.g. optional group or section attempt limit is reached),
    // prompt the examiner with the Clear-to-Switch modal directly
    if (!existing && activeQ && canAttemptQuestion && !canAttemptQuestion(activeQ)) {
      if (onAttemptConflict) {
        onAttemptConflict(activeQ);
        return;
      }
      const allQuestions = sections.flatMap(s => s.questions || []);
      const curIdx = allQuestions.findIndex(q => q.questionId === activeQ.questionId);
      let nextEligible = null;
      if (curIdx !== -1) {
        for (let i = curIdx + 1; i < allQuestions.length; i++) {
          const cand = allQuestions[i];
          const m = questionMarks[cand.questionId];
          const isAtt = (m?.isAttempted || Number(m?.marksAwarded) > 0 || m?.isSkipped);
          if (!isAtt && canAttemptQuestion(cand)) {
            nextEligible = cand;
            break;
          }
        }
        if (!nextEligible) {
          for (let i = 0; i < curIdx; i++) {
            const cand = allQuestions[i];
            const m = questionMarks[cand.questionId];
            const isAtt = (m?.isAttempted || Number(m?.marksAwarded) > 0 || m?.isSkipped);
            if (!isAtt && canAttemptQuestion(cand)) {
              nextEligible = cand;
              break;
            }
          }
        }
      }

      if (nextEligible) {
        activeQ = nextEligible;
        qMasterId = activeQ.questionId;
        qNo = activeQ.questionNo;
        part = activeQ.part || '';
        qLabel = part ? `${qNo}${part}` : String(qNo);
        existing = annotations.find(a => 
          ((qMasterId && a.questionMasterId === qMasterId) || String(a.questionId).toLowerCase() === qLabel.toLowerCase() || String(a.questionId) === String(qNo)) && 
          (a.marks !== undefined || a.isSkipped)
        );
        onSelectQuestion?.(nextEligible);
      } else {
        const reason = getQuestionBlockedReason ? getQuestionBlockedReason(activeQ) : "Cannot attempt this question.";
        message.warning(reason);
        return;
      }
    }

    const activeSectionName = sections.find(sec => 
      sec.questions?.some(q => (qMasterId && q.questionId === qMasterId) || q.questionNo === qNo)
    )?.name || (sections[0]?.name || '');

    // If already exists, update its position to right-click location and open to edit
    const targetAnno = existing ? {
      ...existing,
      size: existing.styleCustomized ? (existing.size || DEFAULT_MARK_ANNO_SIZE) : DEFAULT_MARK_ANNO_SIZE,
      bold: existing.styleCustomized ? (existing.bold !== undefined ? existing.bold : DEFAULT_MARK_ANNO_BOLD) : DEFAULT_MARK_ANNO_BOLD,
      x, y,
      page: currentPage,
      stepName: activeSectionName
    } : {
      type: 'tick',
      x, y,
      color: '#00AA00',
      lineWidth: 2,
      size: DEFAULT_MARK_ANNO_SIZE,
      bold: DEFAULT_MARK_ANNO_BOLD,
      italic: annoItalic,
      questionId: qLabel,
      questionMasterId: qMasterId,
      questionNo: qNo,
      part: part,
      maxMarks: activeQ?.marks,
      stepName: activeSectionName,
      page: currentPage,
      id: Date.now()
    };
    
    setPendingAnno(targetAnno);
    setShowMarkPopup(true);
    setMarkInput(existing && existing.marks !== undefined ? String(existing.marks) : '');
    setStepName(activeSectionName);
    setIsSkipped(existing ? !!existing.isSkipped : false);
  };

  const handleDoubleClick = (e) => {
    if (!canvasRef.current || readOnly) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;

    const item = [...annotations].reverse().find(anno => {
      if (anno.page !== undefined && anno.page !== currentPage) return false;
      if (anno.x !== undefined && anno.questionId && (anno.marks !== undefined || anno.isSkipped)) {
        const dist = Math.sqrt(Math.pow(anno.x - x, 2) + Math.pow(anno.y - y, 2));
        return dist < 40;
      }
      return false;
    });

    if (item) {
      setPendingAnno(item);
      setMarkInput(item.marks !== undefined ? String(item.marks) : '');
      setIsSkipped(!!item.isSkipped);
      setStepName(item.stepName || sections[0]?.name || '');
      setShowMarkPopup(true);
    }
  };

  const commitQuestionAnnotation = (finalAnno) => {
    if (!finalAnno) return;

    // Check if an annotation for this question already exists
    const existingIdx = annotations.findIndex(a => 
      a.id === finalAnno.id || 
      (finalAnno.questionMasterId && a.questionMasterId === finalAnno.questionMasterId && (a.marks !== undefined || a.isSkipped)) ||
      (a.questionId !== undefined && String(a.questionId).toLowerCase() === String(finalAnno.questionId).toLowerCase() && (a.marks !== undefined || a.isSkipped))
    );

    let updated;
    if (existingIdx !== -1) {
      updated = [...annotations];
      updated[existingIdx] = finalAnno;
    } else {
      updated = [...annotations, finalAnno];
    }

    const cleaned = cleanAndDeduplicateAnnotations(updated);
    setAnnotations(cleaned);
    saveAnnotationsToStorage(cleaned);
    onAnnotationsChange?.(cleaned);
    setPendingAnno(null);
    setShowMarkPopup(false);
    setMarkInput('');
    setIsSkipped(false);

    // Auto advance to next question if successful
    if (onNextQuestion) {
      onNextQuestion(finalAnno);
    }
  };

  const getMarkOptions = () => {
    // Find the current question to get its maximum marks
    const target = pendingAnno?.questionMasterId || pendingAnno?.questionId || currentQuestion?.questionId || currentQuestionId;
    const qObj = resolveQuestion(target) || currentQuestion;
    
    const max = qObj?.marks || maxMarks || 10;
    const options = [0];
    
    // Generate marks with 0.5 increment up to the question's maximum marks
    for (let i = 0.5; i <= max; i += 0.5) {
      options.push(parseFloat(i.toFixed(1))); // Fix floating point precision
    }
    
    return options;
  };

  const handleConfirmSkip = () => {
    if (readOnly || !pendingAnno) return;
    const target = pendingAnno.questionMasterId || pendingAnno.questionId;
    const qObj = resolveQuestion(target);
    const updated = removeQuestionMarkAnnotations(annotations, pendingAnno.questionMasterId, pendingAnno.questionId);
    setAnnotations(updated);
    saveAnnotationsToStorage(updated);
    onAnnotationsChange?.(updated);
    onSetQuestionSkipped?.(qObj || target, true);

    const skippedRef = { ...pendingAnno, marks: 0, isSkipped: true };
    setPendingAnno(null);
    setShowMarkPopup(false);
    setMarkInput('');
    setIsSkipped(false);
    onNextQuestion?.(skippedRef);
  };

  const submitMark = () => {
    if (readOnly) return;
    if (pendingAnno) {
      if (isSkipped) {
        handleConfirmSkip();
        return;
      }
      if ((pendingAnno.page ?? currentPage) === 0) {
        message.warning("Annotations and marking are disabled on the first page (cover sheet). Switch to Page 2 or later.");
        return;
      }
      if (isPageMarkedBlank(pendingAnno.page ?? currentPage)) {
        message.warning("This page is marked as Blank. Switch to another page or remove the Blank mark before awarding marks.");
        return;
      }
      const finalMark = parseFloat(markInput) || 0;
      const target = pendingAnno.questionMasterId || pendingAnno.questionId;
      const qObj = resolveQuestion(target);
      if (finalMark > 0 && canAttemptQuestion && !canAttemptQuestion(qObj || pendingAnno.questionId)) {
        if (onAttemptConflict && qObj) {
          setShowMarkPopup(false);
          setPendingAnno(null);
          onAttemptConflict(qObj);
        } else {
          const reason = getQuestionBlockedReason ? getQuestionBlockedReason(qObj || pendingAnno.questionId) : "Cannot attempt this question.";
          message.warning(reason);
        }
        return;
      }
      const finalAnno = { 
        ...pendingAnno, 
        marks: finalMark,
        stepName: stepName,
        isSkipped: false,
        type: finalMark > 0 ? 'tick' : 'cross',
        color: finalMark > 0 ? '#00AA00' : '#FF0000'
      };
      commitQuestionAnnotation(finalAnno);
    }
  };

  const handleClearMark = () => {
    if (pendingAnno) {
      const qMasterId = pendingAnno.questionMasterId;
      const qId = pendingAnno.questionId;
      const updated = removeQuestionMarkAnnotations(annotations, qMasterId, qId);
      setAnnotations(updated);
      saveAnnotationsToStorage(updated);
      onAnnotationsChange?.(updated);
      onSetQuestionSkipped?.(qMasterId || qId, false);
      setShowMarkPopup(false);
      setPendingAnno(null);
      setMarkInput('');
      setIsSkipped(false);
      message.success(`Cleared marks for Question ${qId}`);
    }
  };

  const handleNavigateInModal = (direction) => {
    if (!pendingAnno) return;

    // 1. Determine if there is a mark or skip to commit for the current question
    let finalAnnoToCommit = null;
    const target = pendingAnno.questionMasterId || pendingAnno.questionId || currentQuestion?.questionId || currentQuestionId;
    const currentQ = resolveQuestion(target) || currentQuestion;

    let latestAnnos = annotations;
    if (isSkipped) {
      // Skipped questions must NOT leave any annotation on the PDF canvas
      latestAnnos = removeQuestionMarkAnnotations(annotations, pendingAnno.questionMasterId, pendingAnno.questionId);
      setAnnotations(latestAnnos);
      saveAnnotationsToStorage(latestAnnos);
      onAnnotationsChange?.(latestAnnos);
      onSetQuestionSkipped?.(currentQ || target, true);
    } else if (markInput !== '' && !isNaN(parseFloat(markInput))) {
      if ((pendingAnno.page ?? currentPage) === 0) {
        message.warning("Annotations and marking are disabled on the first page (cover sheet). Switch to Page 2 or later.");
        return;
      }
      if (isPageMarkedBlank(pendingAnno.page ?? currentPage)) {
        message.warning("This page is marked as Blank. Switch to another page or remove the Blank mark before awarding marks.");
        return;
      }
      const finalMark = parseFloat(markInput);
      if (finalMark > 0 && canAttemptQuestion && !canAttemptQuestion(currentQ || pendingAnno.questionId)) {
        if (onAttemptConflict && currentQ) {
          setShowMarkPopup(false);
          setPendingAnno(null);
          onAttemptConflict(currentQ);
        } else {
          const reason = getQuestionBlockedReason ? getQuestionBlockedReason(currentQ || pendingAnno.questionId) : "Cannot attempt this question.";
          message.warning(reason);
        }
        return;
      }
      finalAnnoToCommit = {
        ...pendingAnno,
        marks: finalMark,
        stepName: stepName,
        isSkipped: false,
        type: finalMark > 0 ? 'tick' : 'cross',
        color: finalMark > 0 ? '#00AA00' : '#FF0000'
      };
    }

    // 2. If we have a mark to commit, save it into annotations & storage
    if (finalAnnoToCommit) {
      const existingIdx = annotations.findIndex(a => 
        a.id === finalAnnoToCommit.id || 
        (finalAnnoToCommit.questionMasterId && a.questionMasterId === finalAnnoToCommit.questionMasterId && (a.marks !== undefined || a.isSkipped)) ||
        (a.questionId !== undefined && String(a.questionId).toLowerCase() === String(finalAnnoToCommit.questionId).toLowerCase() && (a.marks !== undefined || a.isSkipped))
      );

      let updated;
      if (existingIdx !== -1) {
        updated = [...annotations];
        updated[existingIdx] = finalAnnoToCommit;
      } else {
        updated = [...annotations, finalAnnoToCommit];
      }

      latestAnnos = cleanAndDeduplicateAnnotations(updated);
      setAnnotations(latestAnnos);
      saveAnnotationsToStorage(latestAnnos);
      onAnnotationsChange?.(latestAnnos);
    }

    // 3. Build projected marks map so conflict checks see this newly awarded/skipped state immediately
    const projectedMarks = { ...questionMarks };
    if (currentQ && isSkipped) {
      projectedMarks[currentQ.questionId] = {
        ...(projectedMarks[currentQ.questionId] || {}),
        marksAwarded: 0,
        isAttempted: false,
        isSkipped: true
      };
    } else if (currentQ && finalAnnoToCommit) {
      projectedMarks[currentQ.questionId] = {
        ...(projectedMarks[currentQ.questionId] || {}),
        marksAwarded: finalAnnoToCommit.marks,
        isAttempted: finalAnnoToCommit.marks !== undefined && finalAnnoToCommit.marks !== null,
        isSkipped: false
      };
    }

    // 4. Find the next/previous eligible question (skipping locked/conflicting group questions like 16B)
    const allQuestions = sections.flatMap(s => s.questions || []);
    const curIndex = allQuestions.findIndex(q => q.questionId === currentQ?.questionId);

    const isEligibleTarget = (cand) => {
      const m = projectedMarks[cand.questionId];
      const isAtt = (m?.isAttempted || Number(m?.marksAwarded) > 0 || m?.isSkipped);
      const allowed = canAttemptQuestion ? canAttemptQuestion(cand, projectedMarks) : true;
      return direction === 'prev' ? (isAtt || allowed) : (!isAtt && allowed);
    };

    let targetQ = null;
    if (curIndex !== -1) {
      if (direction === 'prev') {
        for (let i = curIndex - 1; i >= 0; i--) {
          if (isEligibleTarget(allQuestions[i])) {
            targetQ = allQuestions[i];
            break;
          }
        }
        if (!targetQ) {
          for (let i = allQuestions.length - 1; i > curIndex; i--) {
            if (isEligibleTarget(allQuestions[i])) {
              targetQ = allQuestions[i];
              break;
            }
          }
        }
      } else {
        for (let i = curIndex + 1; i < allQuestions.length; i++) {
          if (isEligibleTarget(allQuestions[i])) {
            targetQ = allQuestions[i];
            break;
          }
        }
        if (!targetQ) {
          for (let i = 0; i < curIndex; i++) {
            if (isEligibleTarget(allQuestions[i])) {
              targetQ = allQuestions[i];
              break;
            }
          }
        }
      }
    }

    // 5. If target question found, switch to it in the modal
    if (targetQ) {
      onSelectQuestion?.(targetQ);

      const targetQMasterId = targetQ.questionId;
      const targetQNo = targetQ.questionNo;
      const targetPart = targetQ.part || '';
      const targetQLabel = targetPart ? `${targetQNo}${targetPart}` : String(targetQNo);

      const targetSecName = sections.find(sec => 
        sec.questions?.some(q => (targetQMasterId && q.questionId === targetQMasterId) || q.questionNo === targetQNo)
      )?.name || (sections[0]?.name || '');

      const targetExisting = latestAnnos.find(a => 
        ((targetQMasterId && a.questionMasterId === targetQMasterId) || String(a.questionId).toLowerCase() === targetQLabel.toLowerCase() || String(a.questionId) === String(targetQNo)) && 
        (a.marks !== undefined || a.isSkipped)
      );

      if (targetExisting) {
        if (targetExisting.page !== undefined && targetExisting.page !== currentPage) {
          setCurrentPage(targetExisting.page);
        }
        setPendingAnno(targetExisting);
        setMarkInput(targetExisting.marks !== undefined ? String(targetExisting.marks) : '');
        setStepName(targetExisting.stepName || targetSecName);
        setIsSkipped(!!targetExisting.isSkipped);
        setShowMarkPopup(true);
      } else {
        const x = (canvasSize.width || 800) - 50;
        const y = Math.max(10, Math.min((canvasSize.height || 600) - 20, (pendingAnno?.y || 120) + (direction === 'prev' ? -30 : 30)));
        const newAnno = {
          type: 'tick',
          x, y,
          color: '#00AA00',
          lineWidth: 2,
          size: DEFAULT_MARK_ANNO_SIZE,
          bold: DEFAULT_MARK_ANNO_BOLD,
          italic: annoItalic,
          questionId: targetQLabel,
          questionMasterId: targetQMasterId,
          questionNo: targetQNo,
          part: targetPart,
          maxMarks: targetQ.marks,
          stepName: targetSecName,
          page: currentPage,
          id: Date.now()
        };
        setPendingAnno(newAnno);
        setMarkInput('');
        setStepName(targetSecName);
        setIsSkipped(Boolean(targetQMasterId && projectedMarks[targetQMasterId]?.isSkipped));
        setShowMarkPopup(true);
      }
    } else if (direction === 'next') {
      // All questions evaluated or none remaining
      setShowMarkPopup(false);
      setPendingAnno(null);
      setMarkInput('');
      setIsSkipped(false);
      message.info("All questions in this paper have been evaluated!");
    } else {
      message.info("No previous eligible question available.");
    }
  };

  const handleNextInModal = () => handleNavigateInModal('next');
  const handlePrevInModal = () => handleNavigateInModal('prev');

  const clearCanvas = () => {
    setAnnotations([]);
    saveAnnotationsToStorage([]);
    onAnnotationsChange?.([]);
    setSelectedAnno(null);
  };

  const applyAnnotationStyle = (patch) => {
    if (patch.size !== undefined) setAnnoSize(patch.size);
    if (patch.bold !== undefined) setAnnoBold(patch.bold);
    if (patch.italic !== undefined) setAnnoItalic(patch.italic);
    if (patch.color !== undefined) setColor(patch.color);
    if (patch.lineWidth !== undefined) setLineWidth(patch.lineWidth);

    if (selectedAnno && selectedAnno.type !== 'blank_page') {
      const updatedPatch = { ...patch };
      if (patch.size !== undefined || patch.bold !== undefined) {
        updatedPatch.styleCustomized = true;
      }
      if (selectedAnno.type === 'text' && patch.size !== undefined) {
        updatedPatch.fontSize = patch.size;
      }
      const nextSelected = { ...selectedAnno, ...updatedPatch };
      const updated = annotations.map(a => (a.id === selectedAnno.id ? nextSelected : a));
      setSelectedAnno(nextSelected);
      setAnnotations(updated);
      saveAnnotationsToStorage(updated);
      onAnnotationsChange?.(updated);
    }
  };

  const addTextAnnotation = () => {
    if (!textInput.trim() || isCurrentPageBlank || isFirstPage) return;
    
    const newAnno = {
      type: 'text',
      text: textInput,
      x: textPosition.x,
      y: textPosition.y,
      color,
      lineWidth,
      size: annoSize,
      fontSize: annoSize,
      bold: annoBold,
      italic: annoItalic,
      page: currentPage,
      id: Date.now()
    };
    
    const updated = [...annotations, newAnno];
    setAnnotations(updated);
    saveAnnotationsToStorage(updated);
    onAnnotationsChange?.(updated);
    selectExistingAnnotation(newAnno);
    
    setTextInput('');
    setShowTextInput(false);
  };

  const handleCopy = () => {
    if (selectedText) {
      navigator.clipboard.writeText(selectedText);
      message.success('Text copied to clipboard!');
    }
  };

  const handleTextSelection = (e) => {
    const selected = window.getSelection().toString();
    if (selected) {
      setSelectedText(selected);
    }
  };

  const isToolDisabled = readOnly || isCurrentPageBlank || isFirstPage;

  return (
    <div className="h-full flex flex-col overflow-hidden relative">
      {/* Top minimal status bar */}
      <div className="bg-white px-3 py-1.5 border-b border-gray-200 flex justify-between items-center gap-2 text-xs shrink-0 shadow-sm z-10">
        <div className="flex gap-2 items-center shrink-0">
          {showAnnotationTools && (
            <button
              onClick={() => setIsToolbarOpen(!isToolbarOpen)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded font-semibold transition-all border cursor-pointer ${
                isToolbarOpen 
                  ? 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100' 
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
              }`}
              title={isToolbarOpen ? "Collapse Tools Panel" : "Open Tools Panel"}
            >
              <Edit3 size={13} className="text-teal-600" />
              <span className="text-[11px]">Annotation Tools</span>
              {isToolbarOpen ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
            </button>
          )}

          {onToggleQp && (
            <button
              type="button"
              onClick={onToggleQp}
              className={`flex items-center gap-1 px-2.5 py-1 rounded font-semibold transition-all border cursor-pointer ${
                isQpOpen 
                  ? 'bg-teal-700 text-white border-teal-800 hover:bg-teal-800' 
                  : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
              }`}
              title={isQpOpen ? "Hide Question Paper" : "Show Question Paper"}
            >
              <FileText size={13} className={isQpOpen ? "text-white" : "text-teal-600"} />
              <span className="text-[11px]">{isQpOpen ? "Hide QP" : "Show QP"}</span>
            </button>
          )}

          <div className="h-4 w-px bg-gray-200" />
          <span className="font-semibold text-gray-500 uppercase tracking-wider text-[11px]">Evaluating:</span>
          <span className="font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded border border-teal-100 text-xs">
            {(() => {
              const activeQ = currentQuestion || resolveQuestion(currentQuestionId);
              if (activeQ) {
                const p = activeQ.part ? (activeQ.part.startsWith('(') ? activeQ.part : ` (${activeQ.part})`) : '';
                return `Q${activeQ.questionNo}${p}`;
              }
              return currentQuestionId ? (String(currentQuestionId).startsWith('Q') ? currentQuestionId : `Q${currentQuestionId}`) : "—";
            })()}
          </span>
          {!readOnly && isFirstPage && (
            <span className="hidden lg:inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded whitespace-nowrap">
              Cover Page
            </span>
          )}
        </div>

        {/* All-Pages Annotation Preview Strip (Center Scrollable Bubbles + Filter Config) */}
        {pdfPages.length > 0 && (() => {
          const annotatedPagesCount = pdfPages.reduce((acc, _, idx) => {
            if (idx === 0) return acc;
            const hasAnno = annotations.some(a => (a.page ?? 0) === idx);
            return acc + (hasAnno ? 1 : 0);
          }, 0);
          const evaluatablePagesCount = Math.max(0, pdfPages.length - 1);

          const filteredPageIndices = pdfPages
            .map((_, idx) => idx)
            .filter(idx => {
              if (pageBubbleFilter === 'all') return true;
              const pageAnnos = annotations.filter(a => (a.page ?? 0) === idx);
              if (pageBubbleFilter === 'annotated') {
                return idx > 0 && pageAnnos.length > 0;
              }
              // 'unannotated': remaining evaluatable pages (Page 2..N) without any annotation
              return idx > 0 && pageAnnos.length === 0;
            });

          return (
            <div className="flex-1 min-w-0 mx-1 flex items-center gap-1.5 bg-gray-50/90 border border-gray-200 rounded-lg px-2 py-1">
              <span
                className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded shrink-0 border ${
                  evaluatablePagesCount > 0 && annotatedPagesCount === evaluatablePagesCount
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-white text-gray-600 border-gray-200'
                }`}
                title={`${annotatedPagesCount} of ${evaluatablePagesCount} evaluatable pages annotated (Page 1 is Cover)`}
              >
                {annotatedPagesCount}/{evaluatablePagesCount}
              </span>

              {/* Saved Examiner Filter Configuration */}
              <div
                className="flex items-center bg-white border border-gray-200 rounded-md p-0.5 shrink-0"
                title="Page filter preference (saved automatically for all copies)"
              >
                {[
                  { id: 'all', label: 'All' },
                  { id: 'annotated', label: 'Annotated' },
                  { id: 'unannotated', label: 'Unannotated' }
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleChangePageBubbleFilter(opt.id)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      pageBubbleFilter === opt.id
                        ? 'bg-teal-700 text-white shadow-2xs'
                        : 'text-gray-600 hover:bg-gray-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div
                ref={pageBubbleStripRef}
                className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0"
              >
                {filteredPageIndices.length === 0 ? (
                  <span className="text-[10px] font-medium text-gray-400 italic px-1.5 whitespace-nowrap">
                    {pageBubbleFilter === 'annotated' ? 'No annotated pages yet' : 'All pages annotated!'}
                  </span>
                ) : (
                  filteredPageIndices.map((idx) => {
                    const isCurrent = idx === currentPage;
                    const pageAnnos = annotations.filter(a => (a.page ?? 0) === idx);
                    const isBlank = pageAnnos.some(a => a.type === 'blank_page');
                    const isAnnotated = pageAnnos.length > 0;
                    const isCover = idx === 0;

                    let bubbleClasses = '';
                    let statusText = '';

                    if (isCover) {
                      statusText = `Page 1 — Cover Page (Annotations Disabled)`;
                      bubbleClasses = isCurrent
                        ? 'bg-gray-600 text-white border-gray-700 ring-2 ring-gray-300 shadow-xs'
                        : 'bg-gray-100 text-gray-500 border-gray-300 hover:bg-gray-200';
                    } else if (isBlank) {
                      statusText = `Page ${idx + 1} — Marked Blank`;
                      bubbleClasses = isCurrent
                        ? 'bg-amber-500 text-white border-amber-600 ring-2 ring-amber-200 shadow-xs'
                        : 'bg-amber-100 text-amber-800 border-amber-300 hover:bg-amber-200';
                    } else if (isAnnotated) {
                      statusText = `Page ${idx + 1} — Annotated (${pageAnnos.length})`;
                      bubbleClasses = isCurrent
                        ? 'bg-emerald-600 text-white border-emerald-700 ring-2 ring-emerald-300 shadow-xs'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-400 hover:bg-emerald-200';
                    } else {
                      statusText = `Page ${idx + 1} — Not Annotated`;
                      bubbleClasses = isCurrent
                        ? 'bg-rose-600 text-white border-rose-700 ring-2 ring-rose-300 shadow-xs'
                        : 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100';
                    }

                    return (
                      <button
                        key={idx}
                        type="button"
                        data-page-bubble={idx}
                        onClick={() => setCurrentPage(idx)}
                        title={statusText}
                        className={`min-w-[22px] h-[22px] px-1 rounded-full text-[10px] font-bold border flex items-center justify-center shrink-0 transition-all cursor-pointer ${bubbleClasses}`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          );
        })()}

        {/* Zoom controls in top status bar */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button 
            onClick={() => setZoom(Math.max(0.2, zoom - 0.1))} 
            className="p-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-600 transition-colors"
            title="Zoom Out"
          >
            <ZoomOut size={14} />
          </button>
          <input 
            type="range" 
            min="0.2" 
            max="3.0" 
            step="0.1" 
            value={zoom} 
            onChange={(e) => setZoom(parseFloat(e.target.value))}
            className="w-20 accent-teal-600 cursor-pointer h-1.5"
          />
          <span className="w-10 text-center font-bold text-gray-700 text-xs">{Math.round(zoom * 100)}%</span>
          <button 
            onClick={() => setZoom(Math.min(3.0, zoom + 0.1))} 
            className="p-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-600 transition-colors"
            title="Zoom In"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      {/* Main Workspace Area: Left Tools Panel + Canvas */}
      <div className="flex-1 flex overflow-hidden relative">

        {/* PEN OPTIONS PANEL — slides in only when pen tool is active */}
        {tool === 'pen' && !readOnly && !isCurrentPageBlank && !isFirstPage && (
          <div className="absolute left-0 top-0 h-full z-20 flex items-start pt-2 pointer-events-none">
            <div
              className="pointer-events-auto ml-[60px] bg-white border border-purple-200 rounded-xl shadow-xl p-3 flex flex-col gap-3 animate-in slide-in-from-left duration-200"
              style={{ minWidth: '130px' }}
            >
              {/* Header */}
              <div className="flex items-center gap-1.5 border-b border-purple-100 pb-2">
                <Pencil size={12} className="text-purple-600" />
                <span className="text-[10px] font-bold text-purple-700 uppercase tracking-wider">Pen</span>
                <button
                  onClick={() => setTool(null)}
                  className="ml-auto text-gray-400 hover:text-gray-600 transition-colors"
                  title="Close pen mode"
                >
                  <X size={12} />
                </button>
              </div>

              {/* Color swatches */}
              <div>
                <p className="text-[9px] font-semibold text-gray-500 uppercase mb-1.5">Color</p>
                <div className="grid grid-cols-4 gap-1">
                  {['#EF4444','#F97316','#EAB308','#22C55E','#14B8A6','#3B82F6','#8B5CF6','#EC4899','#000000','#6B7280','#FFFFFF','#7C3AED'].map(c => (
                    <button
                      key={c}
                      onClick={() => setColor(c)}
                      className={`w-6 h-6 rounded-md border-2 transition-transform hover:scale-110 ${
                        color === c ? 'border-purple-600 scale-110 shadow-md' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c, boxShadow: c === '#FFFFFF' ? 'inset 0 0 0 1px #d1d5db' : undefined }}
                      title={c}
                    />
                  ))}
                </div>
                {/* Custom color input */}
                <div className="flex items-center gap-1.5 mt-2">
                  <input
                    type="color"
                    value={color}
                    onChange={e => setColor(e.target.value)}
                    className="w-7 h-7 rounded cursor-pointer border border-gray-200 p-0.5"
                    title="Custom color"
                  />
                  <span className="text-[9px] text-gray-500 font-mono">{color}</span>
                </div>
              </div>

              {/* Brush size */}
              <div>
                <p className="text-[9px] font-semibold text-gray-500 uppercase mb-1.5">Brush Size</p>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setLineWidth(w => Math.max(1, w - 1))}
                    className="w-5 h-5 flex items-center justify-center rounded bg-gray-100 hover:bg-gray-200 text-gray-600 transition-colors"
                  ><Minus size={10} /></button>
                  <div className="flex-1 text-center">
                    <span className="text-xs font-bold text-purple-700">{lineWidth}px</span>
                  </div>
                  <button
                    onClick={() => setLineWidth(w => Math.min(20, w + 1))}
                    className="w-5 h-5 flex items-center justify-center rounded bg-gray-100 hover:bg-gray-200 text-gray-600 transition-colors"
                  ><Plus size={10} /></button>
                </div>
                <input
                  type="range"
                  min="1" max="20"
                  value={lineWidth}
                  onChange={e => setLineWidth(Number(e.target.value))}
                  className="w-full mt-1 accent-purple-600 h-1.5 cursor-pointer"
                />
                {/* Brush preview */}
                <div className="flex justify-center mt-2">
                  <div
                    className="rounded-full"
                    style={{ width: Math.max(4, lineWidth * 2), height: Math.max(4, lineWidth * 2), backgroundColor: color, transition: 'all 0.15s' }}
                  />
                </div>
              </div>

              {/* Quick actions */}
              <div className="border-t border-gray-100 pt-2 flex flex-col gap-1">
                <button
                  onClick={handleUndo}
                  disabled={annotations.length === 0}
                  className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold text-gray-600 hover:bg-gray-100 rounded-lg disabled:opacity-40 transition-colors"
                >
                  <Undo size={10} /> Undo Stroke
                </button>
              </div>
            </div>
          </div>
        )}

        {/* LEFT SIDE DROPDOWN / DRAWER PANEL */}
        {showAnnotationTools && (
          <div 
            className={`bg-white border-r border-gray-200 flex flex-col justify-between p-2 z-20 shadow-md transition-all duration-200 ease-in-out shrink-0 select-none ${
              isToolbarOpen ? 'w-14 sm:w-16' : 'w-0 p-0 border-r-0 overflow-hidden'
            }`}
          >
            {isToolbarOpen && (
              <div className="flex flex-col items-center gap-2 w-full">
              {/* Tool: Move / Select */}
              <button
                onClick={() => {
                  setTool(prev => prev === 'move' ? null : 'move');
                  setSelectedAnno(null);
                }}
                disabled={isToolDisabled}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  tool === 'move' ? 'bg-teal-700 text-white shadow-sm ring-2 ring-teal-400' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
                title={tool === 'move' ? "Move active (click to disable)" : "Select & Move"}
              >
                <Move size={17} />
                <span className="text-[9px] font-bold mt-0.5">Move</span>
              </button>

              {/* Tool: Tick */}
              <button
                onClick={() => setTool(prev => prev === 'tick' ? null : 'tick')}
                disabled={isToolDisabled}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  tool === 'tick' ? 'bg-green-700 text-white shadow-sm ring-2 ring-green-400' : 'bg-green-50 text-green-700 hover:bg-green-100 border border-green-200'
                }`}
                title="Tick (Correct)"
              >
                <Check size={18} />
                <span className="text-[9px] font-bold mt-0.5">Tick</span>
              </button>

              {/* Tool: Cross */}
              <button
                onClick={() => setTool(prev => prev === 'cross' ? null : 'cross')}
                disabled={isToolDisabled}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  tool === 'cross' ? 'bg-red-700 text-white shadow-sm ring-2 ring-red-400' : 'bg-red-50 text-red-700 hover:bg-red-100 border border-red-200'
                }`}
                title="Cross (Incorrect)"
              >
                <X size={18} />
                <span className="text-[9px] font-bold mt-0.5">Cross</span>
              </button>

              {/* Tool: Text */}
              <button
                onClick={() => setTool(prev => prev === 'text' ? null : 'text')}
                disabled={isToolDisabled}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  tool === 'text' ? 'bg-teal-700 text-white shadow-sm ring-2 ring-teal-400' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
                title="Text Feedback"
              >
                <Type size={17} />
                <span className="text-[9px] font-bold mt-0.5">Text</span>
              </button>

              {/* Tool: Pen */}
              <button
                onClick={() => setTool(prev => prev === 'pen' ? null : 'pen')}
                disabled={isToolDisabled}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  tool === 'pen' ? 'bg-purple-700 text-white shadow-sm ring-2 ring-purple-400' : 'bg-purple-50 text-purple-700 hover:bg-purple-100 border border-purple-200'
                }`}
                title="Pen / Freehand Draw"
              >
                <Pencil size={16} />
                <span className="text-[9px] font-bold mt-0.5">Pen</span>
              </button>

              <div className="w-8 h-px bg-gray-200 my-1" />

              {/* Undo */}
              <button
                onClick={handleUndo}
                disabled={annotations.length === 0 || readOnly || isFirstPage}
                className="w-10 h-9 flex flex-col items-center justify-center rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed text-gray-600 transition-colors"
                title={isFirstPage ? "Annotations disabled on Page 1" : "Undo last annotation"}
              >
                <Undo size={15} />
                <span className="text-[8px] font-bold">Undo</span>
              </button>

              {/* Blank Page Toggle */}
              <button
                onClick={() => {
                  const hasBlank = isPageMarkedBlank(currentPage);
                  let updated;
                  if (hasBlank) {
                    updated = annotations.filter(anno => !(anno.type === 'blank_page' && (anno.page ?? 0) === currentPage));
                  } else {
                    // Remove ALL other annotations on this page when marking as Blank Page
                    updated = [
                      ...annotations.filter(anno => (anno.page ?? 0) !== currentPage),
                      {
                        type: 'blank_page',
                        page: currentPage,
                        color: '#FF0000',
                        lineWidth: 3,
                        id: Date.now()
                      }
                    ];
                    setSelectedAnno(null);
                    setCurrentPath([]);
                    setIsDrawing(false);
                    setShowTextInput(false);
                    if (showMarkPopup && (pendingAnno?.page ?? currentPage) === currentPage) {
                      setShowMarkPopup(false);
                      setPendingAnno(null);
                      setMarkInput('');
                      setIsSkipped(false);
                    }
                    if (tool && tool !== 'move') {
                      setTool(null);
                    }
                  }
                  setAnnotations(updated);
                  saveAnnotationsToStorage(updated);
                  onAnnotationsChange?.(updated);
                }}
                disabled={readOnly || isFirstPage}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                  isCurrentPageBlank
                    ? 'bg-red-600 text-white shadow-sm ring-2 ring-red-400 animate-pulse'
                    : 'bg-red-50 hover:bg-red-100 text-red-600 border border-red-200'
                }`}
                title={isFirstPage ? "Annotations disabled on Page 1" : isCurrentPageBlank ? "Unmark blank page" : "Mark page as blank (clears annotations on this page)"}
              >
                <FileText size={16} />
                <span className="text-[8px] font-bold leading-tight">Blank</span>
              </button>

              {/* Clear Canvas */}
              <button 
                onClick={clearCanvas} 
                disabled={readOnly || isFirstPage} 
                className="w-10 h-9 flex flex-col items-center justify-center rounded-lg bg-red-100 text-red-700 hover:bg-red-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors" 
                title={isFirstPage ? "Annotations disabled on Page 1" : "Clear Page Annotations"}
              >
                <RotateCcw size={14} />
                <span className="text-[8px] font-bold">Clear</span>
              </button>

              {/* Delete Selected (when active) */}
              {selectedAnno && (
                <button
                  onClick={() => {
                    const updated = annotations.filter(anno => anno.id !== selectedAnno.id);
                    setAnnotations(updated);
                    saveAnnotationsToStorage(updated);
                    onAnnotationsChange?.(updated);
                    setSelectedAnno(null);
                  }}
                  className="w-10 h-9 flex flex-col items-center justify-center rounded-lg bg-red-600 hover:bg-red-700 text-white shadow-sm transition-colors animate-pulse"
                  title="Delete Selected Annotation"
                >
                  <Trash2 size={14} />
                  <span className="text-[8px] font-bold">Del</span>
                </button>
              )}
            </div>
          )}
        </div>
        )}

      {/* Text Input Modal */}
      {showTextInput && (
        <div className="fixed inset-0 bg-black/20 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 shadow-xl border border-gray-200 w-96 animate-in zoom-in duration-150">
            <h3 className="text-lg font-bold mb-3 text-gray-900">Add Feedback</h3>
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Enter text..."
              style={{
                color: color,
                fontSize: `${Math.min(28, Math.max(12, annoSize))}px`,
                fontWeight: annoBold ? 'bold' : 'normal',
                fontStyle: annoItalic ? 'italic' : 'normal'
              }}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg mb-3 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && addTextAnnotation()}
            />
            <div className="flex items-center justify-between gap-2 mb-4 p-2 rounded-lg bg-gray-50 border border-gray-200">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setAnnoSize(s => Math.max(10, s - 2))}
                  className="w-6 h-6 flex items-center justify-center rounded bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 cursor-pointer"
                  title="Decrease Size"
                ><Minus size={11} /></button>
                <span className="text-xs font-bold text-teal-700 w-10 text-center">{annoSize}px</span>
                <button
                  type="button"
                  onClick={() => setAnnoSize(s => Math.min(48, s + 2))}
                  className="w-6 h-6 flex items-center justify-center rounded bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 cursor-pointer"
                  title="Increase Size"
                ><Plus size={11} /></button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAnnoBold(b => !b)}
                  className={`px-2 py-1 rounded border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                    annoBold ? 'bg-teal-700 text-white border-teal-800' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'
                  }`}
                  title="Bold"
                ><Bold size={12} /></button>
                <button
                  type="button"
                  onClick={() => setAnnoItalic(i => !i)}
                  className={`px-2 py-1 rounded border text-xs font-bold flex items-center gap-1 cursor-pointer ${
                    annoItalic ? 'bg-teal-700 text-white border-teal-800' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-100'
                  }`}
                  title="Italic"
                ><Italic size={12} /></button>
                <input
                  type="color"
                  value={color}
                  onChange={e => setColor(e.target.value)}
                  className="w-7 h-7 rounded cursor-pointer border border-gray-200 p-0.5 bg-white"
                  title="Text Color"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={addTextAnnotation} className="flex-1 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-md font-semibold transition-colors cursor-pointer">Add</button>
              <button onClick={() => setShowTextInput(false)} className="flex-1 px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-700 rounded-lg font-semibold transition-colors cursor-pointer">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Mark Entry Popup */}
      {showMarkPopup && (
        <div className="fixed inset-0 bg-black/20 flex items-center justify-center z-[70]">
          <div className="bg-white rounded-lg border border-gray-300 shadow-xl min-w-[380px] max-w-[95vw] animate-in zoom-in duration-150">
            <div className="bg-gray-50 px-3.5 py-2.5 border-b border-gray-200 rounded-t-lg flex justify-between items-center">
              <span className="text-[14px] font-bold text-gray-800">
                {(() => {
                  const target = pendingAnno?.questionMasterId || pendingAnno?.questionId || currentQuestion?.questionId || currentQuestionId;
                  const qObj = resolveQuestion(target) || currentQuestion;
                  const sec = sections.find(s => s.questions?.some(q => q.questionId === qObj?.questionId || q.questionNo === qObj?.questionNo));
                  return sec?.name || stepName || 'Section A';
                })()}
              </span>
              {(() => {
                const target = pendingAnno?.questionMasterId || pendingAnno?.questionId || currentQuestion?.questionId || currentQuestionId;
                const qObj = resolveQuestion(target) || currentQuestion;
                const partLabel = qObj?.part ? (qObj.part.startsWith('(') ? qObj.part : ` (${qObj.part})`) : '';
                const qDisplay = qObj 
                  ? `${qObj.questionNo}${partLabel}`
                  : (pendingAnno?.questionId || currentQuestionId);
                const qMarks = qObj?.marks;
                return (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200 shadow-xs">
                      Question {qDisplay}
                    </span>
                    {qMarks !== undefined && (
                      <span className="text-[11px] font-bold text-gray-600 bg-gray-100 px-2 py-1 rounded-md border border-gray-200">
                        Max: {qMarks}m
                      </span>
                    )}
                  </div>
                );
              })()}
            </div>
            
            {/* Skip Question Checkbox */}
            <div className="p-3 border-b border-gray-200 bg-orange-50">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSkipped}
                  onChange={(e) => setIsSkipped(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 text-orange-600 focus:ring-orange-500 cursor-pointer"
                />
                <span className="text-sm font-semibold text-orange-900">Mark as Skipped</span>
              </label>
              <p className="text-xs text-orange-700 mt-1 ml-7">Question was not attempted by student</p>
            </div>

            {/* Marks Grid */}
            {!isSkipped && (
              <div className="p-3 max-h-48 overflow-y-auto">
                {canAttemptQuestion && !canAttemptQuestion(pendingAnno?.questionMasterId ? resolveQuestion(pendingAnno?.questionMasterId) : pendingAnno?.questionId) && (
                  <div className="mb-2 p-2 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-800 font-medium flex flex-col gap-1.5">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle size={13} className="text-amber-600 shrink-0 mt-0.5" />
                      <span>{getQuestionBlockedReason ? getQuestionBlockedReason(pendingAnno?.questionMasterId ? resolveQuestion(pendingAnno?.questionMasterId) : pendingAnno?.questionId) : "Maximum attempt limit reached for this section. You can mark this question as skipped."}</span>
                    </div>
                    {onAttemptConflict && (
                      <button
                        type="button"
                        onClick={() => {
                          const qBlocked = pendingAnno?.questionMasterId ? resolveQuestion(pendingAnno?.questionMasterId) : resolveQuestion(pendingAnno?.questionId);
                          setShowMarkPopup(false);
                          setPendingAnno(null);
                          if (qBlocked) onAttemptConflict(qBlocked);
                        }}
                        className="self-start px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded text-[10px] font-bold transition-colors cursor-pointer"
                      >
                        Choose Question to Clear
                      </button>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-4 gap-1">
                  {getMarkOptions().map((m) => {
                    const qObjForBlock = pendingAnno?.questionMasterId ? resolveQuestion(pendingAnno?.questionMasterId) : pendingAnno?.questionId;
                    const isBlocked = m > 0 && canAttemptQuestion && !canAttemptQuestion(qObjForBlock);
                    const blockedReason = isBlocked && getQuestionBlockedReason ? getQuestionBlockedReason(qObjForBlock) : "Question cannot be awarded marks.";
                    const isSelected = !isSkipped && markInput !== '' && parseFloat(markInput) === m;
                    return (
                      <button
                        key={m}
                        disabled={isBlocked}
                        title={isBlocked ? blockedReason : ""}
                        onClick={() => {
                          if (isBlocked) {
                            message.warning(blockedReason);
                            return;
                          }
                          setMarkInput(m.toString());
                          setIsSkipped(false);
                        }}
                        onDoubleClick={() => {
                          if (isBlocked) {
                            message.warning(blockedReason);
                            return;
                          }
                          if ((pendingAnno?.page ?? currentPage) === 0) {
                            message.warning("Annotations and marking are disabled on the first page (cover sheet). Switch to Page 2 or later.");
                            return;
                          }
                          if (isPageMarkedBlank(pendingAnno?.page ?? currentPage)) {
                            message.warning("This page is marked as Blank. Switch to another page or remove the Blank mark before awarding marks.");
                            return;
                          }
                          setMarkInput(m.toString());
                          const finalAnno = { 
                            ...pendingAnno, 
                            marks: m,
                            stepName: stepName,
                            isSkipped: false,
                            type: m > 0 ? 'tick' : 'cross',
                            color: m > 0 ? '#00AA00' : '#FF0000'
                          };
                          commitQuestionAnnotation(finalAnno);
                        }}
                        className={`text-center py-2 text-sm font-semibold border rounded transition-colors ${
                          isBlocked
                            ? 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed opacity-50'
                            : isSelected
                            ? 'bg-teal-700 text-white border-teal-800 font-bold ring-2 ring-teal-400 shadow-sm cursor-pointer'
                            : 'hover:bg-teal-700 hover:text-white border-gray-200 cursor-pointer bg-white text-gray-800'
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            
            <div className="p-3 flex gap-1.5 border-t border-gray-200 items-center justify-end">
              {/* If existing annotation has marks or is skipped, show Clear Mark button */}
              {pendingAnno && (pendingAnno.marks !== undefined || pendingAnno.isSkipped || Boolean(pendingAnno.questionMasterId && questionMarks?.[pendingAnno.questionMasterId]?.isSkipped)) && (
                <button
                  type="button"
                  onClick={handleClearMark}
                  className="text-xs bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 px-2.5 py-2 rounded-lg font-semibold transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                  title="Clear mark for this question"
                >
                  <Trash2 size={13} /> Clear
                </button>
              )}
              {isSkipped ? (
                <button 
                  onClick={handleConfirmSkip}
                  className="flex-1 text-sm bg-orange-600 hover:bg-orange-700 text-white px-3 py-2 rounded-lg font-semibold transition-colors cursor-pointer"
                >
                  Confirm Skip
                </button>
              ) : (
                <>
                  <input
                    type="number"
                    value={markInput}
                    onChange={(e) => {
                      const value = e.target.value;
                      // Allow empty string for clearing
                      if (value === '') {
                        setMarkInput('');
                        return;
                      }
                      // Parse and validate against question marks
                      const numValue = parseFloat(value);
                      if (!isNaN(numValue)) {
                        const target = pendingAnno?.questionMasterId || pendingAnno?.questionId || currentQuestion?.questionId || currentQuestionId;
                        const qObj = resolveQuestion(target) || currentQuestion;
                        const maxQuestionMarks = qObj?.marks || maxMarks || 10;
                        
                        // Cap at question's max marks
                        const cappedValue = Math.min(numValue, maxQuestionMarks);
                        setMarkInput(cappedValue.toString());
                      }
                    }}
                    placeholder="Custom"
                    min="0"
                    max={(() => {
                      const target = pendingAnno?.questionMasterId || pendingAnno?.questionId || currentQuestion?.questionId || currentQuestionId;
                      const qObj = resolveQuestion(target) || currentQuestion;
                      return qObj?.marks || maxMarks || 10;
                    })()}
                    step="0.5"
                    className="w-16 min-w-0 flex-1 text-sm p-2 border border-gray-300 rounded-lg outline-none focus:border-teal-500"
                    autoFocus
                    onKeyDown={(e) => e.key === 'Enter' && submitMark()}
                  />
                  <button 
                    onClick={submitMark} 
                    className="text-sm bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 rounded-lg font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    Submit
                  </button>
                </>
              )}
              <button 
                type="button"
                onClick={handlePrevInModal}
                className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-lg font-semibold transition-colors cursor-pointer shrink-0 flex items-center justify-center shadow-xs"
                title="Previous question"
                aria-label="Previous question"
              >
                <ChevronLeft size={16} />
              </button>
              <button 
                type="button"
                onClick={handleNextInModal}
                className="bg-emerald-600 hover:bg-emerald-700 text-white p-2 rounded-lg font-semibold transition-colors cursor-pointer shrink-0 flex items-center justify-center shadow-xs"
                title="Save and advance to next question"
                aria-label="Next question"
              >
                <ChevronRight size={16} />
              </button>
              <button 
                type="button"
                onClick={() => {setShowMarkPopup(false); setPendingAnno(null); setIsSkipped(false);}} 
                className="text-sm bg-gray-200 hover:bg-gray-300 text-gray-700 px-3 py-2 rounded-lg font-semibold transition-colors cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Canvas Container */}
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden flex flex-col flex-1 min-h-[400px] relative">

        {/* PDF Loading Overlay */}
        {loadingPdf && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/90 backdrop-blur-sm">
            {/* Spinner */}
            <div className="relative flex items-center justify-center mb-5">
              <div className="w-16 h-16 rounded-full border-4 border-teal-100 border-t-teal-600 animate-spin" />
              <div className="absolute w-10 h-10 rounded-full border-4 border-transparent border-b-teal-400 animate-spin" style={{ animationDirection: 'reverse', animationDuration: '0.75s' }} />
              <div className="absolute">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0d9488" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="animate-pulse">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="16" y1="13" x2="8" y2="13" />
                  <line x1="16" y1="17" x2="8" y2="17" />
                  <polyline points="10 9 9 9 8 9" />
                </svg>
              </div>
            </div>
            {/* Label */}
            <p className="text-sm font-semibold text-teal-700 tracking-wide">Loading PDF…</p>
            <p className="text-xs text-gray-400 mt-1">Please wait while the document is being prepared</p>
            {/* Progress dots */}
            <div className="flex gap-1.5 mt-4">
              <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-bounce" style={{ animationDelay: '0ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-teal-400 animate-bounce" style={{ animationDelay: '150ms' }} />
              <span className="w-1.5 h-1.5 rounded-full bg-teal-300 animate-bounce" style={{ animationDelay: '300ms' }} />
            </div>
          </div>
        )}

        {/* Page Render Loading Overlay (brief on-demand page flip) */}
        {pageLoading && !loadingPdf && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-white/70 backdrop-blur-[1px] pointer-events-none">
            <div className="w-10 h-10 rounded-full border-3 border-teal-200 border-t-teal-600 animate-spin" />
            <p className="text-xs font-semibold text-teal-800 mt-2">Loading page {currentPage + 1}…</p>
          </div>
        )}

        {/* PDF Error / Access Restricted Overlay */}
        {pdfError && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white/95 p-6 text-center">
            <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center text-red-600 mb-3 shadow-inner">
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <line x1="12" y1="8" x2="12" y2="12"/>
                <line x1="12" y1="16" x2="12.01" y2="16"/>
              </svg>
            </div>
            <h3 className="text-base font-bold text-gray-800 mb-1">Access Restricted</h3>
            <p className="text-sm text-red-600 max-w-md font-medium">{pdfError}</p>
          </div>
        )}

        {/* Absolute PDF Navigation Overlays */}
        {pdfPages.length > 0 && (
          <>
            <button
              onClick={() => setCurrentPage(Math.max(0, currentPage - 1))}
              disabled={currentPage === 0}
              className="absolute left-4 top-1/2 -translate-y-1/2 p-3 bg-black/40 hover:bg-black/60 text-white rounded-full transition-all disabled:opacity-0 z-10 shadow-lg backdrop-blur-sm"
              title="Previous Page"
            >
              <ChevronLeft size={24} />
            </button>
            <button
              onClick={() => setCurrentPage(Math.min(pdfPages.length - 1, currentPage + 1))}
              disabled={currentPage === pdfPages.length - 1}
              className="absolute right-4 top-1/2 -translate-y-1/2 p-3 bg-black/40 hover:bg-black/60 text-white rounded-full transition-all disabled:opacity-0 z-10 shadow-lg backdrop-blur-sm"
              title="Next Page"
            >
              <ChevronRight size={24} />
            </button>
            
            {/* Page Indicator */}
            <div className="absolute top-4 right-4 bg-black/60 backdrop-blur-sm text-white px-3 py-1 rounded-full text-xs font-bold z-10 shadow-md">
              Page {currentPage + 1} of {pdfPages.length}
            </div>
          </>
        )}

        <div
          ref={canvasContainerRef}
          data-annotator-container="true"
          onContextMenu={handleContextMenu}
          className="bg-gray-100 overflow-auto flex-1 flex justify-center p-4 relative select-none"
          onMouseUp={handleTextSelection}
          onMouseMove={(e) => {
            if (panStateRef.current.isPanning) {
              const container = canvasContainerRef.current;
              if (container) {
                const dx = e.clientX - panStateRef.current.startX;
                const dy = e.clientY - panStateRef.current.startY;
                container.scrollLeft = panStateRef.current.scrollLeft - dx;
                container.scrollTop = panStateRef.current.scrollTop - dy;
              }
            }
          }}
          onMouseLeave={() => {
            panStateRef.current.isPanning = false;
          }}
        >
          <div
            className="relative flex-shrink-0"
            style={{ width: canvasSize.width * zoom, height: canvasSize.height * zoom }}
          >
            <canvas
              ref={canvasRef}
              onMouseDown={startDrawing}
              onMouseMove={draw}
              onMouseUp={stopDrawing}
              onMouseLeave={stopDrawing}
              onContextMenu={handleContextMenu}
              onDoubleClick={handleDoubleClick}
              style={{ width: canvasSize.width * zoom, height: canvasSize.height * zoom }}
              className={`block max-w-none bg-white shadow-md rounded-lg ${tool === 'move' ? 'cursor-move' : tool ? 'cursor-crosshair' : 'cursor-default'}`}
            />

            {/* Google Docs-style Floating Pill Bar directly below the selected annotation */}
            {!readOnly && showAnnotationTools && !isCurrentPageBlank && !isFirstPage && selectedAnno && selectedAnno.type !== 'blank_page' && (selectedAnno.page === undefined || selectedAnno.page === currentPage) && (() => {
              const isPenSelected = selectedAnno.type === 'pen';
              const currentSizeVal = isPenSelected
                ? (selectedAnno.lineWidth || lineWidth)
                : (selectedAnno.fontSize || selectedAnno.size || (selectedAnno.type === 'text' ? 16 : DEFAULT_MARK_ANNO_SIZE));
              const minSizeVal = isPenSelected ? 1 : 10;
              const maxSizeVal = isPenSelected ? 20 : 48;
              const stepVal = isPenSelected ? 1 : 2;
              const isBoldSelected = selectedAnno.bold !== undefined ? Boolean(selectedAnno.bold) : true;
              const isItalicSelected = Boolean(selectedAnno.italic);

              const scaledW = (canvasSize.width || 800) * zoom;
              const scaledH = (canvasSize.height || 600) * zoom;

              let anchorCenterX = (selectedAnno.x ?? 0) * zoom;
              let anchorBottomY = (selectedAnno.y ?? 0) * zoom;
              let anchorTopY = anchorBottomY;

              if (selectedAnno.type === 'text') {
                const tSize = (selectedAnno.fontSize || selectedAnno.size || 16) * zoom;
                const estW = Math.max(40 * zoom, (selectedAnno.text?.length || 1) * tSize * 0.6);
                anchorCenterX = (selectedAnno.x || 0) * zoom + estW / 2;
                anchorTopY = (selectedAnno.y || 0) * zoom - tSize;
                anchorBottomY = (selectedAnno.y || 0) * zoom + 10;
              } else if (isPenSelected && selectedAnno.points?.length > 0) {
                const xs = selectedAnno.points.map(p => p.x * zoom);
                const ys = selectedAnno.points.map(p => p.y * zoom);
                anchorCenterX = (Math.min(...xs) + Math.max(...xs)) / 2;
                anchorTopY = Math.min(...ys) - 8;
                anchorBottomY = Math.max(...ys) + 10;
              } else {
                const halfSym = (isMarkAnno(selectedAnno)
                  ? FIXED_MARK_SYMBOL_SIZE * 1.35
                  : Math.max(15, selectedAnno.size ? selectedAnno.size * 1.35 : (selectedAnno.lineWidth || 2) * 10)) * zoom;
                anchorCenterX = (selectedAnno.x || 0) * zoom;
                anchorTopY = (selectedAnno.y || 0) * zoom - halfSym - 6;
                anchorBottomY = (selectedAnno.y || 0) * zoom + halfSym + 10;
              }

              const pillApproxWidth = 178;
              const pillHeight = 40;
              const leftPos = Math.max(8, Math.min(scaledW - pillApproxWidth - 8, anchorCenterX - pillApproxWidth / 2));
              const topPos = anchorBottomY + pillHeight + 8 <= scaledH
                ? anchorBottomY
                : Math.max(8, anchorTopY - pillHeight);

              return (
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  style={{ left: `${leftPos}px`, top: `${topPos}px` }}
                  className="absolute z-30 flex items-center gap-1 bg-white rounded-full border border-gray-200/90 px-2 py-1 shadow-[0_6px_20px_rgba(0,0,0,0.16)] animate-in fade-in zoom-in-95 duration-150 select-none"
                >
                  {/* Size (- / value / +) */}
                  <button
                    type="button"
                    onClick={() => applyAnnotationStyle(
                      isPenSelected
                        ? { lineWidth: Math.max(minSizeVal, currentSizeVal - stepVal) }
                        : { size: Math.max(minSizeVal, currentSizeVal - stepVal) }
                    )}
                    disabled={currentSizeVal <= minSizeVal}
                    className="w-6 h-6 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-700 disabled:opacity-35 transition-colors cursor-pointer"
                    title="Decrease Size"
                  >
                    <Minus size={13} />
                  </button>
                  <span className="min-w-[26px] text-center text-xs font-bold text-gray-800">
                    {currentSizeVal}
                  </span>
                  <button
                    type="button"
                    onClick={() => applyAnnotationStyle(
                      isPenSelected
                        ? { lineWidth: Math.min(maxSizeVal, currentSizeVal + stepVal) }
                        : { size: Math.min(maxSizeVal, currentSizeVal + stepVal) }
                    )}
                    disabled={currentSizeVal >= maxSizeVal}
                    className="w-6 h-6 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-700 disabled:opacity-35 transition-colors cursor-pointer"
                    title="Increase Size"
                  >
                    <Plus size={13} />
                  </button>

                  <div className="w-px h-4 bg-gray-200 mx-0.5" />

                  {/* Bold (B) */}
                  <button
                    type="button"
                    onClick={() => applyAnnotationStyle({ bold: !isBoldSelected })}
                    className={`w-7 h-7 flex items-center justify-center rounded-full transition-all cursor-pointer ${
                      isBoldSelected
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                    title="Bold"
                  >
                    <Bold size={14} />
                  </button>

                  {/* Italic (I) */}
                  <button
                    type="button"
                    onClick={() => applyAnnotationStyle({ italic: !isItalicSelected })}
                    className={`w-7 h-7 flex items-center justify-center rounded-full transition-all cursor-pointer ${
                      isItalicSelected
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-gray-700 hover:bg-gray-100'
                    }`}
                    title="Italic"
                  >
                    <Italic size={14} />
                  </button>
                </div>
              );
            })()}
          </div>
        </div>

        {/* PDF Navigation (Removed in favor of overlay arrows) */}
      </div>
    </div>
  </div>
  );
});

export default PDFAnnotator;
