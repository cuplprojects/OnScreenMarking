import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronUp,
  Save,
  CheckCircle,
  RotateCcw,
  Loader,
  Type,
  X,
  FileText,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Barcode,
  Check,
  Lock,
  Shield,
  ClipboardList,
  AlertTriangle,
  Clock
} from "lucide-react";
import PDFAnnotator from "../components/PDFAnnotator";
import sectionService from "../services/sectionService";
import markingService from "../services/markingService";
import paperService from "../services/paperService";
import userService from "../services/userService";
import apiCall from "../services/api";
import { useAuth } from "../context/AuthContext";
import { getContextId } from "../utils/urlContext";
import message from "../services/messageService";
import { MarkingStatus } from "../constants/enums";
import { decryptId, encryptId } from "../utils/encryption";

// Helper to extract landmarks from an image URL or base64
const extractImageLandmarks = async (imageSrc, landmarker) => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0);
      try {
        const results = landmarker.detect(canvas);
        if (results.faceLandmarks && results.faceLandmarks.length > 0) {
          resolve(results.faceLandmarks[0]);
        } else {
          resolve(null);
        }
      } catch (e) {
        console.error("Landmarker static detect error:", e);
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageSrc;
  });
};

// Helper to compare two sets of facial landmarks by calculating average Euclidean distance
const compareFaces = (face1, face2) => {
  if (!face1 || !face2 || face1.length === 0 || face2.length === 0) return 1.0;
  
  // Normalize face1 (registered)
  let minX1 = 1, maxX1 = 0, minY1 = 1, maxY1 = 0;
  for (const lm of face1) {
    if (lm.x < minX1) minX1 = lm.x;
    if (lm.x > maxX1) maxX1 = lm.x;
    if (lm.y < minY1) minY1 = lm.y;
    if (lm.y > maxY1) maxY1 = lm.y;
  }
  const w1 = maxX1 - minX1 || 1;
  const h1 = maxY1 - minY1 || 1;
  const cx1 = (minX1 + maxX1) / 2;
  const cy1 = (minY1 + maxY1) / 2;

  // Normalize face2 (live frame)
  let minX2 = 1, maxX2 = 0, minY2 = 1, maxY2 = 0;
  for (const lm of face2) {
    if (lm.x < minX2) minX2 = lm.x;
    if (lm.x > maxX2) maxX2 = lm.x;
    if (lm.y < minY2) minY2 = lm.y;
    if (lm.y > maxY2) maxY2 = lm.y;
  }
  const w2 = maxX2 - minX2 || 1;
  const h2 = maxY2 - minY2 || 1;
  const cx2 = (minX2 + maxX2) / 2;
  const cy2 = (minY2 + maxY2) / 2;

  // Compute mean distance between normalized coordinates
  let sumDist = 0;
  const len = Math.min(face1.length, face2.length);
  for (let i = 0; i < len; i++) {
    const nX1 = (face1[i].x - cx1) / w1;
    const nY1 = (face1[i].y - cy1) / h1;
    const nX2 = (face2[i].x - cx2) / w2;
    const nY2 = (face2[i].y - cy2) / h2;

    const dx = nX1 - nX2;
    const dy = nY1 - nY2;
    sumDist += Math.sqrt(dx * dx + dy * dy);
  }
  return sumDist / len;
};

// Modular Subcomponents
import { MarkingLoadingView, MarkingErrorView, ProctorWarningBanner, SecurityOverlays } from "../components/examiner/MarkingStatusViews";
import { MarkingHeader } from "../components/examiner/MarkingHeader";
import { QuestionPaperViewer } from "../components/examiner/QuestionPaperViewer";
import { QuestionPalette } from "../components/examiner/QuestionPalette";
import { MarkingActions, RemarksSection } from "../components/examiner/MarkingActions";
import { RemarksModal, GroupSwitchModal } from "../components/examiner/Modals";
import { LiveCameraPip } from "../components/examiner/LiveCameraPip";

