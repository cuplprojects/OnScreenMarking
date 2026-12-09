import { useState, useEffect, useRef } from "react";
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
  const rawScriptId = routeScriptId || location.state?.scriptId || queryParams.get('scriptId');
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

  // TimePerCopy timer state
  const [timePerCopyMinutes, setTimePerCopyMinutes] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [markingStartedAt, setMarkingStartedAt] = useState(null);

  // TimePerCopy countdown timer effect
  useEffect(() => {
    if (!timePerCopyMinutes || timePerCopyMinutes <= 0 || isMarkingSubmitted || !scriptId) {
      setRemainingSeconds(0);
      return;
    }

    const storageKey = `marking_timer_start_${scriptId}`;
    let startTimeEpoch = sessionStorage.getItem(storageKey);
    if (!startTimeEpoch) {
      if (markingStartedAt) {
        startTimeEpoch = new Date(markingStartedAt).getTime().toString();
      } else {
        startTimeEpoch = Date.now().toString();
      }
      sessionStorage.setItem(storageKey, startTimeEpoch);
    }

    const computeRemaining = () => {
      const startMs = parseInt(sessionStorage.getItem(storageKey) || startTimeEpoch, 10);
      const elapsedSec = Math.floor((Date.now() - startMs) / 1000);
      const requiredTotalSec = timePerCopyMinutes * 60;
      const left = Math.max(0, requiredTotalSec - elapsedSec);
      setRemainingSeconds(left);
      return left;
    };

    computeRemaining();
    const interval = setInterval(() => {
      const left = computeRemaining();
      if (left <= 0) {
        clearInterval(interval);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [timePerCopyMinutes, isMarkingSubmitted, scriptId, markingStartedAt]);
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

  const loadExistingQuestionMarks = async (mId, defaultMarks) => {
    try {
      let marksToLoad = null;
      
      // 1. Try to fetch draft marks from Redis
      try {
        const draftRes = await markingService.getDraftMarks(scriptId, examinerId);
        if (draftRes && draftRes.draftData) {
          marksToLoad = draftRes.draftData;
        }
      } catch (e) {
        console.warn("Failed to load draft marks from Redis:", e);
      }

      // 2. If no draft, fetch saved marks from DB
      if (!marksToLoad) {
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

      // 3. Apply the loaded marks
      if (marksToLoad) {
        // Ensure default structure is maintained in case draft is partial
        const updated = { ...defaultMarks };
        Object.keys(marksToLoad).forEach(qId => {
          const matchKey = Object.keys(updated).find(k => String(k) === String(qId)) || qId;
          if (updated[matchKey]) {
             updated[matchKey] = { ...updated[matchKey], ...marksToLoad[qId] };
          }
        });
        setQuestionMarks(updated);
        calculateTotal(updated);
      }
    } catch (err) {
      console.error("Failed to load existing question marks:", err);
    }
  };

  const createMarkingSession = async () => {
    try {
      // 1. For Admin, Coordinator, or Read-Only mode: retrieve existing marking without creating new draft session
      if (isAdmin || isCoordinator || isEffectiveReadOnly) {
        if (scriptId) {
          try {
            const existingMarking = await markingService.getMarkingByScript(scriptId);
            if (existingMarking?.id) {
              setMarkingId(existingMarking.id);
              if (existingMarking.remarks) setRemarks(existingMarking.remarks);
              if (existingMarking.timePerCopyMinutes) setTimePerCopyMinutes(existingMarking.timePerCopyMinutes);
              if (existingMarking.startedAt) setMarkingStartedAt(existingMarking.startedAt);
              const mStatus = existingMarking.status?.toLowerCase();
              if (mStatus) {
                setMarkingStatus(mStatus);
                if (mStatus === MarkingStatus.SUBMITTED) setSubmitted(true);
              }
              return existingMarking.id;
            }
          } catch (e) {
            console.warn("Read-only viewer: no existing marking found.", e);
          }
        }
        return null;
      }

      let currentAllocId = allocationId;
      if (!currentAllocId && scriptId) {
        try {
          const allocRes = await apiCall(`/allocations/script/${scriptId}`);
          const fetchedAllocId = allocRes?.allocationId || allocRes?.AllocationId;
          if (fetchedAllocId) {
            currentAllocId = fetchedAllocId;
            setAllocationId(currentAllocId);
          }
        } catch (allocErr) {
          console.warn("Failed to fetch script allocation:", allocErr);
        }
      }

      if (!currentAllocId || !examinerId) {
        setError('Missing allocation or examiner information');
        return;
      }

      // Fetch marking status from markings table
      if (scriptId) {
        try {
          const existingMarking = await markingService.getMarkingByScript(scriptId);
          if (existingMarking?.remarks) {
            setRemarks(existingMarking.remarks);
          }
          if (existingMarking?.status) {
            const mStatus = existingMarking.status?.toLowerCase();
            setMarkingStatus(mStatus);
            if (mStatus === MarkingStatus.SUBMITTED) {
              setSubmitted(true);
            }
          }
          if (existingMarking?.timePerCopyMinutes) {
            setTimePerCopyMinutes(existingMarking.timePerCopyMinutes);
          }
          if (existingMarking?.startedAt) {
            setMarkingStartedAt(existingMarking.startedAt);
          }
          if (existingMarking?.status?.toLowerCase() === MarkingStatus.SUBMITTED && existingMarking?.id) {
            setMarkingId(existingMarking.id);
            return existingMarking.id;
          }
        } catch (err) {
          // No prior marking
        }
      }

      // Create a new marking session (or retrieve existing) from markings table
      const markingResponse = await markingService.createMarking(
        currentAllocId,
        examinerId,
        0, // Initial total marks
        remarks
      );

      if (markingResponse && markingResponse.id) {
        setMarkingId(markingResponse.id);
        if (markingResponse.remarks) {
          setRemarks(markingResponse.remarks);
        }
        if (markingResponse.timePerCopyMinutes) {
          setTimePerCopyMinutes(markingResponse.timePerCopyMinutes);
        }
        if (markingResponse.startedAt) {
          setMarkingStartedAt(markingResponse.startedAt);
        }
        const mStatus = markingResponse.status?.toLowerCase();
        if (mStatus) {
          setMarkingStatus(mStatus);
          if (mStatus === MarkingStatus.SUBMITTED) {
            setSubmitted(true);
          }
        }
        return markingResponse.id;
      }
    } catch (err) {
      console.error('Failed to create marking session:', err);
      setError('Failed to create marking session. Please try again.');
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

        // Create marking session after loading sections
        const mId = await createMarkingSession();
        if (mId) {
          await loadExistingQuestionMarks(mId, marks);
        }
      }
    } catch (err) {
      setError("Failed to fetch paper data. Please check connection.");
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleAnnotationsChange = (newAnnotations) => {
    setAnnotations(newAnnotations);
    
    // SYNC LOGIC: Map marks from annotations back to the question Palette
    setQuestionMarks(prev => {
      const updated = { ...prev };
      
      // Reset marks for all questions to recalculate from annotations
      Object.keys(updated).forEach(id => {
        updated[id] = {
          ...updated[id],
          marksAwarded: 0,
          isAttempted: false,
          // Preserve skipped status since skipped questions do not render canvas annotations
          isSkipped: Boolean(prev[id]?.isSkipped),
        };
      });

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
              // Enforce optional group mutual exclusivity restriction
              if (anno.marks > 0 && q.optionalGroupCode && q.optionalGroupCode.trim()) {
                const grp = q.optionalGroupCode.trim().toUpperCase();
                const grpQuestions = (section?.questions || []).filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === grp);
                const maxAllowedInGroup = (section?.maxQuestionsToAttempt > 1 && grpQuestions.length >= section.maxQuestionsToAttempt)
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

  const getConflictingGroupQuestion = (targetQ, marksState = null) => {
    if (!targetQ || !targetQ.optionalGroupCode || !targetQ.optionalGroupCode.trim()) return null;
    const targetGroup = targetQ.optionalGroupCode.trim().toUpperCase();
    
    // Find the section this question belongs to
    const sec = sections.find(s => (s.id !== undefined && targetQ.sectionId !== undefined && String(s.id) === String(targetQ.sectionId)) || s.questions?.some(sq => String(sq.questionId) === String(targetQ.questionId)));
    if (!sec || !sec.questions) return null;

    const grpQuestions = sec.questions.filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === targetGroup);
    const maxAllowedInGroup = (sec.maxQuestionsToAttempt > 1 && grpQuestions.length >= sec.maxQuestionsToAttempt)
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

  const handleOpenGroupSwitch = (modalInfo) => {
    if (!modalInfo) return;
    const { targetQuestion, conflictingQuestion } = modalInfo;
    const sec = sections.find(s => (s.id !== undefined && targetQuestion?.sectionId !== undefined && String(s.id) === String(targetQuestion.sectionId)) || s.questions?.some(sq => String(sq.questionId) === String(targetQuestion?.questionId)));
    const conflictingQNo = String(conflictingQuestion?.questionNo || '').trim().toUpperCase();
    const conflictingParts = (sec?.questions || []).filter(sq => 
      String(sq.questionNo || '').trim().toUpperCase() === conflictingQNo
    );
    setGroupSwitchModal({
      ...modalInfo,
      conflictingParts: conflictingParts.length > 0 ? conflictingParts : [conflictingQuestion]
    });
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

    // Check optional group mutual exclusivity
    if (question.optionalGroupCode && question.optionalGroupCode.trim() && numValue > 0) {
      const grp = question.optionalGroupCode.trim().toUpperCase();
      const grpQuestions = (section?.questions || []).filter(sq => sq.optionalGroupCode && sq.optionalGroupCode.trim().toUpperCase() === grp);
      const maxAllowedInGroup = (section?.maxQuestionsToAttempt > 1 && grpQuestions.length >= section.maxQuestionsToAttempt)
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
            const updatedAnnos = parsed.map(anno => {
              if (String(anno.questionId) === String(question.questionNo) && (anno.marks !== undefined || anno.isSkipped)) {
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
            
            // Trigger instant sync to redraw the canvas
            annotatorRef.current?.syncAnnotations();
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

  const buildQuestionMarksPayload = () => {
    return Object.entries(questionMarks).map(([qId, mark]) => {
      const questionId = parseInt(qId);
      const question = findQuestionById(questionId);
      const section = question ? sections.find(s => s.id === question.sectionId) : null;
      
      // Check if this section has a maximum attempt limit and we have reached it
      let limitReached = false;
      if (section && section.maxQuestionsToAttempt > 0) {
        const attemptedQuestionNos = new Set();
        (section.questions || []).forEach(q => {
          const m = questionMarks[q.questionId];
          if (m && (m.isAttempted || Number(m.marksAwarded) > 0) && !m.isSkipped) {
            attemptedQuestionNos.add(String(q.questionNo));
          }
        });
        
        limitReached = attemptedQuestionNos.size >= section.maxQuestionsToAttempt;
      }

      const isAttempted = mark.isAttempted || mark.marksAwarded > 0;
      // Auto skip if the question is unattempted AND the section's maximum attempt limit is reached
      const isSkipped = mark.isSkipped || (!isAttempted && limitReached);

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

  // Auto-save draft marks (only for active examiner in editable mode and verified proctoring)
  useEffect(() => {
    if (!loading && !isEffectiveReadOnly && !isFaceDetectionBlocked && !isAdmin && !isCoordinator && Object.keys(questionMarks).length > 0) {
      const timer = setTimeout(async () => {
        try {
          await markingService.saveDraftMarks(scriptId, examinerId, questionMarks);
        } catch (err) {
          console.warn("Failed to auto-save draft marks:", err);
        }
      }, 1500); // 1.5 second debounce

      return () => clearTimeout(timer);
    }
  }, [questionMarks, loading, submitted, scriptId, examinerId, isEffectiveReadOnly, isFaceDetectionBlocked, isAdmin, isCoordinator]);

  const handleSaveMarks = async () => {
    if (isEffectiveReadOnly || isAdmin || isCoordinator) {
      showStatus("warning", "You are in read-only mode and cannot save marks.");
      return;
    }
    if (isFaceDetectionBlocked) {
      showStatus("warning", "Camera and face verification must be active to save draft marks.");
      return;
    }
    if (!markingId) {
      showStatus("error", "No active marking session. Cannot persist marks.");
      return;
    }
    try {
      setSaving(true);
      
      // Compile evaluated PDF copy with annotations intact and upload
      let evaluatedUrl = "";
      if (annotatorRef.current?.generateEvaluatedPdf) {
        evaluatedUrl = await annotatorRef.current.generateEvaluatedPdf(markingId);
      }

      // Persist draft total, remarks and evaluated copy path
      await markingService.updateMarking(markingId, totalObtained, remarks, evaluatedUrl);
      
      const payload = buildQuestionMarksPayload();
      await markingService.saveQuestionMarks(markingId, payload);
      showStatus("success", "Draft saved — marks & evaluated PDF stored with draft status.");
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

    // Section-wise question attempt check considering MaxQuestionsToAttempt
    const pendingSectionRequirements = [];

    sections.forEach(sec => {
      const secQuestions = sec.questions || [];
      const attemptedQuestionsSet = new Set();
      secQuestions.forEach(q => {
        const m = questionMarks[q.questionId];
        if (m && (m.isAttempted || (Number(m.marksAwarded) > 0)) && !m.isSkipped) {
          attemptedQuestionsSet.add(String(q.questionNo));
        }
      });
      const attemptedCount = attemptedQuestionsSet.size;

      if (sec.maxQuestionsToAttempt > 0) {
        // If candidate attempted maxQuestionsToAttempt (e.g. 3 in Section C), section is satisfied!
        if (attemptedCount >= sec.maxQuestionsToAttempt) {
          return;
        }

        const unreviewedQuestions = secQuestions.filter(q => {
          const m = questionMarks[q.questionId];
          if (!m) return true;
          return !m.isAttempted && !(m.marksAwarded > 0) && !m.isSkipped;
        });

        if (unreviewedQuestions.length > 0) {
          pendingSectionRequirements.push(
            `${sec.name} (${attemptedCount}/${sec.maxQuestionsToAttempt} attempted, pending: ${unreviewedQuestions.map(q => `Q${q.questionNo}${q.part ? ` (${q.part})` : ''}`).join(', ')})`
          );
        }
      } else {
        const unreviewedQuestions = secQuestions
          .filter(q => !q.isOptional)
          .filter(q => {
            const m = questionMarks[q.questionId];
            if (!m) return true;
            return !m.isAttempted && !(m.marksAwarded > 0) && !m.isSkipped;
          });

        if (unreviewedQuestions.length > 0) {
          pendingSectionRequirements.push(
            `${sec.name} pending: ${unreviewedQuestions.map(q => `Q${q.questionNo}${q.part ? ` (${q.part})` : ''}`).join(', ')}`
          );
        }
      }
    });

    if (pendingSectionRequirements.length > 0) {
      showStatus(
        'error',
        `All section requirements must be completed before submitting: ${pendingSectionRequirements.join('; ')}`
      );
      return;
    }

    if (!markingId) {
      showStatus('error', 'No active marking session. Cannot submit.');
      return;
    }
 
    try {
      setSaving(true);
      
      // Compile evaluated PDF copy with annotations intact and upload
      let evaluatedUrl = '';
      if (annotatorRef.current?.generateEvaluatedPdf) {
        evaluatedUrl = await annotatorRef.current.generateEvaluatedPdf(markingId);
      }

      // Persist final marks, remarks, and evaluated copy path
      await markingService.updateMarking(markingId, totalObtained, remarks, evaluatedUrl);

      // Save question marks
      const payload = buildQuestionMarksPayload();
      await markingService.saveQuestionMarks(markingId, payload);
      
      // Submit the marking
      await markingService.submitMarking(markingId);
      setSubmitted(true);
      setMarkingStatus(MarkingStatus.SUBMITTED);
      
      // Refresh updated marking status from markings table
      try {
        const updatedMarking = await markingService.getMarking(markingId);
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

  // Section-wise attempt validation considering MaxQuestionsToAttempt
  const pendingSectionRequirements = [];

  sections.forEach(sec => {
    const secQuestions = sec.questions || [];
    const attemptedQuestionsSet = new Set();
    secQuestions.forEach(q => {
      const m = questionMarks[q.questionId];
      if (m && (m.isAttempted || (Number(m.marksAwarded) > 0)) && !m.isSkipped) {
        attemptedQuestionsSet.add(String(q.questionNo));
      }
    });
    const attemptedCount = attemptedQuestionsSet.size;

    if (sec.maxQuestionsToAttempt > 0) {
      // If candidate attempted maxQuestionsToAttempt (e.g. 3 in Section C), section is complete!
      if (attemptedCount >= sec.maxQuestionsToAttempt) {
        return;
      }

      const unreviewedQuestions = secQuestions.filter(q => {
        const m = questionMarks[q.questionId];
        if (!m) return true;
        return !m.isAttempted && !(m.marksAwarded > 0) && !m.isSkipped;
      });

      if (unreviewedQuestions.length > 0) {
        pendingSectionRequirements.push(
          `${sec.name}: ${attemptedCount}/${sec.maxQuestionsToAttempt} attempted (${unreviewedQuestions.map(q => `Q${q.questionNo}${q.part ? ` (${q.part})` : ''}`).join(', ')} pending)`
        );
      }
    } else {
      const unreviewedQuestions = secQuestions
        .filter(q => !q.isOptional)
        .filter(q => {
          const m = questionMarks[q.questionId];
          if (!m) return true;
          return !m.isAttempted && !(m.marksAwarded > 0) && !m.isSkipped;
        });

      if (unreviewedQuestions.length > 0) {
        pendingSectionRequirements.push(
          `${sec.name} pending: ${unreviewedQuestions.map(q => `Q${q.questionNo}${q.part ? ` (${q.part})` : ''}`).join(', ')}`
        );
      }
    }
  });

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
        onSave={(newRemarks) => {
          if (isEffectiveReadOnly || isFaceDetectionBlocked) return;
          setRemarks(newRemarks);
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