const ExaminerMarking = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, userType } = useAuth();
  
  const { scriptId: routeScriptId } = useParams();
  
  // Get parameters from route param /marking/:scriptId, location state, or URL search params (decrypts if encrypted)
  const queryParams = new URLSearchParams(location.search);
  const rawScriptId = routeScriptId || location.state?.scriptId || getContextId(queryParams, 'scriptId');
  const scriptId = rawScriptId ? decryptId(rawScriptId) : null;
  const rawPaperId = location.state?.paperId || queryParams.get('paperId');
  const [paperId, setPaperId] = useState(rawPaperId ? decryptId(rawPaperId) : null);
  const rawProjectPaperId = location.state?.projectPaperId || queryParams.get('projectPaperId');
  const [projectPaperId, setProjectPaperId] = useState(rawProjectPaperId ? decryptId(rawProjectPaperId) : null);
  const rawBatchId = location.state?.batchId || queryParams.get('batchId');
  const [batchId, setBatchId] = useState(rawBatchId ? decryptId(rawBatchId) : null);
  const rawAllocationId = location.state?.allocationId || queryParams.get('allocationId');
  const [allocationId, setAllocationId] = useState(rawAllocationId ? decryptId(rawAllocationId) : null);
  // Derive examiner strictly from verified session user
  const examinerId = user?.id;
  const [studentName, setStudentName] = useState(location.state?.studentName || queryParams.get('studentName'));
  const [rollNo, setRollNo] = useState(location.state?.rollNo || queryParams.get('rollNo'));
  const [subject, setSubject] = useState(location.state?.subject || queryParams.get('subject'));
  const [cleanPdfUrl, setCleanPdfUrl] = useState(location.state?.cleanPdfUrl || queryParams.get('cleanPdfUrl'));
  // Avoid accepting arbitrary external URLs from query parameters
  const [rawQpPdfUrl, setRawQpPdfUrl] = useState(location.state?.questionPaperPdfUrl || null);
  
  const isAdmin = userType === 'admin' || userType === 'superadmin';
  const isCoordinator = userType === 'coordinator';
  const isReadOnly = location.state?.readOnly === true || 
                     queryParams.get('readOnly') === 'true' || 
                     isAdmin || 
                     isCoordinator;

  const apiBaseUrl = import.meta.env.VITE_API_URL;
  const pdfUrl = scriptId ? `${apiBaseUrl}/Scripts/${scriptId}/pdf` : null;

  const [sections, setSections] = useState([]);
  const [paperInfo, setPaperInfo] = useState(null);
  const [fetchedQpUrl, setFetchedQpUrl] = useState("");
  const effectiveQpPdfUrl = rawQpPdfUrl || fetchedQpUrl || paperInfo?.questionPaperPdfUrl || paperInfo?.pdfUrl || "";

  const [expandedSections, setExpandedSections] = useState({});
  const [questionMarks, setQuestionMarks] = useState({});
  const [totalObtained, setTotalObtained] = useState(0);
  const [remarks, setRemarks] = useState("");
  const [proctorWarning, setProctorWarning] = useState("");
  const [isFaceDetectionEnabled, setIsFaceDetectionEnabled] = useState(null);
  const [cameraStatus, setCameraStatus] = useState('idle'); // 'idle' | 'initializing' | 'ready' | 'error'
  const [faceVerified, setFaceVerified] = useState(false);
  const landmarkerRef = useRef(null);
  const [isLandmarkerLoaded, setIsLandmarkerLoaded] = useState(false);
  const registeredLandmarksRef = useRef(null);
  const consecutiveMismatchesRef = useRef(0);
  const [sectionAttemptCounts, setSectionAttemptCounts] = useState({}); // Track attempted questions per section
  const [submitted, setSubmitted] = useState(false);
  const [markingStatus, setMarkingStatus] = useState(null); // Track status from markings table
  // Marking is locked/submitted if status in markings table is 'submitted'
  const isMarkingSubmitted = markingStatus === MarkingStatus.SUBMITTED || submitted; 
  const isEffectiveReadOnly = isReadOnly || isMarkingSubmitted;
  const requiresFaceDetection = isFaceDetectionEnabled === true && !isAdmin && !isCoordinator;
  const isFaceDetectionBlocked = requiresFaceDetection && (cameraStatus !== 'ready' || !faceVerified || Boolean(proctorWarning)); 
  const [saving, setSaving] = useState(false);
  const [groupSwitchModal, setGroupSwitchModal] = useState(null);

  // TimePerCopy active evaluation timer state
  const [timePerCopyMinutes, setTimePerCopyMinutes] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [serverActiveSeconds, setServerActiveSeconds] = useState(0);
  const serverActiveSecondsRef = useRef(0);
  const unsyncedActiveSecondsRef = useRef(0);
  const isFlushingTimeRef = useRef(false);

  // Reset active time counters when switching scripts
  const ensureMarkingPromiseRef = useRef(null);
  const markingIdRef = useRef(null);
  const markingExaminerIdRef = useRef(null);
  const lastSavedDraftSigRef = useRef(null);
  const latestDraftStateRef = useRef({
    questionMarks: {},
    annotations: [],
    scriptId: null,
    examinerId: null,
    canSave: false,
    dirty: false,
  });

  useEffect(() => {
    unsyncedActiveSecondsRef.current = 0;
    serverActiveSecondsRef.current = 0;
    markingIdRef.current = null;
    markingExaminerIdRef.current = null;
    ensureMarkingPromiseRef.current = null;
    lastSavedDraftSigRef.current = null;
    setMarkingId(null);
    setAnnotations([]);
    setServerActiveSeconds(0);
    setTimePerCopyMinutes(0);
    setRemainingSeconds(0);
  }, [scriptId]);

  const flushActiveMarkingTime = useCallback(async ({ keepalive = false } = {}) => {
    const targetMarkingId = markingIdRef.current || markingId;
    if ((!targetMarkingId && !allocationId) || isMarkingSubmitted || isEffectiveReadOnly || isAdmin || isCoordinator) {
      return serverActiveSecondsRef.current;
    }
    const delta = unsyncedActiveSecondsRef.current;
    if (delta <= 0) {
      return serverActiveSecondsRef.current;
    }
    if (isFlushingTimeRef.current && !keepalive) {
      return serverActiveSecondsRef.current;
    }

    unsyncedActiveSecondsRef.current -= delta;
    if (!keepalive) isFlushingTimeRef.current = true;

    try {
      const res = targetMarkingId
        ? await markingService.syncActiveTime(targetMarkingId, delta, keepalive)
        : await markingService.syncAllocationActiveTime(allocationId, delta, keepalive);
      if (typeof res?.activeSecondsSpent === 'number') {
        serverActiveSecondsRef.current = res.activeSecondsSpent;
        setServerActiveSeconds(res.activeSecondsSpent);
      }
      return res?.activeSecondsSpent ?? serverActiveSecondsRef.current;
    } catch (err) {
      if (!keepalive) {
        unsyncedActiveSecondsRef.current += delta;
      }
      return serverActiveSecondsRef.current;
    } finally {
      if (!keepalive) isFlushingTimeRef.current = false;
    }
  }, [markingId, allocationId, isMarkingSubmitted, isEffectiveReadOnly, isAdmin, isCoordinator]);

  // Active TimePerCopy countdown timer effect (pauses when tab hidden/closed, resumes from DB total)
  useEffect(() => {
    if (!timePerCopyMinutes || timePerCopyMinutes <= 0 || isMarkingSubmitted || isEffectiveReadOnly || isAdmin || isCoordinator || (!markingId && !allocationId)) {
      setRemainingSeconds(0);
      return;
    }

    const requiredTotalSec = timePerCopyMinutes * 60;
    const computeLeft = () => {
      const totalActive = serverActiveSecondsRef.current + unsyncedActiveSecondsRef.current;
      return Math.max(0, requiredTotalSec - totalActive);
    };

    setRemainingSeconds(computeLeft());

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      const leftBeforeTick = computeLeft();
      if (leftBeforeTick > 0) {
        unsyncedActiveSecondsRef.current += 1;
      }
      const leftAfterTick = computeLeft();
      setRemainingSeconds(leftAfterTick);

      if (unsyncedActiveSecondsRef.current >= 15 || (leftAfterTick === 0 && unsyncedActiveSecondsRef.current > 0)) {
        flushActiveMarkingTime();
      }
    }, 1000);

    const handleVisibilityChange = () => {
      if (document.hidden && unsyncedActiveSecondsRef.current > 0) {
        flushActiveMarkingTime({ keepalive: true });
      }
    };

    const handlePageHide = () => {
      if (unsyncedActiveSecondsRef.current > 0) {
        flushActiveMarkingTime({ keepalive: true });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      if (unsyncedActiveSecondsRef.current > 0) {
        flushActiveMarkingTime({ keepalive: true });
      }
    };
  }, [timePerCopyMinutes, isMarkingSubmitted, isEffectiveReadOnly, isAdmin, isCoordinator, markingId, allocationId, serverActiveSeconds, flushActiveMarkingTime]);
  const [annotations, setAnnotations] = useState([]);
  const [selectedQuestion, setSelectedQuestion] = useState(null);
  const [showRemarksModal, setShowRemarksModal] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [markingId, setMarkingId] = useState(null);
  const [saveStatus, setSaveStatus] = useState(null); 
  const [showQpModal, setShowQpModal] = useState(false);
  const [isQpCollapsed, setIsQpCollapsed] = useState(true);
  const [qpWidth, setQpWidth] = useState(320);
  const qpDragRef = useRef(null);
  const [stream, setStream] = useState(null);
  const videoRef = useRef(null);
  const [isBlurred, setIsBlurred] = useState(false);
  const annotatorRef = useRef(null);

  // QP panel drag-to-resize handlers
  const handleQpDragStart = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = qpWidth;

    const onMouseMove = (moveEvent) => {
      const delta = moveEvent.clientX - startX;
      const newWidth = Math.min(600, Math.max(200, startWidth + delta));
      setQpWidth(newWidth);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  };

  // Security Print & Screenshot Prevention
  useEffect(() => {
    const handleContextMenu = (e) => {
      // Allow right-click on the PDF canvas or annotator container so examiners can allot marks
      if (
        e.target.tagName === 'CANVAS' || 
        e.target.closest('canvas') ||
        e.target.closest('[data-annotator-container="true"]')
      ) {
        return;
      }
      e.preventDefault();
    };

    const handleKeyDown = (e) => {
      // Ctrl+P or Cmd+P
      if ((e.ctrlKey || e.metaKey) && e.key === 'p') {
        e.preventDefault();
        message.warning("Printing is disabled on this secure marking page.");
        return;
      }
      // Ctrl+S or Cmd+S
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        return;
      }
      // F12 or Ctrl+Shift+I / Cmd+Opt+I
      if (e.key === 'F12' || ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'I')) {
        e.preventDefault();
        return;
      }
      // PrintScreen key
      if (e.key === 'PrintScreen' || e.key === 'PrtScn' || e.keyCode === 44) {
        e.preventDefault();
        
        // Show solid black security mask immediately to prevent OS screenshot capture
        const mask = document.getElementById("secure-screenshot-mask");
        if (mask) {
          mask.style.display = 'flex';
        }
        
        // Clear clipboard
        try {
          navigator.clipboard.writeText("");
        } catch (err) {}
        
        message.error("Screenshots are strictly prohibited on this secure marking page.");
        
        // Restore visibility after a delay
        setTimeout(() => {
          if (mask) {
            mask.style.display = 'none';
          }
        }, 1000);
        return;
      }
    };

    const handleKeyUp = (e) => {
      // PrintScreen key (in Chrome, PrintScreen triggers keyup but not keydown)
      if (e.key === 'PrintScreen' || e.key === 'PrtScn' || e.keyCode === 44) {
        e.preventDefault();
        
        // Show solid black security mask immediately to prevent OS screenshot capture
        const mask = document.getElementById("secure-screenshot-mask");
        if (mask) {
          mask.style.display = 'flex';
        }
        
        // Clear clipboard
        try {
          navigator.clipboard.writeText("");
        } catch (err) {}
        
        message.error("Screenshots are strictly prohibited on this secure marking page.");
        
        // Restore visibility after a delay
        setTimeout(() => {
          if (mask) {
            mask.style.display = 'none';
          }
        }, 1000);
      }
    };

    const handleCopy = (e) => {
      e.preventDefault();
      message.warning("Copying text is disabled for security reasons.");
    };

    const handleVisibilityChange = () => {
      // Only trigger blur protection if the page is actually hidden (tab switch, minimize, etc.)
      if (document.hidden) {
        setIsBlurred(true);
      } else {
        setIsBlurred(false);
        // Wipe clipboard on refocus
        try {
          navigator.clipboard.writeText("");
        } catch (err) {}
      }
    };

    // Keep blur/focus for legacy support but make them less aggressive
    const handleBlur = () => {
      // Use a longer timeout and only trigger if page is actually hidden
      setTimeout(() => {
        if (document.hidden) {
          setIsBlurred(true);
        }
      }, 300);
    };

    const handleFocus = () => {
      if (!document.hidden) {
        setIsBlurred(false);
      }
      // Immediately wipe clipboard on refocus (in case an OS screenshot utility was opened)
      try {
        navigator.clipboard.writeText("");
      } catch (err) {}
    };

    const style = document.createElement("style");
    style.id = "secure-marking-print-block";
    style.innerHTML = `
      @media print {
        body {
          display: none !important;
        }
        html {
          display: none !important;
        }
      }
      .secure-marking-container {
        user-select: none !important;
        -webkit-user-select: none !important;
        -moz-user-select: none !important;
        -ms-user-select: none !important;
      }
    `;
    document.head.appendChild(style);

    window.addEventListener("contextmenu", handleContextMenu);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("copy", handleCopy);
    window.addEventListener("cut", handleCopy);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      const printStyle = document.getElementById("secure-marking-print-block");
      if (printStyle) printStyle.remove();
      window.removeEventListener("contextmenu", handleContextMenu);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("copy", handleCopy);
      window.removeEventListener("cut", handleCopy);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (loading || isFaceDetectionEnabled === null) return;

    if (!requiresFaceDetection) {
      setCameraStatus('idle');
      setFaceVerified(true);
      setProctorWarning('');
      setStream(prev => {
        if (prev) prev.getTracks().forEach(track => track.stop());
        return null;
      });
      return;
    }

    let cancelled = false;
    let activeStream = null;

    const startWebcam = async () => {
      setCameraStatus('initializing');
      setFaceVerified(false);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setProctorWarning('No Camera');
        return;
      }
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
        if (cancelled) {
          mediaStream.getTracks().forEach(track => track.stop());
          return;
        }
        activeStream = mediaStream;
        const videoTrack = mediaStream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            setCameraStatus('error');
            setFaceVerified(false);
            setProctorWarning('No Camera');
          };
          videoTrack.onmute = () => {
            setCameraStatus('error');
            setFaceVerified(false);
            setProctorWarning('No Camera');
          };
          videoTrack.onunmute = () => {
            if (videoTrack.readyState === 'live' && videoTrack.enabled) {
              setCameraStatus('ready');
              setProctorWarning((prev) => (prev === 'No Camera' ? '' : prev));
            }
          };
        }
        const isTrackLive = !videoTrack || (videoTrack.readyState === 'live' && videoTrack.enabled && !videoTrack.muted);
        setStream(mediaStream);
        setCameraStatus(isTrackLive ? 'ready' : 'error');
        if (!isTrackLive) {
          setProctorWarning('No Camera');
        }
        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
      } catch (err) {
        console.warn("Camera access denied or failed:", err);
        if (!cancelled) {
          setCameraStatus('error');
          setFaceVerified(false);
          setProctorWarning('No Camera');
        }
      }
    };

    startWebcam();

    return () => {
      cancelled = true;
      if (activeStream) {
        activeStream.getTracks().forEach(track => track.stop());
      }
    };
  }, [loading, isFaceDetectionEnabled, requiresFaceDetection]);

  useEffect(() => {
    if (stream && videoRef.current && !videoRef.current.srcObject) {
      videoRef.current.srcObject = stream;
    }
  }, [stream, videoRef.current]); 

  // Dynamic continuous proctoring facial matching (only when face detection is enabled for the university)
  useEffect(() => {
    if (loading || !requiresFaceDetection || !stream) return;

    let intervalId = null;
    let initialTimeoutId = null;
    let localLandmarker = null;
    let cancelled = false;

    const setupProctoring = async () => {
      try {
        const { FaceLandmarker, FilesetResolver } = await import(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8"
        );
        if (cancelled) return;
        const vision = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm"
        );
        if (cancelled) return;

        try {
          localLandmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
              delegate: "GPU"
            },
            runningMode: "IMAGE",
            numFaces: 2
          });
        } catch (gpuErr) {
          localLandmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
              delegate: "CPU"
            },
            runningMode: "IMAGE",
            numFaces: 2
          });
        }

        if (cancelled) {
          try { localLandmarker.close(); } catch (e) {}
          return;
        }

        landmarkerRef.current = localLandmarker;
        setIsLandmarkerLoaded(true);

        let profileImageBase64 = user?.profileImage;
        if (profileImageBase64 === undefined && examinerId) {
          try {
            const fetchedUser = await userService.getMe({ hideErrorToast: true });
            if (fetchedUser && fetchedUser.profileImage) {
              profileImageBase64 = fetchedUser.profileImage;
            }
          } catch (e) {
            console.error("OSM Proctoring: Failed to fetch user profile image:", e);
          }
        }

        if (profileImageBase64) {
          const landmarks = await extractImageLandmarks(profileImageBase64, localLandmarker);
          if (landmarks) {
            registeredLandmarksRef.current = landmarks;
          }
        }

        const runVerificationCheck = () => {
          if (cancelled) return;

          const activeTrack = stream?.getVideoTracks?.()[0];
          if (!stream?.active || !activeTrack || activeTrack.readyState !== 'live' || !activeTrack.enabled || activeTrack.muted) {
            setCameraStatus('error');
            setFaceVerified(false);
            setProctorWarning('No Camera');
            return;
          }

          if (!videoRef.current || !landmarkerRef.current) {
            return;
          }
          const video = videoRef.current;
          if (video.readyState < 2) {
            return;
          }

          try {
            const tempCanvas = document.createElement("canvas");
            tempCanvas.width = 160;
            tempCanvas.height = 120;
            const ctx = tempCanvas.getContext("2d");
            if (!ctx) return;

            ctx.drawImage(video, 0, 0, tempCanvas.width, tempCanvas.height);

            const results = landmarkerRef.current.detect(tempCanvas);
            const facesCount = results.faceLandmarks ? results.faceLandmarks.length : 0;

            let currentCheckWarning = "";

            if (facesCount === 0) {
              currentCheckWarning = "No Face";
            } else if (facesCount > 1) {
              currentCheckWarning = "Multiple Faces";
            } else {
              const currentLandmarks = results.faceLandmarks[0];
              if (registeredLandmarksRef.current) {
                const distance = compareFaces(registeredLandmarksRef.current, currentLandmarks);
                if (distance > 0.15) {
                  currentCheckWarning = "Mismatch";
                }
              }
            }

            if (currentCheckWarning !== "") {
              setFaceVerified(false);
              setProctorWarning((prevWarning) => (
                prevWarning !== currentCheckWarning ? currentCheckWarning : prevWarning
              ));
            } else {
              consecutiveMismatchesRef.current = 0;
              setFaceVerified(true);
              setProctorWarning("");
            }
          } catch (err) {
            console.error("OSM Proctoring Check Error:", err);
          }
        };

        initialTimeoutId = setTimeout(runVerificationCheck, 600);
        intervalId = setInterval(runVerificationCheck, 1500);
      } catch (err) {
        console.error("OSM Proctoring Setup failed:", err);
      }
    };

    setupProctoring();

    return () => {
      cancelled = true;
      if (initialTimeoutId) clearTimeout(initialTimeoutId);
      if (intervalId) clearInterval(intervalId);
      if (localLandmarker) {
        try {
          localLandmarker.close();
        } catch (e) {}
      }
    };
  }, [loading, requiresFaceDetection, stream]); 
  // Load script details and verify access on mount / scriptId change
  useEffect(() => {
    if (!scriptId) {
      setError('No script selected. Please select a script from the Scripts page.');
      setLoading(false);
      return;
    }

    const loadScriptData = async () => {
      try {
        setLoading(true);
        const scriptData = await apiCall(`/scripts/${scriptId}`);
        if (scriptData) {
          if (scriptData.paperId) setPaperId(scriptData.paperId);
          if (scriptData.projectPaperId) setProjectPaperId(scriptData.projectPaperId);
          if (scriptData.batchId) setBatchId(scriptData.batchId);
          if (scriptData.maxMarks) {
            setPaperInfo(prev => ({ ...(prev || {}), maxMarks: scriptData.maxMarks }));
          }
          const allocId = scriptData.allocationId || scriptData.AllocationId;
          if (allocId) setAllocationId(allocId);
          if (scriptData.studentName || scriptData.rollNumber) {
            setStudentName(scriptData.studentName || scriptData.rollNumber);
          }
          if (scriptData.rollNumber) setRollNo(scriptData.rollNumber);
          if (scriptData.subjectName) setSubject(scriptData.subjectName);
          if (scriptData.questionPaperPdfUrl) setRawQpPdfUrl(scriptData.questionPaperPdfUrl);
          if (scriptData.cleanPdfUrl) setCleanPdfUrl(scriptData.cleanPdfUrl);
          setIsFaceDetectionEnabled(Boolean(scriptData.isFaceDetectionEnabled));
        }
      } catch (err) {
        console.error("Failed to load script details:", err);
        const errMsg = err.response?.data?.message || err.message || "Access Denied: You are not authorized to view or evaluate this script.";
        setError(errMsg);
      } finally {
        setLoading(false);
      }
    };

    loadScriptData();
  }, [scriptId]);

  useEffect(() => {
    if (!paperId) {
      if (!scriptId) {
        setError('No paper selected. Please select a script from the Scripts page.');
        setLoading(false);
      }
      return;
    }
    fetchPaperData();
  }, [paperId]);

  const loadExistingQuestionMarks = async (mId, defaultMarks, targetExaminerId = null) => {
    try {
      let marksToLoad = null;
      let serverAnnotations = null;
      const resolvedExaminerId = targetExaminerId || markingExaminerIdRef.current || examinerId;

      // 1. Try to fetch draft marks & draft annotations from Redis/server cache
      if (scriptId && resolvedExaminerId) {
        try {
          const draftRes = await markingService.getDraftMarks(scriptId, resolvedExaminerId);
          if (draftRes && draftRes.draftData) {
            marksToLoad = draftRes.draftData;
          }
          if (draftRes && Array.isArray(draftRes.annotationsData)) {
            serverAnnotations = draftRes.annotationsData;
          }
        } catch (e) {
          console.warn("Failed to load draft marks from Redis:", e);
        }
      }

      // 2. If no draft marks, fetch saved marks from DB
      if (!marksToLoad && mId) {
        const savedMarks = await markingService.getQuestionMarks(mId);
        if (savedMarks && savedMarks.length > 0) {
          // Convert array format to object format for state
          marksToLoad = { ...defaultMarks };
          savedMarks.forEach(sm => {
            const qKey = sm.questionMasterId || sm.questionId;
            if (marksToLoad[qKey]) {
              marksToLoad[qKey] = {
                ...marksToLoad[qKey],
                marksAwarded: sm.marksAwarded,
                isSkipped: sm.isSkipped,
                remarks: sm.remarks || "",
                isAttempted: sm.isAttempted
              };
            }
          });
        }
      }

      // 3. Apply the loaded question marks
      let resolvedMarks = defaultMarks;
      if (marksToLoad) {
        // Ensure default structure is maintained in case draft is partial
        const updated = { ...defaultMarks };
        Object.keys(marksToLoad).forEach(qId => {
          const matchKey = Object.keys(updated).find(k => String(k) === String(qId)) || qId;
          if (updated[matchKey]) {
             updated[matchKey] = { ...updated[matchKey], ...marksToLoad[qId] };
          }
        });
        resolvedMarks = updated;
        setQuestionMarks(updated);
        calculateTotal(updated);
      }

      // 4. Hydrate PDF annotations from server when local sessionStorage is missing or empty
      let hydratedAnnotations = [];
      if (scriptId) {
        let localAnnos = null;
        try {
          const rawLocal = sessionStorage.getItem(`annotations_${scriptId}`);
          if (rawLocal) {
            const parsedLocal = JSON.parse(rawLocal);
            if (Array.isArray(parsedLocal)) {
              localAnnos = parsedLocal;
            }
          }
        } catch (e) {}

        if ((!localAnnos || (localAnnos.length === 0 && Array.isArray(serverAnnotations) && serverAnnotations.length > 0)) && Array.isArray(serverAnnotations)) {
          hydratedAnnotations = serverAnnotations;
          sessionStorage.setItem(`annotations_${scriptId}`, JSON.stringify(serverAnnotations));
          setAnnotations(serverAnnotations);
          annotatorRef.current?.syncAnnotations?.(serverAnnotations);
        } else if (Array.isArray(localAnnos)) {
          hydratedAnnotations = localAnnos;
          setAnnotations(localAnnos);
        }
      }

      lastSavedDraftSigRef.current = JSON.stringify({
        questionMarks: resolvedMarks,
        annotations: serverAnnotations ?? hydratedAnnotations,
      });
    } catch (err) {
      console.error("Failed to load existing question marks:", err);
    }
  };

  // Lazily create a row in Markings ONLY once the examiner actually takes marking action
  const ensureMarkingSession = async (overrideAllocId = null, overrideRemarks = null) => {
    if (markingIdRef.current || markingId) {
      return markingIdRef.current || markingId;
    }
    if (isAdmin || isCoordinator || isEffectiveReadOnly) {
      return null;
    }
    if (ensureMarkingPromiseRef.current) {
      return ensureMarkingPromiseRef.current;
    }

    const effectiveAllocId = overrideAllocId || allocationId;
    if (!effectiveAllocId || !examinerId) {
      return null;
    }

    const initialRemarks = overrideRemarks !== null ? overrideRemarks : (remarks || '');

    ensureMarkingPromiseRef.current = (async () => {
      try {
        const markingResponse = await markingService.createMarking(
          effectiveAllocId,
          examinerId,
          0,
          initialRemarks
        );
        if (markingResponse && markingResponse.id) {
          markingIdRef.current = markingResponse.id;
          setMarkingId(markingResponse.id);
          if (markingResponse.remarks) setRemarks(markingResponse.remarks);
          if (markingResponse.timePerCopyMinutes) setTimePerCopyMinutes(markingResponse.timePerCopyMinutes);
          if (typeof markingResponse.activeSecondsSpent === 'number') {
            serverActiveSecondsRef.current = markingResponse.activeSecondsSpent;
            setServerActiveSeconds(markingResponse.activeSecondsSpent);
          }
          const mStatus = markingResponse.status?.toLowerCase();
          if (mStatus) {
            setMarkingStatus(mStatus);
            if (mStatus === MarkingStatus.SUBMITTED) setSubmitted(true);
          }
          return markingResponse.id;
        }
        return null;
      } catch (err) {
        console.error('Failed to ensure marking session:', err);
        return null;
      } finally {
        ensureMarkingPromiseRef.current = null;
      }
    })();

    return ensureMarkingPromiseRef.current;
  };

  const createMarkingSession = async () => {
    try {
      // Retrieve existing marking & allocation timer info without inserting a Markings row on page open
      if (scriptId) {
        try {
          const sessionInfo = await markingService.getScriptSessionInfo(scriptId);
          if (sessionInfo?.allocationId && !allocationId) {
            setAllocationId(sessionInfo.allocationId);
          }
          if (sessionInfo?.timePerCopyMinutes) {
            setTimePerCopyMinutes(sessionInfo.timePerCopyMinutes);
          }
          if (typeof sessionInfo?.activeSecondsSpent === 'number') {
            serverActiveSecondsRef.current = sessionInfo.activeSecondsSpent;
            setServerActiveSeconds(sessionInfo.activeSecondsSpent);
          }
          if (sessionInfo?.examinerId) {
            markingExaminerIdRef.current = sessionInfo.examinerId;
          } else if (examinerId) {
            markingExaminerIdRef.current = examinerId;
          }
          if (sessionInfo?.hasMarking && sessionInfo?.id) {
            markingIdRef.current = sessionInfo.id;
            setMarkingId(sessionInfo.id);
            if (sessionInfo.remarks) setRemarks(sessionInfo.remarks);
            const mStatus = sessionInfo.status?.toLowerCase();
            if (mStatus) {
              setMarkingStatus(mStatus);
              if (mStatus === MarkingStatus.SUBMITTED) setSubmitted(true);
            }
            return sessionInfo.id;
          }
        } catch (err) {
          console.warn('Failed to fetch marking session info:', err);
        }
      }

      if (isAdmin || isCoordinator || isEffectiveReadOnly) {
        return null;
      }

      if (!allocationId && scriptId) {
        try {
          const allocRes = await apiCall(`/allocations/script/${scriptId}`);
          const fetchedAllocId = allocRes?.allocationId || allocRes?.AllocationId;
          if (fetchedAllocId) {
            setAllocationId(fetchedAllocId);
          }
        } catch (allocErr) {
          console.warn("Failed to fetch script allocation:", allocErr);
        }
      }

      return null;
    } catch (err) {
      console.error('Failed to load marking session:', err);
      setError('Failed to load marking session. Please try again.');
    }
  };

  const fetchPaperData = async () => {
    try {
      setLoading(true);
      // Fetch paper details to get questionPaperPdfUrl
      if (paperId) {
        try {
          const fullPaper = await paperService.getPaperById(paperId);
          if (fullPaper) {
            setPaperInfo(fullPaper);
            if (fullPaper.questionPaperPdfUrl) {
              setFetchedQpUrl(fullPaper.questionPaperPdfUrl);
            }
          }
        } catch (qpErr) {
          console.warn("Failed to fetch full paper by ID:", qpErr);
        }
      }

      // Fetch ProjectPaperSections using batchId, projectPaperId, or scriptId
      let data = null;
      let effectiveProjectPaperId = projectPaperId;
      let effectiveBatchId = batchId;

      if ((!effectiveProjectPaperId || !effectiveBatchId) && scriptId) {
        try {
          const scriptData = await apiCall(`/scripts/${scriptId}`);
          if (!effectiveProjectPaperId && scriptData?.projectPaperId) {
            effectiveProjectPaperId = scriptData.projectPaperId;
            setProjectPaperId(effectiveProjectPaperId);
          }
          if (!effectiveBatchId && scriptData?.batchId) {
            effectiveBatchId = scriptData.batchId;
            setBatchId(effectiveBatchId);
          }
          if (scriptData?.maxMarks) {
            setPaperInfo(prev => ({ ...(prev || {}), maxMarks: scriptData.maxMarks }));
          }
        } catch (scriptErr) {
          console.warn("Failed to fetch script to get projectPaperId/batchId:", scriptErr);
        }
      }

      if (effectiveBatchId || effectiveProjectPaperId || scriptId) {
        try {
          data = await sectionService.getProjectPaperSections({
            projectPaperId: effectiveProjectPaperId,
            batchId: effectiveBatchId,
            scriptId: scriptId
          });
        } catch (secErr) {
          console.warn("Failed to fetch sections by batchId/projectPaperId:", secErr);
        }
      }

      // Fallback: filter by paperId if we still have no data
      const getSectionsList = (res) => Array.isArray(res) ? res : (res?.sections || []);
      if (!data || getSectionsList(data).length === 0) {
        try {
          data = await sectionService.getProjectPaperSections({ paperId, batchId: effectiveBatchId, scriptId });
        } catch (fallbackErr) {
          console.warn("Fallback section fetch also failed:", fallbackErr);
        }
      }

      // Normalize data shape: handle both envelope { projectPaper, sections } and array
      const rawSections = getSectionsList(data);
      const paperInfoObj = data?.projectPaper || rawSections[0]?.projectPaper;
      const resolvedMaxMarks = data?.totalPaperMarks || paperInfoObj?.maxMarks || rawSections[0]?.totalPaperMarks;

      if (rawSections && rawSections.length > 0) {
        const normalizedData = rawSections.map(section => {
          const qs = section.questions || [];
          const qCount = qs.length > 0 ? qs.length : (Number(section.totalQuestions) || 0);
          const secTotal = Number(section.totalMarks) || 0;
          const fallbackQMarks = (secTotal > 0 && qCount > 0) ? parseFloat((secTotal / qCount).toFixed(2)) : 0;

          return {
            ...section,
            questions: qs.map(q => ({
              ...q,
              marks: Number(q.marks) > 0 ? Number(q.marks) : fallbackQMarks,
              sectionId: section.id // ensure sectionId links back to the section
            }))
          };
        });

        setSections(normalizedData);

        // Extract paper info and max marks
        if (paperInfoObj) {
          setPaperInfo(prev => ({ ...(prev || {}), ...paperInfoObj, maxMarks: resolvedMaxMarks || prev?.maxMarks }));
        } else if (resolvedMaxMarks) {
          setPaperInfo(prev => ({ ...(prev || {}), maxMarks: resolvedMaxMarks }));
        }

        const expanded = {};
        const marks = {};
        const attemptCounts = {};

        normalizedData.forEach((section) => {
          expanded[section.id] = true; // All sections open by default
          attemptCounts[section.id] = 0; // Initialize attempt count for section
          section.questions?.forEach((q) => {
            marks[q.questionId] = {
              marksAwarded: 0,
              isSkipped: false,
              remarks: "",
              isAttempted: false,
              maxMarks: q.marks,
              questionNo: q.questionNo
            };
          });
        });

        setExpandedSections(expanded);
        setQuestionMarks(marks);
        setSectionAttemptCounts(attemptCounts);

        // Auto-select first question so annotation tool is immediately enabled
        const firstQ = normalizedData[0]?.questions?.[0];
        if (firstQ) {
          setSelectedQuestion((prev) => prev || firstQ.questionId);
        }

        // Load session and any saved draft marks & annotations
        const mId = await createMarkingSession();
        await loadExistingQuestionMarks(mId, marks, markingExaminerIdRef.current || examinerId);
      }
    } catch (err) {
      setError("Failed to fetch paper data. Please check connection.");
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleAnnotationsChange = (newAnnotations, { isInitialSync = false } = {}) => {
    setAnnotations(newAnnotations);

    if (
      !isInitialSync &&
      !loading &&
      !isEffectiveReadOnly &&
      !isAdmin &&
      !isCoordinator &&
      !isFaceDetectionBlocked &&
      newAnnotations.length > 0 &&
      !markingIdRef.current &&
      !markingId
    ) {
      ensureMarkingSession();
    }
    
    // SYNC LOGIC: Map marks from annotations back to the question Palette
    setQuestionMarks(prev => {
      const updated = { ...prev };
      
      // On live canvas edits, reset marks to recalculate cleanly from canvas annotations;
      // on initial storage hydration, keep DB-loaded right-panel marks intact unless overridden by an annotation.
      if (!isInitialSync) {
        Object.keys(updated).forEach(id => {
          updated[id] = {
            ...updated[id],
            marksAwarded: 0,
            isAttempted: false,
            // Preserve skipped status since skipped questions do not render canvas annotations
            isSkipped: Boolean(prev[id]?.isSkipped),
          };
        });
      }

      // Sum marks from annotations for each question
      newAnnotations.forEach(anno => {
        if (anno.questionId && anno.marks !== undefined) {
          const q = findQuestionById(anno.questionMasterId) || 
                    findQuestionByLabel(anno.questionId) || 
                    findQuestionByNo(anno.questionNo || anno.questionId, anno.part);
          if (q && updated[q.questionId]) {
            const section = sections.find(s => s.id === q.sectionId);
            
            // If question is marked as skipped, set the flag
            if (anno.isSkipped) {
              updated[q.questionId].isSkipped = true;
              updated[q.questionId].marksAwarded = 0;
              updated[q.questionId].isAttempted = false;
            } else {
              // Enforce explicit optional group mutual exclusivity restriction (ignore standalone optional markers)
              const rawGrpCode = q.optionalGroupCode?.trim().toUpperCase();
              const isExplicitGrp = Boolean(rawGrpCode && rawGrpCode !== '__OPTIONAL__' && !rawGrpCode.endsWith('-OPTIONAL'));
              if (anno.marks > 0 && isExplicitGrp) {
                const grp = rawGrpCode;
                const grpQuestions = (section?.questions || []).filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === grp);
                const distinctGrpQuestions = new Set(grpQuestions.map(sq => String(sq.questionNo || '').trim().toUpperCase())).size;
                const maxAllowedInGroup = (section?.maxQuestionsToAttempt > 1 && distinctGrpQuestions >= section.maxQuestionsToAttempt)
                  ? section.maxQuestionsToAttempt
                  : 1;

                const qNo = String(q.questionNo || '').trim().toUpperCase();
                const attemptedInGroup = grpQuestions.filter(sq => {
                  const sqNo = String(sq.questionNo || '').trim().toUpperCase();
                  if (sqNo === qNo) return false;
                  return ((Number(updated[sq.questionId]?.marksAwarded) > 0) || updated[sq.questionId]?.isAttempted) &&
                         !updated[sq.questionId]?.isSkipped;
                });

                const distinctAttemptedInGroup = new Set(attemptedInGroup.map(sq => String(sq.questionNo || '').trim().toUpperCase()));

                if (distinctAttemptedInGroup.size >= maxAllowedInGroup) {
                  const conflicting = attemptedInGroup[0];
                  const qLabel = q.part && q.part !== 'Part' ? `${q.questionNo} (${q.part})` : q.questionNo;
                  const cLabel = conflicting?.part && conflicting?.part !== 'Part' ? `${conflicting.questionNo} (${conflicting.part})` : conflicting?.questionNo;
                  setError(`Cannot award marks to Question ${qLabel}: Maximum attempt limit (${maxAllowedInGroup}) for Group '${grp}' already reached.`);
                  setTimeout(() => setError(''), 4000);
                  return;
                }
              }

              // Enforce maxQuestionsToAttempt restriction (distinct question numbers count as 1 attempt)
              const currentMarks = updated[q.questionId];
              const isCurrentlyAttempted = currentMarks?.isAttempted || currentMarks?.marksAwarded > 0;
              const willAttempt = anno.marks > 0;
              
              if (willAttempt && !isCurrentlyAttempted && section && section.maxQuestionsToAttempt > 0) {
                const attemptedQuestionsSet = new Set();
                section.questions?.forEach(sq => {
                  const m = updated[sq.questionId];
                  if ((m?.isAttempted || m?.marksAwarded > 0) && !m?.isSkipped) {
                    attemptedQuestionsSet.add(String(sq.questionNo));
                  }
                });

                const isQuestionNumberAlreadyAttempted = attemptedQuestionsSet.has(String(q.questionNo));
                if (!isQuestionNumberAlreadyAttempted && attemptedQuestionsSet.size >= section.maxQuestionsToAttempt) {
                  setError(`Cannot attempt more than ${section.maxQuestionsToAttempt} questions in ${section.name}. Capped marks at 0.`);
                  setTimeout(() => setError(''), 4000);
                  return;
                }
              }

              const awardedMark = Number(anno.marks) || 0;
              updated[q.questionId].marksAwarded = awardedMark;
              updated[q.questionId].isAttempted = true;
              updated[q.questionId].isSkipped = false;
              
              // Cap at max marks for this specific question/sub-part when configured (> 0)
              const qMaxMarks = Number(q.marks) || 0;
              if (qMaxMarks > 0 && updated[q.questionId].marksAwarded > qMaxMarks) {
                updated[q.questionId].marksAwarded = qMaxMarks;
              }
            }
          }
        }
      });

      // Ensure section-wise total marks are not exceeded
      sections.forEach(sec => {
        let secSum = 0;
        const secQuestions = sec.questions || [];
        
        // Sum marks awarded for this section
        secQuestions.forEach(q => {
          if (updated[q.questionId]) {
            secSum += updated[q.questionId].marksAwarded || 0;
          }
        });

        if (Number(sec.totalMarks) > 0 && secSum > Number(sec.totalMarks)) {
          let excess = secSum - sec.totalMarks;
          
          // Iterate backwards to reduce the excess from attempted questions
          for (let i = secQuestions.length - 1; i >= 0; i--) {
            const q = secQuestions[i];
            if (updated[q.questionId] && updated[q.questionId].marksAwarded > 0) {
              const currentVal = updated[q.questionId].marksAwarded;
              if (currentVal >= excess) {
                updated[q.questionId].marksAwarded = currentVal - excess;
                excess = 0;
                break;
              } else {
                updated[q.questionId].marksAwarded = 0;
                excess -= currentVal;
              }
            }
          }
          setError(`Marks in ${sec.name} capped to not cross section total of ${sec.totalMarks}.`);
          setTimeout(() => setError(''), 4000);
        }
      });

      calculateTotal(updated);
      return updated;
    });
  };

  const findQuestionByNo = (qNo, part = null) => {
    for (const section of sections) {
      const q = section.questions?.find((q) => {
        if (part !== null && part !== undefined && q.part) {
          return String(q.questionNo) === String(qNo) && q.part.toLowerCase() === String(part).toLowerCase();
        }
        return String(q.questionNo) === String(qNo);
      });
      if (q) return q;
    }
    return null;
  };

  const findQuestionById = (qId) => {
    if (!qId) return null;
    for (const section of sections) {
      const q = section.questions?.find((q) => String(q.questionId) === String(qId));
      if (q) return q;
    }
    return null;
  };

  const findQuestionByLabel = (label) => {
    if (!label) return null;
    const str = String(label).trim().toLowerCase();
    for (const section of sections) {
      for (const q of (section.questions || [])) {
        if (String(q.questionId).toLowerCase() === str) return q;
        const full = q.part ? `${q.questionNo}${q.part}`.toLowerCase() : String(q.questionNo).toLowerCase();
        if (full === str) return q;
      }
    }
    return null;
  };

  const findQuestion = (target) => {
    if (!target) return null;
    if (typeof target === 'object' && target.questionNo !== undefined) return target;
    return findQuestionById(target) || findQuestionByLabel(target) || findQuestionByNo(target);
  };

  const isExplicitGroupCode = (code) => {
    if (!code) return false;
    const norm = String(code).trim().toUpperCase();
    return Boolean(norm && norm !== '__OPTIONAL__' && !norm.endsWith('-OPTIONAL'));
  };

  const getConflictingGroupQuestion = (targetQ, marksState = null) => {
    if (!targetQ || !isExplicitGroupCode(targetQ.optionalGroupCode)) return null;
    const targetGroup = targetQ.optionalGroupCode.trim().toUpperCase();
    
    // Find the section this question belongs to
    const sec = sections.find(s => (s.id !== undefined && targetQ.sectionId !== undefined && String(s.id) === String(targetQ.sectionId)) || s.questions?.some(sq => String(sq.questionId) === String(targetQ.questionId)));
    if (!sec || !sec.questions) return null;

    const grpQuestions = sec.questions.filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === targetGroup);
    const distinctGrpQuestions = new Set(grpQuestions.map(sq => String(sq.questionNo || '').trim().toUpperCase())).size;
    const maxAllowedInGroup = (sec.maxQuestionsToAttempt > 1 && distinctGrpQuestions >= sec.maxQuestionsToAttempt)
      ? sec.maxQuestionsToAttempt
      : 1;

    const currentMarks = marksState || questionMarks;
    const targetQNo = String(targetQ.questionNo || '').trim().toUpperCase();

    const attemptedInGroup = grpQuestions.filter(sq => {
      const sqNo = String(sq.questionNo || '').trim().toUpperCase();
      if (sqNo === targetQNo) return false;
      const sm = currentMarks[sq.questionId];
      return ((Number(sm?.marksAwarded) > 0) || sm?.isAttempted) && !sm?.isSkipped;
    });

    const distinctAttemptedQNos = new Set(attemptedInGroup.map(sq => String(sq.questionNo || '').trim().toUpperCase()));

    if (distinctAttemptedQNos.size >= maxAllowedInGroup) {
      return attemptedInGroup[0];
    }
    return null;
  };

  const getQuestionBlockedReason = (target, marksState = null) => {
    const q = findQuestion(target);
    if (!q) return null;

    const currentMarks = marksState || questionMarks;

    // A question that already has marks or is attempted can always be edited or cleared
    const m = currentMarks[q.questionId];
    const isAlreadyAttempted = ((Number(m?.marksAwarded) > 0) || m?.isAttempted) && !m?.isSkipped;
    if (isAlreadyAttempted) {
      return null;
    }

    // 1. Check optional group mutual exclusivity conflict
    const conflictingQ = getConflictingGroupQuestion(q, currentMarks);
    if (conflictingQ) {
      const groupCode = q.optionalGroupCode.trim().toUpperCase();
      const qLabel = q.part ? `${q.questionNo} (${q.part})` : q.questionNo;
      return `Question ${qLabel} belongs to Optional Group '${groupCode}'. The maximum attempt limit for Group '${groupCode}' has already been reached.`;
    }

    // 2. Check section attempt limit (sub-parts of an already attempted question are NOT blocked)
    const sec = sections.find(s => (s.id !== undefined && q.sectionId !== undefined && String(s.id) === String(q.sectionId)) || s.questions?.some(sq => String(sq.questionId) === String(q.questionId)));
    if (sec && sec.maxQuestionsToAttempt && sec.maxQuestionsToAttempt > 0) {
      const attemptedQuestionsSet = new Set();
      (sec.questions || []).forEach(sq => {
        const sm = currentMarks[sq.questionId];
        const isAtt = (sm?.isAttempted || (Number(sm?.marksAwarded) > 0)) && !sm?.isSkipped;
        if (isAtt) {
          attemptedQuestionsSet.add(String(sq.questionNo));
        }
      });

      const isQuestionNumberAlreadyAttempted = attemptedQuestionsSet.has(String(q.questionNo));
      if (!isQuestionNumberAlreadyAttempted && attemptedQuestionsSet.size >= sec.maxQuestionsToAttempt) {
        return `Section '${sec.name}' maximum attempt limit (${sec.maxQuestionsToAttempt} questions) reached.`;
      }
    }

    return null;
  };

  const canAttemptQuestion = (target, marksState = null) => {
    return !getQuestionBlockedReason(target, marksState);
  };

  const handleConfirmGroupSwitch = (targetQ, conflictingQ, conflictingParts = null) => {
    const sec = sections.find(s => (s.id !== undefined && targetQ.sectionId !== undefined && String(s.id) === String(targetQ.sectionId)) || s.questions?.some(sq => String(sq.questionId) === String(targetQ.questionId)));
    const conflictingQNo = String(conflictingQ.questionNo || '').trim().toUpperCase();
    const partsToClear = conflictingParts || (sec?.questions || []).filter(sq => 
      String(sq.questionNo || '').trim().toUpperCase() === conflictingQNo
    );
    const resolvedParts = partsToClear.length > 0 ? partsToClear : [conflictingQ];

    // 1. Clear marks for all conflicting question parts from questionMarks state
    setQuestionMarks(prev => {
      const updated = { ...prev };
      resolvedParts.forEach(part => {
        if (updated[part.questionId]) {
          updated[part.questionId] = {
            ...updated[part.questionId],
            marksAwarded: 0,
            isAttempted: false,
            isSkipped: false
          };
        }
      });
      calculateTotal(updated);
      return updated;
    });

    // 2. Remove annotations for all conflicting question parts
    resolvedParts.forEach(part => {
      annotatorRef.current?.clearQuestionMarks?.(part);
    });

    // 3. Select target question
    setSelectedQuestion(targetQ.questionId);

    // 4. Open mark allotment modal for target question
    setTimeout(() => {
      annotatorRef.current?.openMarkModalForQuestion?.(targetQ);
    }, 120);

    const cParts = resolvedParts.filter(p => p.part && p.part !== 'Part').map(p => p.part);
    const cLabel = cParts.length > 0 ? `${conflictingQ.questionNo} (${cParts.join(', ')})` : conflictingQ.questionNo;
    const tLabel = targetQ.part && targetQ.part !== 'Part' ? `${targetQ.questionNo} (${targetQ.part})` : targetQ.questionNo;
    message.success(`Cleared marks from Question ${cLabel}. Now evaluating Question ${tLabel}.`);
  };

  const buildConflictItems = (questionsList) => {
    const byQNo = new Map();
    questionsList.forEach(sq => {
      const sm = questionMarks[sq.questionId];
      const isAtt = ((Number(sm?.marksAwarded) > 0) || sm?.isAttempted) && !sm?.isSkipped;
      if (!isAtt) return;
      const key = String(sq.questionNo || '').trim().toUpperCase();
      if (!byQNo.has(key)) {
        byQNo.set(key, { questionNo: sq.questionNo, parts: [] });
      }
      byQNo.get(key).parts.push(sq);
    });
    // Include any sibling parts of awarded questions so clearing removes the whole question cleanly
    const secQs = sections.flatMap(s => s.questions || []);
    byQNo.forEach((entry, key) => {
      const allPartsForQ = secQs.filter(sq =>
        String(sq.questionNo || '').trim().toUpperCase() === key &&
        (entry.parts[0]?.sectionId === undefined || sq.sectionId === entry.parts[0]?.sectionId)
      );
      if (allPartsForQ.length > entry.parts.length) {
        entry.parts = allPartsForQ;
      }
    });
    return Array.from(byQNo.values());
  };

  const openAttemptConflictModal = (targetQ) => {
    if (!targetQ || isEffectiveReadOnly || isFaceDetectionBlocked) return;
    const sec = sections.find(s => (s.id !== undefined && targetQ.sectionId !== undefined && String(s.id) === String(targetQ.sectionId)) || s.questions?.some(sq => String(sq.questionId) === String(targetQ.questionId)));
    if (!sec) return;

    const targetQNo = String(targetQ.questionNo || '').trim().toUpperCase();

    // 1. Check explicit group conflict first
    if (isExplicitGroupCode(targetQ.optionalGroupCode)) {
      const grp = targetQ.optionalGroupCode.trim().toUpperCase();
      const grpQuestions = (sec.questions || []).filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === grp);
      const distinctGrpQCount = new Set(grpQuestions.map(sq => String(sq.questionNo || '').trim().toUpperCase())).size;
      const maxAllowedInGroup = (sec.maxQuestionsToAttempt > 1 && distinctGrpQCount >= sec.maxQuestionsToAttempt)
        ? sec.maxQuestionsToAttempt
        : 1;
      const conflictItems = buildConflictItems(
        grpQuestions.filter(sq => String(sq.questionNo || '').trim().toUpperCase() !== targetQNo)
      );
      if (conflictItems.length >= maxAllowedInGroup) {
        setGroupSwitchModal({
          targetQuestion: targetQ,
          conflictingQuestion: conflictItems[0]?.parts?.[0],
          conflictingParts: conflictItems[0]?.parts,
          conflictItems,
          limitCount: maxAllowedInGroup,
          groupCode: targetQ.optionalGroupCode.trim(),
          sectionName: sec.name,
          isSectionLimit: false
        });
        return;
      }
    }

    // 2. Check section max attempt limit (e.g. 3 out of 5)
    if (sec.maxQuestionsToAttempt && sec.maxQuestionsToAttempt > 0) {
      const conflictItems = buildConflictItems(
        (sec.questions || []).filter(sq => String(sq.questionNo || '').trim().toUpperCase() !== targetQNo)
      );
      if (conflictItems.length >= sec.maxQuestionsToAttempt) {
        setGroupSwitchModal({
          targetQuestion: targetQ,
          conflictingQuestion: conflictItems[0]?.parts?.[0],
          conflictingParts: conflictItems[0]?.parts,
          conflictItems,
          limitCount: sec.maxQuestionsToAttempt,
          sectionName: sec.name,
          isSectionLimit: true
        });
      }
    }
  };

  const handleOpenGroupSwitch = (modalInfo) => {
    if (!modalInfo) return;
    if (modalInfo.isSectionLimit && modalInfo.targetQuestion) {
      openAttemptConflictModal(modalInfo.targetQuestion);
      return;
    }
    const { targetQuestion } = modalInfo;
    if (targetQuestion) {
      openAttemptConflictModal(targetQuestion);
      return;
    }
    setGroupSwitchModal(modalInfo);
  };

  const calculateTotal = (marks) => {
    let total = 0;
    Object.values(marks).forEach((mark) => {
      if (!mark.isSkipped) {
        total += mark.marksAwarded || 0;
      }
    });
    setTotalObtained(total);
  };

  const getSectionMarks = (sectionId) => {
    const section = sections.find((s) => s.id === sectionId);
    if (!section) return 0;

    return section.questions?.reduce((sum, q) => {
      const mark = questionMarks[q.questionId];
      return sum + (mark && !mark.isSkipped ? mark.marksAwarded || 0 : 0);
    }, 0) || 0;
  };

  const toggleSection = (sectionId) => {
    setExpandedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId]
    }));
  };

  const handleMarkChange = (questionId, value) => {
    const question = findQuestionById(questionId);
    if (!question) return;

    let numValue = Math.max(0, Math.min(value, question.marks));
    
    // Find the section this question belongs to
    const section = sections.find(s => s.id === question.sectionId);
    if (!section) return;

    // Calculate current section total excluding this question
    const sectionOtherQuestionsTotal = section.questions?.reduce((sum, q) => {
      if (q.questionId === questionId) return sum;
      const mark = questionMarks[q.questionId];
      return sum + (mark && !mark.isSkipped ? mark.marksAwarded || 0 : 0);
    }, 0) || 0;

    if (sectionOtherQuestionsTotal + numValue > section.totalMarks) {
      numValue = Math.max(0, section.totalMarks - sectionOtherQuestionsTotal);
      setError(`Marks in ${section.name} cannot exceed section total of ${section.totalMarks}. Capped marks at ${numValue}.`);
      setTimeout(() => setError(''), 4000);
    }

    // Check optional group mutual exclusivity (ignore standalone optional markers)
    if (isExplicitGroupCode(question.optionalGroupCode) && numValue > 0) {
      const grp = question.optionalGroupCode.trim().toUpperCase();
      const grpQuestions = (section?.questions || []).filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === grp);
      const distinctGrpQuestions = new Set(grpQuestions.map(sq => String(sq.questionNo || '').trim().toUpperCase())).size;
      const maxAllowedInGroup = (section?.maxQuestionsToAttempt > 1 && distinctGrpQuestions >= section.maxQuestionsToAttempt)
        ? section.maxQuestionsToAttempt
        : 1;

      const qNo = String(question.questionNo || '').trim().toUpperCase();
      const attemptedInGroup = grpQuestions.filter(sq => {
        const sqNo = String(sq.questionNo || '').trim().toUpperCase();
        if (sqNo === qNo) return false;
        return ((Number(questionMarks[sq.questionId]?.marksAwarded) > 0) || questionMarks[sq.questionId]?.isAttempted) &&
               !questionMarks[sq.questionId]?.isSkipped;
      });

      const distinctAttemptedInGroup = new Set(attemptedInGroup.map(sq => String(sq.questionNo || '').trim().toUpperCase()));

      if (distinctAttemptedInGroup.size >= maxAllowedInGroup) {
        const conflicting = attemptedInGroup[0];
        const qLabel = question.part && question.part !== 'Part' ? `${question.questionNo} (${question.part})` : question.questionNo;
        const cLabel = conflicting?.part && conflicting?.part !== 'Part' ? `${conflicting.questionNo} (${conflicting.part})` : conflicting?.questionNo;
        setError(`Cannot award marks to Question ${qLabel}: Maximum attempt limit (${maxAllowedInGroup}) for Group '${grp}' already reached.`);
        setTimeout(() => setError(''), 4000);
        return;
      }
    }

    // Check if marking this question would exceed maxQuestionsToAttempt
    const currentMarks = questionMarks[questionId];
    const isCurrentlyAttempted = currentMarks?.isAttempted || currentMarks?.marksAwarded > 0;
    const isNewAttempt = numValue > 0 && !isCurrentlyAttempted;

    if (isNewAttempt && section.maxQuestionsToAttempt > 0) {
      // Count distinct question numbers already attempted
      const attemptedQuestionsSet = new Set();
      section.questions?.forEach(q => {
        const marks = questionMarks[q.questionId];
        if ((marks?.isAttempted || marks?.marksAwarded > 0) && !marks?.isSkipped) {
          attemptedQuestionsSet.add(String(q.questionNo));
        }
      });

      const isQuestionNumberAlreadyAttempted = attemptedQuestionsSet.has(String(question.questionNo));
      if (!isQuestionNumberAlreadyAttempted && attemptedQuestionsSet.size >= section.maxQuestionsToAttempt) {
        setError(`Cannot mark more than ${section.maxQuestionsToAttempt} questions in ${section.name}. Capped marks at 0.`);
        setTimeout(() => setError(''), 3000);
        numValue = 0;
      }
    }

    setQuestionMarks((prev) => {
      const updated = {
        ...prev,
        [questionId]: {
          ...prev[questionId],
          marksAwarded: numValue,
          isAttempted: value !== "" && !isNaN(value),
        },
      };
      calculateTotal(updated);
      
      // Sync marks from right panel directly back into the annotations
      if (scriptId) {
        const saved = sessionStorage.getItem(`annotations_${scriptId}`);
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            const qLabel = question.part ? `${question.questionNo}${question.part}` : String(question.questionNo);
            const updatedAnnos = parsed.map(anno => {
              const isMatch = (
                (question.questionId && anno.questionMasterId === question.questionId) ||
                String(anno.questionId || '').toLowerCase() === qLabel.toLowerCase() ||
                (!question.part && String(anno.questionId || '') === String(question.questionNo))
              );
              if (isMatch && (anno.marks !== undefined || anno.isSkipped)) {
                return {
                  ...anno,
                  marks: numValue,
                  isSkipped: false,
                  type: numValue > 0 ? 'tick' : 'cross',
                  color: numValue > 0 ? '#00AA00' : '#FF0000'
                };
              }
              return anno;
            });
            sessionStorage.setItem(`annotations_${scriptId}`, JSON.stringify(updatedAnnos));
            setAnnotations(updatedAnnos);
            
            // Trigger instant sync to redraw the canvas
            annotatorRef.current?.syncAnnotations(updatedAnnos);
          } catch (e) {
            console.error("Error syncing right panel change with annotations:", e);
          }
        }
      }

      return updated;
    });
  };

  const handleSkipQuestion = (questionId) => {
    setQuestionMarks((prev) => {
      const updated = {
        ...prev,
        [questionId]: {
          ...prev[questionId],
          isSkipped: !prev[questionId]?.isSkipped,
          marksAwarded: !prev[questionId]?.isSkipped ? 0 : prev[questionId]?.marksAwarded,
        },
      };
      calculateTotal(updated);
      return updated;
    });
  };

  const handleSetQuestionSkipped = (target, skipped) => {
    const q = findQuestion(target);
    if (!q) return;
    setQuestionMarks((prev) => {
      const current = prev[q.questionId] || {};
      const updated = {
        ...prev,
        [q.questionId]: {
          ...current,
          marksAwarded: skipped ? 0 : (current.marksAwarded || 0),
          isAttempted: skipped ? false : Boolean(current.isAttempted),
          isSkipped: Boolean(skipped),
        },
      };
      calculateTotal(updated);
      return updated;
    });
  };

  const handleSkipAllRemaining = () => {
    if (isEffectiveReadOnly) return;

    const remainingCount = sections
      .flatMap((sec) => sec.questions || [])
      .filter((q) => {
        const cur = questionMarks[q.questionId];
        return !cur || (!cur.isAttempted && !(Number(cur.marksAwarded) > 0) && !cur.isSkipped);
      }).length;

    if (remainingCount === 0) {
      message.info("All questions are already attempted or skipped.");
      return;
    }

    setQuestionMarks((prev) => {
      const updated = { ...prev };
      sections.forEach((sec) => {
        (sec.questions || []).forEach((q) => {
          const cur = updated[q.questionId];
          const isAlreadyHandled =
            cur && (cur.isAttempted || Number(cur.marksAwarded) > 0 || cur.isSkipped);
          if (!isAlreadyHandled) {
            updated[q.questionId] = {
              ...(cur || { questionId: q.questionId, maxMarks: q.marks }),
              marksAwarded: 0,
              isAttempted: false,
              isSkipped: true,
              remarks: cur?.remarks || "",
            };
          }
        });
      });
      calculateTotal(updated);
      return updated;
    });

    message.success(`Marked ${remainingCount} remaining question${remainingCount === 1 ? '' : 's'} as skipped.`);
  };

  const handleClearAllSkipped = () => {
    if (isEffectiveReadOnly) return;

    const skippedCount = sections
      .flatMap((sec) => sec.questions || [])
      .filter((q) => questionMarks[q.questionId]?.isSkipped).length;

    if (skippedCount === 0) {
      message.info("No skipped questions to clear.");
      return;
    }

    setQuestionMarks((prev) => {
      const updated = { ...prev };
      sections.forEach((sec) => {
        (sec.questions || []).forEach((q) => {
          const cur = updated[q.questionId];
          if (cur?.isSkipped) {
            updated[q.questionId] = {
              ...cur,
              marksAwarded: 0,
              isAttempted: false,
              isSkipped: false,
            };
          }
        });
      });
      calculateTotal(updated);
      return updated;
    });

    message.success(`Removed ${skippedCount} question${skippedCount === 1 ? '' : 's'} from skipped.`);
  };

  const handleNextQuestion = (justMarkedAnno = null) => {
    // Determine the question that was just marked or currently selected
    const resolvedJustMarkedQ = justMarkedAnno 
      ? (findQuestion(justMarkedAnno.questionMasterId) || findQuestion(justMarkedAnno.questionId) || findQuestion(selectedQuestion))
      : findQuestion(selectedQuestion);
    const currentQId = resolvedJustMarkedQ?.questionId || selectedQuestion;
    if (!currentQId) return;

    // Find flat list of all questions to find the next one
    const allQuestions = sections.flatMap(s => s.questions || []);
    const currentIndex = allQuestions.findIndex(q => q.questionId === currentQId);
    if (currentIndex === -1) return;

    // Build latest projected marks map so conflict checks see the just-awarded mark immediately
    const effectiveMarks = { ...questionMarks };
    if (resolvedJustMarkedQ && justMarkedAnno) {
      effectiveMarks[resolvedJustMarkedQ.questionId] = {
        ...(effectiveMarks[resolvedJustMarkedQ.questionId] || {}),
        marksAwarded: justMarkedAnno.marks,
        isAttempted: !justMarkedAnno.isSkipped && justMarkedAnno.marks !== undefined && justMarkedAnno.marks !== null,
        isSkipped: Boolean(justMarkedAnno.isSkipped)
      };
    } else {
      effectiveMarks[currentQId] = {
        ...(effectiveMarks[currentQId] || {}),
        isAttempted: true
      };
    }

    // 1. Search forward from currentIndex + 1 for the next unattempted, unblocked question
    for (let i = currentIndex + 1; i < allQuestions.length; i++) {
      const candidateQ = allQuestions[i];
      const m = effectiveMarks[candidateQ.questionId];
      const isAlreadyAttempted = (m?.isAttempted || Number(m?.marksAwarded) > 0 || m?.isSkipped);
      if (isAlreadyAttempted) continue;

      if (canAttemptQuestion(candidateQ, effectiveMarks)) {
        setSelectedQuestion(candidateQ.questionId);
        return;
      }
    }

    // 2. Wrap around from start up to currentIndex - 1
    for (let i = 0; i < currentIndex; i++) {
      const candidateQ = allQuestions[i];
      const m = effectiveMarks[candidateQ.questionId];
      const isAlreadyAttempted = (m?.isAttempted || Number(m?.marksAwarded) > 0 || m?.isSkipped);
      if (isAlreadyAttempted) continue;

      if (canAttemptQuestion(candidateQ, effectiveMarks)) {
        setSelectedQuestion(candidateQ.questionId);
        return;
      }
    }
  };

  const getPendingSectionRequirements = (sectionsList, marksMap) => {
    const requirements = [];

    (sectionsList || []).forEach(sec => {
      const secQuestions = sec.questions || [];
      const attemptedQuestionsSet = new Set();
      secQuestions.forEach(q => {
        const m = marksMap[q.questionId];
        if (m && (m.isAttempted || Number(m.marksAwarded) > 0) && !m.isSkipped) {
          attemptedQuestionsSet.add(String(q.questionNo || '').trim().toUpperCase());
        }
      });
      const attemptedCount = attemptedQuestionsSet.size;
      const isUnreviewed = (q) => {
        const m = marksMap[q.questionId];
        if (!m) return true;
        return !m.isAttempted && !(Number(m.marksAwarded) > 0) && !m.isSkipped;
      };
      const formatQLabel = (q) => `Q${q.questionNo}${q.part ? ` (${q.part})` : ''}`;

      if (sec.maxQuestionsToAttempt > 0) {
        if (attemptedCount >= sec.maxQuestionsToAttempt) {
          // Even when distinct question attempts meet MaxQuestionsToAttempt,
          // ensure all sibling parts of any already-attempted question are reviewed (graded or skipped).
          const unreviewedStartedParts = secQuestions.filter(q => {
            const normNo = String(q.questionNo || '').trim().toUpperCase();
            return attemptedQuestionsSet.has(normNo) && isUnreviewed(q);
          });
          if (unreviewedStartedParts.length > 0) {
            requirements.push(
              `${sec.name}: ungraded part(s) remaining (${unreviewedStartedParts.map(formatQLabel).join(', ')})`
            );
          }
          return;
        }

        const unreviewedQuestions = secQuestions.filter(isUnreviewed);
        if (unreviewedQuestions.length > 0) {
          requirements.push(
            `${sec.name}: ${attemptedCount}/${sec.maxQuestionsToAttempt} attempted (${unreviewedQuestions.map(formatQLabel).join(', ')} pending)`
          );
        }
      } else {
        const unreviewedQuestions = secQuestions
          .filter(q => {
            const normNo = String(q.questionNo || '').trim().toUpperCase();
            return !q.isOptional || attemptedQuestionsSet.has(normNo);
          })
          .filter(isUnreviewed);

        if (unreviewedQuestions.length > 0) {
          requirements.push(
            `${sec.name} pending: ${unreviewedQuestions.map(formatQLabel).join(', ')}`
          );
        }
      }
    });

    return requirements;
  };

  const buildQuestionMarksPayload = () => {
    const sectionAttemptedMap = new Map();
    sections.forEach(sec => {
      const attemptedNos = new Set();
      if (sec.maxQuestionsToAttempt > 0) {
        (sec.questions || []).forEach(q => {
          const m = questionMarks[q.questionId];
          if (m && (m.isAttempted || Number(m.marksAwarded) > 0) && !m.isSkipped) {
            attemptedNos.add(String(q.questionNo || '').trim().toUpperCase());
          }
        });
      }
      sectionAttemptedMap.set(sec.id, {
        limitReached: sec.maxQuestionsToAttempt > 0 && attemptedNos.size >= sec.maxQuestionsToAttempt,
        attemptedNos
      });
    });

    return Object.entries(questionMarks).map(([qId, mark]) => {
      const questionId = parseInt(qId);
      const question = findQuestionById(questionId);
      const sectionLimit = question ? sectionAttemptedMap.get(question.sectionId) : null;
      const limitReached = Boolean(sectionLimit?.limitReached);
      const normQNo = question?.questionNo !== undefined
        ? String(question.questionNo).trim().toUpperCase()
        : '';
      const isPartOfAttemptedQuestion = Boolean(normQNo && sectionLimit?.attemptedNos?.has(normQNo));

      const isAttempted = Boolean(mark.isAttempted || Number(mark.marksAwarded) > 0);
      // Auto-skip untouched distinct question numbers once the section attempt limit is reached,
      // but never silently mark ungraded sub-parts of an already-attempted question as skipped.
      const isSkipped = Boolean(mark.isSkipped) || (!isAttempted && limitReached && !isPartOfAttemptedQuestion);

      return {
        questionMasterId: questionId,
        questionId: questionId,
        scriptId: scriptId ? parseInt(scriptId) : null,
        questionNo: question?.questionNo || mark.questionNo,
        part: question?.part || null,
        marksAwarded: mark.marksAwarded || 0,
        isSkipped: isSkipped,
        isAttempted: isAttempted,
        remarks: mark.remarks || "",
      };
    });
  };

  const showStatus = (type, msg) => {
    setSaveStatus({ type, msg });
    setTimeout(() => setSaveStatus(null), 3500);
  };

  // Auto-save draft marks and PDF annotations when changed from last persisted state
  useEffect(() => {
    const hasAnyAction =
      Object.values(questionMarks).some(
        (m) => m && (m.isAttempted || Number(m.marksAwarded) > 0 || m.isSkipped || (m.remarks && m.remarks.trim() !== ''))
      ) ||
      annotations.length > 0 ||
      (remarks && remarks.trim() !== '');

    const currentSig = JSON.stringify({ questionMarks, annotations });
    const hasChangesSinceLoad =
      lastSavedDraftSigRef.current === null
        ? hasAnyAction
        : currentSig !== lastSavedDraftSigRef.current;

    const canAutoSave =
      !loading &&
      !isEffectiveReadOnly &&
      !isFaceDetectionBlocked &&
      !isAdmin &&
      !isCoordinator &&
      (hasAnyAction || hasChangesSinceLoad) &&
      hasChangesSinceLoad &&
      Object.keys(questionMarks).length > 0;

    latestDraftStateRef.current = {
      questionMarks,
      annotations,
      scriptId,
      examinerId,
      canSave: canAutoSave,
      dirty: canAutoSave,
      sig: currentSig,
    };

    if (canAutoSave) {
      const timer = setTimeout(async () => {
        try {
          const res = await markingService.saveDraftMarks(scriptId, examinerId, questionMarks, annotations);
          lastSavedDraftSigRef.current = currentSig;
          latestDraftStateRef.current.dirty = false;
          if (res?.markingId && !markingIdRef.current) {
            markingIdRef.current = res.markingId;
            setMarkingId(res.markingId);
          }
        } catch (err) {
          console.warn("Failed to auto-save draft marks:", err);
        }
      }, 1500); // 1.5 second debounce

      return () => clearTimeout(timer);
    }
  }, [questionMarks, annotations, remarks, loading, submitted, scriptId, examinerId, isEffectiveReadOnly, isFaceDetectionBlocked, isAdmin, isCoordinator]);

  // Flush pending draft marks & annotations if user closes or hides tab before debounce completes
  useEffect(() => {
    const flushPendingDraft = () => {
      const draftState = latestDraftStateRef.current;
      if (!draftState?.dirty || !draftState?.canSave || !draftState?.scriptId || !draftState?.examinerId) {
        return;
      }
      draftState.dirty = false;
      lastSavedDraftSigRef.current = draftState.sig;
      markingService
        .saveDraftMarks(
          draftState.scriptId,
          draftState.examinerId,
          draftState.questionMarks,
          draftState.annotations,
          true
        )
        .catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        flushPendingDraft();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', flushPendingDraft);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushPendingDraft);
    };
  }, []);

  const handleSaveMarks = async () => {
    if (isEffectiveReadOnly || isAdmin || isCoordinator) {
      showStatus("warning", "You are in read-only mode and cannot save marks.");
      return;
    }
    if (isFaceDetectionBlocked) {
      showStatus("warning", "Camera and face verification must be active to save draft marks.");
      return;
    }
    try {
      setSaving(true);

      const activeMarkingId = markingIdRef.current || markingId || (await ensureMarkingSession());
      if (!activeMarkingId) {
        showStatus("error", "No active marking session. Cannot persist marks.");
        return;
      }

      // Sync active evaluation seconds before saving draft
      await flushActiveMarkingTime();

      const latestAnnotations = annotatorRef.current?.getAnnotations
        ? annotatorRef.current.getAnnotations()
        : annotations;

      // Persist both draft marks and canvas annotations cleanly to Redis/disk cache
      await markingService.saveDraftMarks(scriptId, examinerId, questionMarks, latestAnnotations);
      lastSavedDraftSigRef.current = JSON.stringify({ questionMarks, annotations: latestAnnotations });
      latestDraftStateRef.current.dirty = false;

      // Compile evaluated PDF copy with annotations intact and upload
      let evaluatedUrl = "";
      if (annotatorRef.current?.generateEvaluatedPdf) {
        evaluatedUrl = await annotatorRef.current.generateEvaluatedPdf(activeMarkingId);
      }

      // Persist draft total, remarks and evaluated copy path
      await markingService.updateMarking(activeMarkingId, totalObtained, remarks, evaluatedUrl);
      
      const payload = buildQuestionMarksPayload();
      await markingService.saveQuestionMarks(activeMarkingId, payload);
      showStatus("success", "Draft saved — marks, annotations & evaluated PDF stored with draft status.");
    } catch (err) {
      showStatus("error", "Error saving marks: " + (err?.message || err));
    } finally {
      setSaving(false);
    }
  };
 
  const handleSubmitMarking = async () => {
    if (isEffectiveReadOnly || isAdmin || isCoordinator) {
      showStatus("warning", "You are in read-only mode and cannot submit marks.");
      return;
    }
    if (isFaceDetectionBlocked) {
      showStatus("warning", "Camera and face verification must be active to submit marks.");
      return;
    }
    if (remainingSeconds > 0) {
      showStatus("warning", "Submission is locked until the minimum evaluation time completes. You can save your progress as a draft in the meantime.");
      return;
    }
    const totalPages = annotatorRef.current?.getTotalPages ? annotatorRef.current.getTotalPages() : 0;

    // Page coverage check: skip page 1 (index 0), all other pages must have at least one annotation
    if (totalPages > 1) {
      const unmarkedPages = [];
      for (let p = 1; p < totalPages; p++) { // start from index 1 = Page 2
        const hasPageMarking = annotations.some(anno => (anno.page === undefined ? 0 : anno.page) === p);
        if (!hasPageMarking) {
          unmarkedPages.push(p + 1); // display as 1-indexed page number
        }
      }
      if (unmarkedPages.length > 0) {
        showStatus(
          'error',
          `All pages (except Page 1) must have a marking before submitting! Unannotated page(s): ${unmarkedPages.map(n => `Page ${n}`).join(', ')}`
        );
        return;
      }
    }

    // Section-wise question attempt & sub-part completeness check
    const pendingSectionRequirements = getPendingSectionRequirements(sections, questionMarks);

    if (pendingSectionRequirements.length > 0) {
      showStatus(
        'error',
        `All section requirements must be completed before submitting: ${pendingSectionRequirements.join('; ')}`
      );
      return;
    }

    try {
      setSaving(true);

      const activeMarkingId = markingIdRef.current || markingId || (await ensureMarkingSession());
      if (!activeMarkingId) {
        showStatus('error', 'No active marking session. Cannot submit.');
        return;
      }

      // Flush final active evaluation seconds before submission check
      await flushActiveMarkingTime();

      const latestAnnotations = annotatorRef.current?.getAnnotations
        ? annotatorRef.current.getAnnotations()
        : annotations;
      await markingService.saveDraftMarks(scriptId, examinerId, questionMarks, latestAnnotations).catch(() => {});
      lastSavedDraftSigRef.current = JSON.stringify({ questionMarks, annotations: latestAnnotations });
      latestDraftStateRef.current.dirty = false;

      // Compile evaluated PDF copy with annotations intact and upload
      let evaluatedUrl = '';
      if (annotatorRef.current?.generateEvaluatedPdf) {
        evaluatedUrl = await annotatorRef.current.generateEvaluatedPdf(activeMarkingId);
      }

      // Persist final marks, remarks, and evaluated copy path
      await markingService.updateMarking(activeMarkingId, totalObtained, remarks, evaluatedUrl);

      // Save question marks
      const payload = buildQuestionMarksPayload();
      await markingService.saveQuestionMarks(activeMarkingId, payload);
      
      // Submit the marking
      await markingService.submitMarking(activeMarkingId);
      setSubmitted(true);
      setMarkingStatus(MarkingStatus.SUBMITTED);
      
      // Refresh updated marking status from markings table
      try {
        const updatedMarking = await markingService.getMarking(activeMarkingId);
        if (updatedMarking?.status) {
          const status = updatedMarking.status?.toLowerCase();
          setMarkingStatus(status);
        }
      } catch (err) {
        console.error('Failed to refresh marking status after submit:', err);
      }
      
      showStatus('success', `Submitted! Total: ${totalObtained} / ${paperInfo?.maxMarks || 100}`);
    } catch (err) {
      showStatus('error', 'Submission failed: ' + (err?.message || err));
    } finally {
      setSaving(false);
    }
  };


  const totalQuestionsCount = Object.keys(questionMarks).length;
  const allQuestionsDefined = totalQuestionsCount > 0;

  // Calculate total pages from annotatorRef (safe fallback: if no PDF loaded, treat as 0 pages)
  const totalAnnotatorPages = annotatorRef.current?.getTotalPages ? annotatorRef.current.getTotalPages() : 0;

  // Check pages from index 1 onwards (skip page 1 = index 0) for annotation coverage
  const unmarkedPageNumbers = totalAnnotatorPages > 1
    ? Array.from({ length: totalAnnotatorPages - 1 }, (_, i) => i + 1) // indices 1, 2, 3...
        .filter(p => !annotations.some(anno => (anno.page === undefined ? 0 : anno.page) === p))
        .map(p => p + 1) // convert to 1-indexed for display (index 1 → "Page 2", etc.)
    : [];

  // All pages (except page 1) must have at least one annotation
  const allPagesAnnotated = totalAnnotatorPages <= 1 || unmarkedPageNumbers.length === 0;

  // Section-wise attempt & sub-part completeness validation
  const pendingSectionRequirements = getPendingSectionRequirements(sections, questionMarks);

  const allSectionsSatisfied = pendingSectionRequirements.length === 0;

  // Build tooltip reason — show the most blocking reason first
  const submitDisabledReason = isMarkingSubmitted
    ? 'This script has been submitted and is locked'
    : isFaceDetectionBlocked
    ? (cameraStatus === 'error' || proctorWarning === 'No Camera'
        ? 'No camera detected. Connect or enable camera to view, annotate, save, or submit.'
        : 'No face detected. Ensure your face is clearly visible to the camera.')
    : remainingSeconds > 0
    ? 'Minimum evaluation time has not completed yet. You can save as draft in the meantime.'
    : !allSectionsSatisfied
    ? `Section requirements pending before submitting: ${pendingSectionRequirements.join('; ')}`
    : !allPagesAnnotated
    ? `All pages (except Page 1) must have at least one annotation before submitting. Unannotated page(s): ${unmarkedPageNumbers.map(n => `Page ${n}`).join(', ')}`
    : saving
    ? 'Saving in progress...'
    : isEffectiveReadOnly
    ? 'This submission is read-only'
    : '';

  const isSubmitDisabled = isMarkingSubmitted || isEffectiveReadOnly || isFaceDetectionBlocked || saving || !allPagesAnnotated || !allSectionsSatisfied || remainingSeconds > 0;


  if (loading) {
    return <MarkingLoadingView />;
  }

  if (error) {
    return <MarkingErrorView error={error} onBack={() => navigate(-1)} />;
  }

  return (
    <div className="bg-gray-50 h-[100dvh] flex flex-col overflow-hidden secure-marking-container relative">
      <SecurityOverlays isBlurred={isBlurred} />

      <MarkingHeader
        paperInfo={paperInfo}
        isMarkingSubmitted={isMarkingSubmitted}
        timePerCopyMinutes={timePerCopyMinutes}
        remainingSeconds={remainingSeconds}
        totalObtained={totalObtained}
        saving={saving}
        isSubmitDisabled={isSubmitDisabled}
        submitDisabledReason={submitDisabledReason}
        onSubmitMarking={handleSubmitMarking}
        onNavigateBack={() => navigate('/scripts')}
      />

      {/* Read-Only Status Banners */}
      {isAdmin && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-between text-amber-900 text-xs font-semibold z-10 shadow-sm">
          <div className="flex items-center gap-2">
            <Shield size={15} className="text-amber-700 shrink-0" />
            <span><strong>Admin Inspection View:</strong> You have read-only access to view this script and evaluation marks. Marking updates and modifications are restricted.</span>
          </div>
          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-amber-200 text-amber-900 border border-amber-300">Read-Only</span>
        </div>
      )}
      {isCoordinator && (
        <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 flex items-center justify-between text-blue-900 text-xs font-semibold z-10 shadow-sm">
          <div className="flex items-center gap-2">
            <ClipboardList size={15} className="text-blue-700 shrink-0" />
            <span><strong>Coordinator View:</strong> You have read-only access to inspect this script. Only the allocated examiner may allot or update marks.</span>
          </div>
          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-blue-200 text-blue-900 border border-blue-300">Read-Only</span>
        </div>
      )}
      {!isAdmin && !isCoordinator && isMarkingSubmitted && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 flex items-center justify-between text-emerald-900 text-xs font-semibold z-10 shadow-sm">
          <div className="flex items-center gap-2">
            <Lock size={15} className="text-emerald-700 shrink-0" />
            <span><strong>Submitted Evaluation:</strong> This script marking has been submitted and locked.</span>
          </div>
          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-emerald-200 text-emerald-900 border border-emerald-300">Submitted</span>
        </div>
      )}

      <ProctorWarningBanner proctorWarning={requiresFaceDetection ? proctorWarning : ""} />

      <main className="flex-1 p-3 flex flex-row gap-3 overflow-hidden relative">
        {isFaceDetectionBlocked && (
          <div className="absolute inset-0 z-30 bg-gray-900/95 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center select-none">
            <div className="w-16 h-16 rounded-2xl bg-red-500/15 border border-red-500/40 flex items-center justify-center text-red-400 mb-4 shadow-lg">
              <AlertCircle size={34} />
            </div>
            <h2 className="text-xl font-black text-white uppercase tracking-wider mb-2">
              {cameraStatus === 'error' || proctorWarning === 'No Camera'
                ? 'Camera Not Detected'
                : proctorWarning === 'Multiple Faces'
                ? 'Multiple Faces Detected'
                : proctorWarning === 'Mismatch'
                ? 'Identity Verification Failed'
                : 'Face Verification Required'}
            </h2>
            <p className="text-sm text-gray-300 max-w-md font-medium leading-relaxed">
              {cameraStatus === 'error' || proctorWarning === 'No Camera'
                ? 'Face detection is enabled for this university. No camera was detected or permission was denied. Connect and enable your camera to view scripts, annotate, save, or submit.'
                : proctorWarning === 'Multiple Faces'
                ? 'Only the assigned examiner may appear in the camera frame while viewing or evaluating scripts.'
                : proctorWarning === 'Mismatch'
                ? 'The face detected on the camera does not match the registered examiner profile.'
                : 'Face detection is enabled for this university. Please ensure your face is clearly visible to the camera to view scripts, annotate, save, or submit.'}
            </p>
          </div>
        )}

        <div className={`flex-1 flex flex-row gap-3 overflow-hidden min-w-0 ${isFaceDetectionBlocked ? 'invisible pointer-events-none select-none' : ''}`}>
          <QuestionPaperViewer
            effectiveQpPdfUrl={effectiveQpPdfUrl}
            isQpCollapsed={isQpCollapsed}
            qpWidth={qpWidth}
            qpDragRef={qpDragRef}
            onCollapse={() => setIsQpCollapsed(true)}
            onDragStart={handleQpDragStart}
          />

          <section className="flex-1 relative bg-white rounded-lg shadow-md border border-gray-200 overflow-hidden flex flex-col min-w-0 transition-all">
            <PDFAnnotator 
              ref={annotatorRef}
              examinerId={examinerId}
              onAnnotationsChange={handleAnnotationsChange}
              currentQuestion={selectedQuestion ? findQuestionById(selectedQuestion) : null}
              currentQuestionId={selectedQuestion ? (() => {
                const q = findQuestionById(selectedQuestion);
                return q?.part ? `${q.questionNo}${q.part}` : q?.questionNo;
              })() : null}
              maxMarks={selectedQuestion ? findQuestionById(selectedQuestion)?.marks : 0}
              onNextQuestion={handleNextQuestion}
              onSelectQuestion={(q) => setSelectedQuestion(q?.questionId)}
              sections={sections}
              pdfUrl={pdfUrl}
              scriptId={scriptId}
              readOnly={isEffectiveReadOnly || isFaceDetectionBlocked}
              showAnnotationTools={!isMarkingSubmitted && !isFaceDetectionBlocked}
              canAttemptQuestion={canAttemptQuestion}
              getQuestionBlockedReason={getQuestionBlockedReason}
              onAttemptConflict={openAttemptConflictModal}
              questionMarks={questionMarks}
              onSetQuestionSkipped={handleSetQuestionSkipped}
              onToggleQp={() => {
                if (!effectiveQpPdfUrl) {
                  message.info("Question paper PDF is not available for this paper.");
                  return;
                }
                setIsQpCollapsed(!isQpCollapsed);
              }}
              isQpOpen={!isQpCollapsed && !!effectiveQpPdfUrl}
            />
          </section>
        </div>

        <aside className="w-56 shrink-0 flex flex-col gap-2.5 max-h-full self-start overflow-hidden">
          <MarkingActions
            isMarkingSubmitted={isMarkingSubmitted}
            isEffectiveReadOnly={isEffectiveReadOnly}
            isFaceDetectionBlocked={isFaceDetectionBlocked}
            saving={saving}
            onSaveMarks={handleSaveMarks}
          />

          <QuestionPalette
            sections={sections}
            expandedSections={expandedSections}
            questionMarks={questionMarks}
            selectedQuestion={selectedQuestion}
            isEffectiveReadOnly={isEffectiveReadOnly || isFaceDetectionBlocked}
            getSectionMarks={getSectionMarks}
            getConflictingGroupQuestion={getConflictingGroupQuestion}
            onToggleSection={toggleSection}
            onSelectQuestion={(q) => {
              if (isFaceDetectionBlocked) return;
              setSelectedQuestion(q.questionId);
              if (isEffectiveReadOnly) {
                annotatorRef.current?.navigateToQuestionPage?.(q);
              } else {
                annotatorRef.current?.openMarkModalForQuestion?.(q);
              }
            }}
            onGroupSwitch={handleOpenGroupSwitch}
            onSkipAllRemaining={handleSkipAllRemaining}
            onClearAllSkipped={handleClearAllSkipped}
          />

          <RemarksSection
            remarks={remarks}
            isReadOnly={isEffectiveReadOnly || isFaceDetectionBlocked}
            onOpenRemarksModal={() => {
              if (isFaceDetectionBlocked) return;
              if (isEffectiveReadOnly && !remarks?.trim()) return;
              setShowRemarksModal(true);
            }}
          />
        </aside>
      </main>

      <RemarksModal
        isOpen={showRemarksModal}
        remarks={remarks}
        readOnly={isEffectiveReadOnly || isFaceDetectionBlocked}
        onClose={() => setShowRemarksModal(false)}
        onSave={async (newRemarks) => {
          if (isEffectiveReadOnly || isFaceDetectionBlocked) return;
          setRemarks(newRemarks);
          if (newRemarks && newRemarks.trim() !== '') {
            const existingId = markingIdRef.current || markingId;
            if (!existingId) {
              await ensureMarkingSession(null, newRemarks);
            } else {
              try {
                await markingService.updateMarking(existingId, totalObtained, newRemarks, '');
              } catch (e) {
                console.warn('Failed to persist remarks draft:', e);
              }
            }
          }
        }}
      />

      {saveStatus && (
        <div className={`fixed bottom-6 right-6 px-6 py-2.5 rounded-lg shadow-lg font-semibold flex items-center gap-3 animate-in slide-in-from-bottom duration-300 ${
          saveStatus.type === "success"
            ? "bg-green-600 text-white"
            : "bg-red-600 text-white"
        }`}>
          {saveStatus.type === "success" ? <CheckCircle size={20} /> : <AlertCircle size={20} />}
          <p>{saveStatus.msg}</p>
        </div>
      )}

      {error && (
        <div className="fixed bottom-6 right-6 bg-red-600 text-white py-2.5 rounded-lg shadow-lg font-semibold flex items-center gap-3 animate-in slide-in-from-bottom duration-300 md:px-6 px-4">
          <AlertCircle size={20} />
          <p>{error}</p>
        </div>
      )}

      {requiresFaceDetection && (
        <LiveCameraPip videoRef={videoRef} proctorWarning={proctorWarning} />
      )}

      <GroupSwitchModal
        modalData={groupSwitchModal}
        questionMarks={questionMarks}
        onConfirmSwitch={handleConfirmGroupSwitch}
        onClose={() => setGroupSwitchModal(null)}
      />
    </div>
  );
};

export default ExaminerMarking;

