import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Camera,
  X,
  CheckCircle,
  Mail,
  User,
  Phone,
  MapPin,
  Building,
  BookOpen,
  AlertCircle,
  Loader,
  Eye,
  EyeOff,
  ShieldCheck,
  GraduationCap,
  CreditCard,
  Check
} from "lucide-react";
import authService from "../services/authService";
import universityService from "../services/universityService";
import subjectService from "../services/subjectService";
import message from '../services/messageService';

// Helper to calculate average brightness of canvas image data (0-255)
const calculateBrightness = (canvas) => {
  if (!canvas) return 120;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 120;
  try {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    let colorSum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const avg = 0.299 * r + 0.587 * g + 0.114 * b;
      colorSum += avg;
    }
    return colorSum / (canvas.width * canvas.height);
  } catch (e) {
    return 120;
  }
};

// Helper to calculate sharpness (0-15+) using horizontal/vertical difference
const calculateSharpness = (canvas) => {
  if (!canvas) return 10;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 10;
  try {
    const width = canvas.width;
    const height = canvas.height;
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    let totalGradient = 0;
    let count = 0;

    for (let y = 1; y < height - 1; y += 2) {
      for (let x = 1; x < width - 1; x += 2) {
        const i = (y * width + x) * 4;
        const currentGray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        
        const iRight = (y * width + (x + 1)) * 4;
        const rightGray = 0.299 * data[iRight] + 0.587 * data[iRight + 1] + 0.114 * data[iRight + 2];
        
        const iBottom = (((y + 1) * width) + x) * 4;
        const bottomGray = 0.299 * data[iBottom] + 0.587 * data[iBottom + 1] + 0.114 * data[iBottom + 2];

        const dx = rightGray - currentGray;
        const dy = bottomGray - currentGray;

        totalGradient += Math.sqrt(dx * dx + dy * dy);
        count++;
      }
    }
    return count > 0 ? (totalGradient / count) : 10;
  } catch (e) {
    return 10;
  }
};

const Register = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);  
  const [registered, setRegistered] = useState(false);
  const [error, setError] = useState("");

  const [universities, setUniversities] = useState([]);

  // OTP verification states
  const [emailVerified, setEmailVerified] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [emailOtp, setEmailOtp] = useState("");
  const [phoneOtp, setPhoneOtp] = useState("");
  const [phoneOtpAttempts, setPhoneOtpAttempts] = useState(0);
  const [showEmailOtp, setShowEmailOtp] = useState(false);
  const [showPhoneOtp, setShowPhoneOtp] = useState(false);
  const [otpLoading, setOtpLoading] = useState(false);
  const [resendTimer, setResendTimer] = useState(0);
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    userType: "examiner", // Always examiner
    universityId: "",
    fname: "",
    empId: "",
    aadharNo: "",
    panNo: "",
    collegeId: "",
    subjectId1: "",
    subjectId2: "",
    subjectId3: "",
    experience: "",
    phone: "",
    address: "",
    profileImage: "",
  });

  const [videoStream, setVideoStream] = useState(null);
  const [showCamera, setShowCamera] = useState(false);
  const [declarationAccepted, setDeclarationAccepted] = useState(false);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const landmarkerRef = useRef(null);
  const detectorRef = useRef(null);
  const activeLoopRef = useRef(false);
  const eyesClosedRef = useRef(false);
  const blinkCountRef = useRef(0);
  const hasMultipleFacesRef = useRef(false);
  const [blinkCount, setBlinkCount] = useState(0);
  const [isLandmarkerLoaded, setIsLandmarkerLoaded] = useState(false);
  const [lastActionText, setLastActionText] = useState("Align Face");
  const [hasMultipleFaces, setHasMultipleFaces] = useState(false);

  const [faceValidation, setFaceValidation] = useState({
    hasFace: false,
    isCentered: false,
    isProperDistance: false,
    isFacingForward: false,
    isGoodLighting: false,
    isSharp: false,
  });

  const offscreenCanvasRef = useRef(null);
  const frameCountRef = useRef(0);
  const lastPixelValidationRef = useRef({ isGoodLighting: false, isSharp: false });
  const stableFramesRef = useRef(0);

  // Load universities on mount
  useEffect(() => {
    const fetchUniversities = async () => {
      try {
        const data = await universityService.getAllUniversities();
        setUniversities(data);
      } catch (err) {
        console.error("Failed to fetch universities:", err);
      }
    };
    fetchUniversities();
  }, []);

  // Load subjects when university changes
  const [subjects, setSubjects] = useState([]);
  useEffect(() => {
    const fetchSubjects = async () => {
      if (!formData.universityId) {
        setSubjects([]);
        return;
      }
      try {
        const data = await subjectService.getSubjectByUniversity(
          formData.universityId,
          { pageSize: 200, isActive: true }
        );
        const list = Array.isArray(data) ? data : (data?.items || []);
        setSubjects(list);
      } catch (err) {
        console.error("Failed to fetch subjects:", err);
        setSubjects([]);
      }
    };
    fetchSubjects();
  }, [formData.universityId]);

  const stopCamera = () => {
    activeLoopRef.current = false;
    blinkCountRef.current = 0;
    setBlinkCount(0);
    eyesClosedRef.current = false;
    setLastActionText("Align Face");
    hasMultipleFacesRef.current = false;
    setHasMultipleFaces(false);
    stableFramesRef.current = 0;
    setFaceValidation({
      hasFace: false,
      isCentered: false,
      isProperDistance: false,
      isFacingForward: false,
      isGoodLighting: false,
      isSharp: false,
    });

    if (videoStream) {
      videoStream.getTracks().forEach((track) => track.stop());
      setVideoStream(null);
      setShowCamera(false);
    }
  };

  const capturePhoto = (force = false) => {
    if (!force) {
      // If landmark/quality validation has loaded and has errors, do not allow manual capture
      const allChecksPassed = faceValidation.isCentered && 
                              faceValidation.isProperDistance && 
                              faceValidation.isFacingForward && 
                              faceValidation.isGoodLighting && 
                              faceValidation.isSharp;
                              
      if (isLandmarkerLoaded && !allChecksPassed && !hasMultipleFacesRef.current) {
        let errorMsg = "Cannot capture photo: ";
        if (!faceValidation.hasFace) errorMsg += "No face detected.";
        else if (!faceValidation.isCentered) errorMsg += "Face is not centered.";
        else if (!faceValidation.isProperDistance) errorMsg += "Distance is not proper.";
        else if (!faceValidation.isFacingForward) errorMsg += "Please look straight and hold level.";
        else if (!faceValidation.isGoodLighting) errorMsg += "Poor lighting conditions.";
        else if (!faceValidation.isSharp) errorMsg += "Image is blurry. Hold still.";
        
        message.error(errorMsg);
        return;
      }
    }

    if (videoRef.current && canvasRef.current) {
      const context = canvasRef.current.getContext("2d");
      // Mirror the image drawn on the canvas so it matches the mirrored preview
      context.translate(canvasRef.current.width, 0);
      context.scale(-1, 1);
      context.drawImage(
        videoRef.current,
        0,
        0,
        canvasRef.current.width,
        canvasRef.current.height,
      );
      // Reset transformation matrix
      context.setTransform(1, 0, 0, 1, 0, 0);

      const imageData = canvasRef.current.toDataURL("image/jpeg");
      setFormData(prev => ({ ...prev, profileImage: imageData }));
      stopCamera();
    }
  };

  const startCamera = async () => {
    try {
      if (!navigator?.mediaDevices?.getUserMedia && !navigator?.getUserMedia && !navigator?.webkitGetUserMedia && !navigator?.mozGetUserMedia) {
        message.error("Camera access is not supported in this browser or requires a secure HTTPS/localhost connection.");
        return;
      }

      setBlinkCount(0);
      blinkCountRef.current = 0;
      eyesClosedRef.current = false;
      setLastActionText("Align Face");
      hasMultipleFacesRef.current = false;
      setHasMultipleFaces(false);
      stableFramesRef.current = 0;
      setFaceValidation({
        hasFace: false,
        isCentered: false,
        isProperDistance: false,
        isFacingForward: false,
        isGoodLighting: false,
        isSharp: false,
      });

      // Initialize offscreen canvas for fast pixel data checks
      if (!offscreenCanvasRef.current) {
        const canvas = document.createElement("canvas");
        canvas.width = 160;
        canvas.height = 120;
        offscreenCanvasRef.current = canvas;
      }

      let stream = null;

      // 1. Try with standard resolution
      try {
        if (navigator?.mediaDevices?.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 640 },
              height: { ideal: 480 }
            }
          });
        }
      } catch (e1) {
        console.warn("Standard constraints failed, trying basic video:true", e1);
      }

      // 2. Fallback to basic { video: true } if constraint failed
      if (!stream && navigator?.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true });
        } catch (e2) {
          console.warn("Basic getUserMedia failed, querying all videoinput devices...", e2);
        }
      }

      // 3. Try enumerating all videoinput devices and attempt connecting to each one
      if (!stream && navigator?.mediaDevices?.enumerateDevices) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const videoDevices = devices.filter(d => d.kind === "videoinput");
          for (const dev of videoDevices) {
            try {
              stream = await navigator.mediaDevices.getUserMedia({
                video: { deviceId: { exact: dev.deviceId } }
              });
              if (stream) {
                break;
              }
            } catch (devErr) {
              console.warn("Failed to open camera device:", dev.label || dev.deviceId, devErr);
            }
          }
        } catch (enumErr) {
          console.warn("Device enumeration failed:", enumErr);
        }
      }

      // 4. Fallback to legacy browser vendor APIs
      if (!stream) {
        const legacyGUM = navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia || navigator.msGetUserMedia;
        if (legacyGUM) {
          stream = await new Promise((resolve, reject) => {
            legacyGUM.call(navigator, { video: true }, resolve, reject);
          });
        } else {
          throw new Error("Unable to obtain video stream from any available camera device.");
        }
      }

      setVideoStream(stream);
      setShowCamera(true);
      if (!landmarkerRef.current || !detectorRef.current) {
        setIsLandmarkerLoaded(false);
        try {
          const { FaceLandmarker, ObjectDetector, FilesetResolver } = await import(
            /* @vite-ignore */ "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8"
          );
          const vision = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm"
          );

          if (!landmarkerRef.current) {
            const landmarker = await FaceLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
                delegate: "GPU"
              },
              runningMode: "VIDEO",
              outputFaceBlendshapes: true,
              numFaces: 2 // Detect up to 2 faces for safety warning
            });
            landmarkerRef.current = landmarker;
          }

          if (!detectorRef.current) {
            const detector = await ObjectDetector.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite",
                delegate: "GPU"
              },
              runningMode: "VIDEO",
              scoreThreshold: 0.3
            });
            detectorRef.current = detector;
          }

          setIsLandmarkerLoaded(true);
        } catch (mErr) {
          console.warn("MediaPipe smart validation unavailable, manual snapshot enabled:", mErr);
          setIsLandmarkerLoaded(false);
        }
      } else {
        setIsLandmarkerLoaded(true);
      }
    } catch (err) {
      console.error("Camera access error details:", err);
      let errMsg = "Unable to access camera. Please check permissions or upload an image file.";
      
      if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
        errMsg = "Camera permission was blocked. Click the camera/lock icon in your browser URL bar and choose 'Allow', then click 'Use Webcam' again.";
      } else if (err.name === "NotFoundError" || err.name === "DevicesNotFoundError") {
        errMsg = "No webcam device was found on your computer. Please connect a webcam or use the 'Upload File' button.";
      } else if (err.name === "NotReadableError" || err.name === "TrackStartError") {
        errMsg = "Your webcam is currently being used by another program (e.g. Teams, Zoom, or another browser window). Please close that program and try again.";
      } else if (err.name === "SecurityError" || (typeof window !== 'undefined' && !window.isSecureContext)) {
        errMsg = "Camera access requires HTTPS or localhost. Please access this portal via localhost or HTTPS.";
      } else if (err.message) {
        errMsg = err.message;
      }
      
      message.error(errMsg);
    }
  };

  const detectLoop = async () => {
    if (!activeLoopRef.current || !landmarkerRef.current || !videoRef.current) return;

    try {
      const video = videoRef.current;
      if (video.readyState >= 2) {
        const results = landmarkerRef.current.detectForVideo(video, performance.now());
        const facesCount = results.faceLandmarks ? results.faceLandmarks.length : 0;

        let peopleCount = 0;
        if (detectorRef.current) {
          const detectResults = detectorRef.current.detectForVideo(video, performance.now());
          if (detectResults.detections) {
            peopleCount = detectResults.detections.filter((d) =>
              d.categories.some((c) => c.categoryName === "person" && c.score > 0.4)
            ).length;
          }
        }

        if (facesCount > 1 || peopleCount > 1) {
          if (!hasMultipleFacesRef.current) {
            hasMultipleFacesRef.current = true;
            setHasMultipleFaces(true);
          }
          setLastActionText(facesCount > 1 ? "Multiple Faces!" : "Multiple People!");
          eyesClosedRef.current = false;
          setFaceValidation({
            hasFace: true,
            isCentered: false,
            isProperDistance: false,
            isFacingForward: false,
            isGoodLighting: false,
            isSharp: false,
          });
        } else if (facesCount === 0) {
          if (hasMultipleFacesRef.current) {
            hasMultipleFacesRef.current = false;
            setHasMultipleFaces(false);
          }
          setLastActionText("No Face Detected");
          eyesClosedRef.current = false;
          setFaceValidation({
            hasFace: false,
            isCentered: false,
            isProperDistance: false,
            isFacingForward: false,
            isGoodLighting: false,
            isSharp: false,
          });
        } else {
          if (hasMultipleFacesRef.current) {
            hasMultipleFacesRef.current = false;
            setHasMultipleFaces(false);
          }

          const landmarks = results.faceLandmarks[0];

          // 1. Calculate Face Bounding Box
          let minX = 1, maxX = 0, minY = 1, maxY = 0;
          for (const lm of landmarks) {
            if (lm.x < minX) minX = lm.x;
            if (lm.x > maxX) maxX = lm.x;
            if (lm.y < minY) minY = lm.y;
            if (lm.y > maxY) maxY = lm.y;
          }

          // 2. Centering Check (face center within middle boundaries)
          const centerX = (minX + maxX) / 2;
          const centerY = (minY + maxY) / 2;
          const isCentered = Math.abs(centerX - 0.5) < 0.15 && Math.abs(centerY - 0.5) < 0.20;

          // 3. Distance Check (width of face is 22% to 60% of frame)
          const faceWidth = maxX - minX;
          const isProperDistance = faceWidth >= 0.22 && faceWidth <= 0.60;

          // 4. Facing Forward (yaw, pitch, roll) Checks
          const nose = landmarks[4];
          const yawRatio = (nose.x - minX) / (maxX - minX);
          const pitchRatio = (nose.y - minY) / (maxY - minY);
          const isYawFacing = yawRatio >= 0.38 && yawRatio <= 0.62;
          const isPitchFacing = pitchRatio >= 0.40 && pitchRatio <= 0.65;

          const eyeLeft = landmarks[33];
          const eyeRight = landmarks[263];
          const rollAngle = Math.atan2(eyeRight.y - eyeLeft.y, eyeRight.x - eyeLeft.x) * (180 / Math.PI);
          const isRollFacing = Math.abs(rollAngle) <= 15;

          const isFacingForward = isYawFacing && isPitchFacing && isRollFacing;

          // 5. Throttled lighting and sharpness checks to protect performance
          frameCountRef.current += 1;
          let isGoodLighting = lastPixelValidationRef.current.isGoodLighting;
          let isSharp = lastPixelValidationRef.current.isSharp;

          if (frameCountRef.current % 10 === 0 && offscreenCanvasRef.current) {
            const canvas = offscreenCanvasRef.current;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              
              const brightness = calculateBrightness(canvas);
              const sharpness = calculateSharpness(canvas);

              isGoodLighting = brightness >= 60 && brightness <= 220;
              isSharp = sharpness >= 4.5;

              lastPixelValidationRef.current = { isGoodLighting, isSharp };
            }
          }

          setFaceValidation({
            hasFace: true,
            isCentered,
            isProperDistance,
            isFacingForward,
            isGoodLighting,
            isSharp,
          });

          const allChecksPassed = isCentered && isProperDistance && isFacingForward && isGoodLighting && isSharp;

          // Blink tracking logic for liveness-based hands-free auto-capture
          if (results.faceBlendshapes && results.faceBlendshapes.length > 0) {
            const blendshapes = results.faceBlendshapes[0].categories;
            const eyeBlinkLeft = blendshapes.find((b) => b.categoryName === "eyeBlinkLeft")?.score || 0;
            const eyeBlinkRight = blendshapes.find((b) => b.categoryName === "eyeBlinkRight")?.score || 0;

            if (eyeBlinkLeft > 0.45 && eyeBlinkRight > 0.45) {
              if (!eyesClosedRef.current) {
                eyesClosedRef.current = true;
                setLastActionText("Blink!");
              }
            } else if (eyeBlinkLeft < 0.20 && eyeBlinkRight < 0.20) {
              if (eyesClosedRef.current) {
                eyesClosedRef.current = false;
                
                if (allChecksPassed) {
                  blinkCountRef.current += 1;
                  setBlinkCount(blinkCountRef.current);
                  setLastActionText(`Blink ${blinkCountRef.current} detected!`);

                  if (blinkCountRef.current >= 2) {
                    setLastActionText("Capturing...");
                    activeLoopRef.current = false;
                    // 250ms delay ensures their eyes are open when the camera snaps the photo!
                    setTimeout(() => {
                      capturePhoto(true);
                    }, 250);
                    return;
                  }
                } else {
                  if (!isCentered) setLastActionText("Please center your face");
                  else if (!isProperDistance) setLastActionText(faceWidth < 0.22 ? "Please move closer" : "Please move back");
                  else if (!isFacingForward) setLastActionText("Please look straight at camera");
                  else if (!isGoodLighting) setLastActionText("Improve lighting to capture");
                  else if (!isSharp) setLastActionText("Hold still (image blurry)");
                }
              }
            }
          }

          if (!eyesClosedRef.current && blinkCountRef.current < 2) {
            if (!isCentered) {
              setLastActionText("Center Face");
            } else if (!isProperDistance) {
              setLastActionText(faceWidth < 0.22 ? "Move Closer" : "Move Back");
            } else if (!isFacingForward) {
              setLastActionText(Math.abs(rollAngle) > 15 ? "Keep Head Straight" : "Look Straight");
            } else if (!isGoodLighting) {
              setLastActionText("Check Lighting");
            } else if (!isSharp) {
              setLastActionText("Hold Still");
            } else {
              setLastActionText(`Blink twice to capture (${blinkCountRef.current}/2)`);
            }
          }
        }
      }
    } catch (err) {
      console.error("Error in face landmark detection loop:", err);
    }

    if (activeLoopRef.current) {
      requestAnimationFrame(detectLoop);
    }
  };

  // Bind video stream and start detection loop when camera is active and video element is mounted
  useEffect(() => {
    if (showCamera && videoStream && videoRef.current) {
      videoRef.current.srcObject = videoStream;
      videoRef.current.play().catch((e) => {
        console.warn("Video auto-play warning:", e);
      });
      if (isLandmarkerLoaded && landmarkerRef.current) {
        activeLoopRef.current = true;
        requestAnimationFrame(detectLoop);
      }
    }
    return () => {
      activeLoopRef.current = false;
    };
  }, [showCamera, videoStream, isLandmarkerLoaded]);

  // Clean up camera stream on unmount
  useEffect(() => {
    return () => {
      if (videoStream) {
        videoStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [videoStream]);

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData({ ...formData, profileImage: reader.result });
      };
      reader.readAsDataURL(file);
    }
  };

  // OTP Functions
  const handleSendEmailOtp = async () => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!formData.email || !emailRegex.test(formData.email)) {
      message.error("Please enter a valid email address first");
      return;
    }

    try {
      setOtpLoading(true);
      const response = await authService.sendEmailOtp(formData.email);
      message.success("OTP sent to your email successfully");
      setShowEmailOtp(true);
      setResendTimer(60);
    } catch (err) {
      console.error("Failed to send email OTP:", err);
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyEmailOtp = async () => {
    if (!emailOtp || emailOtp.length !== 6) {
      message.error("Please enter a valid 6-digit OTP");
      return;
    }

    try {
      setOtpLoading(true);
      await authService.verifyEmailOtp(formData.email, emailOtp);
      message.success("Email verified successfully!");
      setEmailVerified(true);
      setShowEmailOtp(false);
      setEmailOtp("");
    } catch (err) {
      console.error("Failed to verify email OTP:", err);
    } finally {
      setOtpLoading(false);
    }
  };

  const handleSendPhoneOtp = async () => {
    const phoneRegex = /^[0-9]{10}$/;
    if (!formData.phone || !phoneRegex.test(formData.phone)) {
      message.error("Please enter a valid 10-digit phone number first");
      return;
    }

    try {
      setOtpLoading(true);
      const response = await authService.sendPhoneOtp(formData.phone);
      setShowPhoneOtp(true);
      setResendTimer(60);
      setPhoneOtpAttempts(0);
      
      message.success("OTP sent to your phone successfully");
    } catch (err) {
      console.error("Failed to send phone OTP:", err);
    } finally {
      setOtpLoading(false);
    }
  };

  const handleVerifyPhoneOtp = async () => {
    if (phoneOtpAttempts >= 5) {
      message.error("Too many failed attempts. Please request a new OTP.");
      return;
    }

    if (!phoneOtp || phoneOtp.length !== 6) {
      message.error("Please enter a valid 6-digit OTP");
      return;
    }

    try {
      setOtpLoading(true);
      await authService.verifyPhoneOtp(formData.phone, phoneOtp);
      message.success("Phone verified successfully!");
      setPhoneVerified(true);
      setShowPhoneOtp(false);
      setPhoneOtp("");
      setPhoneOtpAttempts(0);
    } catch (err) {
      setPhoneOtpAttempts(prev => prev + 1);
      console.error("Failed to verify phone OTP:", err);
    } finally {
      setOtpLoading(false);
    }
  };

  // Resend timer
  useEffect(() => {
    if (resendTimer > 0) {
      const timer = setTimeout(() => setResendTimer(resendTimer - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [resendTimer]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    

    if (
      !formData.name ||
      !formData.email ||
      !formData.universityId
    ) {
      message.error("Please fill in all required fields marked with *");
      return;
    }

    // Email regex validation
    // Email regex validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    // Phone regex validation
    const phoneRegex = /^[0-9]{10}$/;

    if (!emailRegex.test(formData.email)) {
      message.error("Please enter a valid email address.");
      return;
    }

    if (formData.phone && !phoneRegex.test(formData.phone)) {
      setError("Phone number must contain exactly 10 numeric digits.");
      return;
    }


    // Check email and phone verification
    if (!emailVerified) {
      message.error("Please verify your email address before submitting.");
      return;
    }

    if (!phoneVerified) {
      message.error("Please verify your phone number before submitting.");
      return;
    }

    if (!formData.profileImage) {
      message.error("Please capture or upload a profile picture.");
      return;
    }

    if (!formData.subjectId1) {
      message.error("Primary Subject Area is required.");
      return;
    }

    if (formData.aadharNo && !/^[0-9]{12}$/.test(formData.aadharNo)) {
      message.error("Aadhar number must contain exactly 12 numeric digits.");
      return;
    }

    if (!declarationAccepted) {
      message.error("Please accept the Official Declaration before submitting.");
      return;
    }

    setLoading(true);

    try {
      const payload = {
        name: formData.name,
        email: formData.email,
        password: "",
        userType: "examiner",
        universityId: parseInt(formData.universityId, 10),
        fname: formData.fname || formData.name,
        empId: formData.empId ? parseInt(formData.empId, 10) : null,
        aadharNo: formData.aadharNo || "",
        panNo: formData.panNo || "",
        collegeId: formData.collegeId ? parseInt(formData.collegeId, 10) : null,
        subjectId1: parseInt(formData.subjectId1, 10),
        subjectId2: formData.subjectId2 ? parseInt(formData.subjectId2, 10) : null,
        subjectId3: formData.subjectId3 ? parseInt(formData.subjectId3, 10) : null,
        experience: formData.experience || "",
        phone: formData.phone,
        address: formData.address,
        profileImage: formData.profileImage,
      };

      await authService.register(payload);
      setRegistered(true);
    } catch (err) {
      console.error("Registration error:", err);
      const errMsg = err.response?.data?.message || err.message || "Registration failed. Please check your details and try again.";
      setError(errMsg);
      message.error(errMsg);
    } finally {
      setLoading(false);
    }
  };

  if (registered) {
    return (
      <div className="min-h-screen bg-teal-700 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-md w-full bg-white rounded-2xl shadow-xl border border-teal-800/15 text-center animate-fade-in p-6 sm:p-8">
          <div className="w-16 h-16 bg-green-50 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-green-200 text-green-600">
            <CheckCircle size={36} />
          </div>
          <span className="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-green-50 text-green-700 border border-green-200 mb-3">
            Application Submitted
          </span>
          <h1 className="text-2xl font-bold text-gray-900 mb-2">
            Registration Successful
          </h1>
          <p className="text-gray-600 text-sm mb-6">
            Your application has been received and is awaiting coordinator accreditation.
          </p>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6 text-left text-xs text-slate-700 leading-relaxed space-y-2">
            <p className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
              <ShieldCheck size={14} className="text-teal-700" /> Next Verification Steps:
            </p>
            <ul className="list-disc list-inside space-y-1 pl-1 text-slate-600">
              <li>Your application has been routed to the University Examination Cell.</li>
              <li>Your login password will be delivered to your verified email address upon coordinator approval.</li>
              <li>You can then log in to the evaluation platform using your email and the provided password.</li>
            </ul>
          </div>
          <button
            onClick={() => navigate("/login")}
            className="w-full bg-teal-700 hover:bg-teal-800 text-white font-semibold py-2.5 rounded-xl transition duration-150 shadow-sm text-sm cursor-pointer"
          >
            Return to Login Portal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-teal-700 flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-[1340px] bg-white rounded-2xl shadow-xl border border-teal-900/15 overflow-hidden">
        {/* Card Header */}
        <div className="px-6 sm:px-7 py-4 bg-white border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-teal-700 flex items-center justify-center shadow-sm shrink-0">
              <BookOpen className="text-white" size={22} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-gray-900">
                  Examiner Self-Registration
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200">
                  Faculty Accreditation
                </span>
              </div>
              <p className="text-gray-500 text-xs mt-0.5">
                OSM Portal &middot; On-Screen Evaluation &amp; Digital Marking System
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate("/login")}
            className="text-xs font-semibold text-teal-700 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 px-4 py-2 rounded-lg border border-teal-200 transition flex items-center gap-1.5 cursor-pointer"
          >
            Already registered? Login
          </button>
        </div>

        {/* Form Body */}
        <div className="px-6 sm:px-7 py-5">
          {error && (
            <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2.5 rounded-xl flex items-center gap-2.5 text-xs">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-red-500" />
              <span className="font-semibold text-red-800">Registration Issue:</span>
              <span className="text-red-700">{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* LEFT COLUMN: Sections 1, 2 & 3 */}
              <div className="lg:col-span-8 flex flex-col gap-4">
                {/* SECTION 1: PERSONAL & ACCOUNT INFORMATION */}
                <div className="pb-4 border-b border-gray-200 space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded bg-teal-700 text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                      1
                    </span>
                    <h3 className="text-sm font-bold text-gray-900">
                      Personal &amp; Account Information
                    </h3>
                    <span className="hidden sm:inline text-xs text-gray-400">
                      &mdash; Legal identity, contact &amp; OTP verification
                    </span>
                  </div>

                  {/* Full Name & Aadhaar - 2 Columns */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Full Name <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <User className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <input
                          type="text"
                          required
                          className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm"
                          placeholder="e.g. Dr. Jane Smith"
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          disabled={loading}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Aadhaar Number <span className="text-gray-400 text-[10px] font-normal">(12 Digits)</span>
                      </label>
                      <div className="relative">
                        <CreditCard className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <input
                          type="text"
                          maxLength={12}
                          className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm"
                          placeholder="12-digit Aadhaar UID"
                          value={formData.aadharNo}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/g, "");
                            setFormData({ ...formData, aadharNo: val });
                          }}
                          disabled={loading}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Email & Phone with OTP Verification - 2 Columns */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-semibold text-gray-700">
                          Official Email Address <span className="text-red-500">*</span>
                        </label>
                        {emailVerified && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full">
                            <Check size={11} /> Verified
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                          <input
                            type="email"
                            required
                            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm disabled:bg-gray-50"
                            placeholder="examiner@university.edu"
                            value={formData.email}
                            onChange={(e) => {
                              setFormData({ ...formData, email: e.target.value });
                              setEmailVerified(false);
                              setShowEmailOtp(false);
                            }}
                            disabled={loading || emailVerified}
                          />
                        </div>
                        {!emailVerified && !showEmailOtp && (
                          <button
                            type="button"
                            onClick={handleSendEmailOtp}
                            disabled={otpLoading || !formData.email}
                            className="bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            Verify OTP
                          </button>
                        )}
                      </div>
                      {showEmailOtp && !emailVerified && (
                        <div className="flex items-center gap-2 mt-2 bg-slate-50 border border-slate-200 p-2 rounded-lg">
                          <input
                            type="text"
                            maxLength={6}
                            placeholder="6-digit OTP"
                            value={emailOtp}
                            onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, ""))}
                            className="w-28 px-2.5 py-1 border border-gray-300 rounded-md text-center text-xs font-bold tracking-widest bg-white"
                          />
                          <button
                            type="button"
                            onClick={handleVerifyEmailOtp}
                            disabled={otpLoading || emailOtp.length !== 6}
                            className="bg-green-600 hover:bg-green-700 text-white py-1 px-2.5 rounded-md text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={handleSendEmailOtp}
                            disabled={otpLoading || resendTimer > 0}
                            className="text-xs text-teal-700 hover:text-teal-900 font-semibold px-2 py-1 disabled:text-gray-400 cursor-pointer"
                          >
                            {resendTimer > 0 ? `Resend (${resendTimer}s)` : "Resend"}
                          </button>
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-semibold text-gray-700">
                          Mobile Number <span className="text-red-500">*</span>
                        </label>
                        {phoneVerified && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full">
                            <Check size={11} /> Verified
                          </span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Phone className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                          <input
                            type="tel"
                            maxLength={10}
                            required
                            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm disabled:bg-gray-50"
                            placeholder="10-digit mobile number"
                            value={formData.phone}
                            onChange={(e) => {
                              const value = e.target.value.replace(/\D/g, "");
                              setFormData({ ...formData, phone: value });
                              setPhoneVerified(false);
                              setShowPhoneOtp(false);
                            }}
                            disabled={loading || phoneVerified}
                          />
                        </div>
                        {!phoneVerified && !showPhoneOtp && (
                          <button
                            type="button"
                            onClick={handleSendPhoneOtp}
                            disabled={otpLoading || !formData.phone || formData.phone.length !== 10}
                            className="bg-teal-700 hover:bg-teal-800 text-white px-3.5 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            Verify OTP
                          </button>
                        )}
                      </div>
                      {showPhoneOtp && !phoneVerified && (
                        <div className="flex items-center gap-2 mt-2 bg-slate-50 border border-slate-200 p-2 rounded-lg">
                          <input
                            type="text"
                            maxLength={6}
                            placeholder="6-digit OTP"
                            value={phoneOtp}
                            onChange={(e) => setPhoneOtp(e.target.value.replace(/\D/g, ""))}
                            className="w-28 px-2.5 py-1 border border-gray-300 rounded-md text-center text-xs font-bold tracking-widest bg-white"
                          />
                          <button
                            type="button"
                            onClick={handleVerifyPhoneOtp}
                            disabled={otpLoading || phoneOtp.length !== 6}
                            className="bg-green-600 hover:bg-green-700 text-white py-1 px-2.5 rounded-md text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={handleSendPhoneOtp}
                            disabled={otpLoading || resendTimer > 0}
                            className="text-xs text-teal-700 hover:text-teal-900 font-semibold px-2 py-1 disabled:text-gray-400 cursor-pointer"
                          >
                            {resendTimer > 0 ? `Resend (${resendTimer}s)` : "Resend"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Correspondence / Department Address - Full Width */}
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                      Correspondence / Department Address
                    </label>
                    <div className="relative">
                      <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                      <input
                        type="text"
                        className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm"
                        placeholder="Department of Examination, Building, Campus/City"
                        value={formData.address}
                        onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                        disabled={loading}
                      />
                    </div>
                  </div>
                </div>

                {/* SECTION 2: ACADEMIC & INSTITUTIONAL AFFILIATION */}
                <div className="pb-4 border-b border-gray-200 space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded bg-teal-700 text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                      2
                    </span>
                    <h3 className="text-sm font-bold text-gray-900">
                      Academic &amp; Institutional Affiliation
                    </h3>
                    <span className="hidden sm:inline text-xs text-gray-400">
                      &mdash; Institutional appointment &amp; faculty identification
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Affiliated University <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <Building className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <select
                          required
                          className="w-full pl-9 pr-6 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm appearance-none"
                          value={formData.universityId}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              universityId: e.target.value,
                              subjectId1: "",
                              subjectId2: "",
                              subjectId3: "",
                            })
                          }
                          disabled={loading}
                        >
                          <option value="">-- Select University --</option>
                          {universities.map((uni) => (
                            <option key={uni.universityId} value={uni.universityId}>
                              {uni.universityName}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        College ID
                      </label>
                      <div className="relative">
                        <GraduationCap className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <input
                          type="number"
                          className="w-full pl-9 pr-2 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm"
                          placeholder="67890"
                          value={formData.collegeId}
                          onChange={(e) => setFormData({ ...formData, collegeId: e.target.value })}
                          disabled={loading}
                        />
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Employee ID
                      </label>
                      <div className="relative">
                        <Building className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <input
                          type="number"
                          className="w-full pl-9 pr-2 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm"
                          placeholder="12345"
                          value={formData.empId}
                          onChange={(e) => setFormData({ ...formData, empId: e.target.value })}
                          disabled={loading}
                        />
                      </div>
                    </div>

                    <div className="sm:col-span-3">
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Evaluation Experience
                      </label>
                      <div className="relative">
                        <BookOpen className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <input
                          type="text"
                          className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm"
                          placeholder="e.g. 5 Years"
                          value={formData.experience}
                          onChange={(e) => setFormData({ ...formData, experience: e.target.value })}
                          disabled={loading}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* SECTION 3: SUBJECT SPECIALIZATION */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded bg-teal-700 text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                      3
                    </span>
                    <h3 className="text-sm font-bold text-gray-900">
                      Subject Specialization
                    </h3>
                    <span className="hidden sm:inline text-xs text-gray-400">
                      &mdash; Primary qualification &amp; elective subjects
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Primary Subject Area <span className="text-red-500">*</span>
                      </label>
                      <div className="relative">
                        <BookOpen className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <select
                          required
                          className="w-full pl-9 pr-6 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm appearance-none disabled:bg-gray-50 disabled:cursor-not-allowed"
                          value={formData.subjectId1}
                          onChange={(e) => setFormData({ ...formData, subjectId1: e.target.value })}
                          disabled={loading || !formData.universityId}
                        >
                          <option value="">
                            {formData.universityId ? "-- Select Primary Subject --" : "Select university first"}
                          </option>
                          {subjects.map((sub) => (
                            <option key={sub.subjectId} value={sub.subjectId}>
                              {sub.subName} ({sub.subCode})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Secondary Subject <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                      </label>
                      <div className="relative">
                        <BookOpen className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <select
                          className="w-full pl-9 pr-6 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm appearance-none disabled:bg-gray-50 disabled:cursor-not-allowed"
                          value={formData.subjectId2}
                          onChange={(e) => setFormData({ ...formData, subjectId2: e.target.value })}
                          disabled={loading || !formData.universityId}
                        >
                          <option value="">-- None / Secondary --</option>
                          {subjects
                            .filter((sub) => sub.subjectId.toString() !== formData.subjectId1)
                            .map((sub) => (
                              <option key={sub.subjectId} value={sub.subjectId}>
                                {sub.subName} ({sub.subCode})
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                        Tertiary Subject <span className="text-gray-400 text-[10px] font-normal">(Optional)</span>
                      </label>
                      <div className="relative">
                        <BookOpen className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <select
                          className="w-full pl-9 pr-6 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-white text-gray-900 outline-none transition text-sm appearance-none disabled:bg-gray-50 disabled:cursor-not-allowed"
                          value={formData.subjectId3}
                          onChange={(e) => setFormData({ ...formData, subjectId3: e.target.value })}
                          disabled={loading || !formData.universityId}
                        >
                          <option value="">-- None / Tertiary --</option>
                          {subjects
                            .filter(
                              (sub) =>
                                sub.subjectId.toString() !== formData.subjectId1 &&
                                sub.subjectId.toString() !== formData.subjectId2
                            )
                            .map((sub) => (
                              <option key={sub.subjectId} value={sub.subjectId}>
                                {sub.subName} ({sub.subCode})
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: SECTION 4 IDENTITY VERIFICATION PHOTO */}
              <div className="lg:col-span-4 flex flex-col">
                <div className="flex-1 bg-slate-50 rounded-xl border border-slate-200 p-4 flex flex-col">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded bg-teal-700 text-white flex items-center justify-center text-[11px] font-bold shrink-0">
                        4
                      </span>
                      <h3 className="text-sm font-bold text-gray-900">
                        Identity Verification Photo <span className="text-red-500">*</span>
                      </h3>
                    </div>
                    {formData.profileImage && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full">
                        <Check size={11} /> Attached
                      </span>
                    )}
                  </div>

                  {showCamera ? (
                    <div className="flex-1 flex flex-col justify-between gap-2.5">
                      <div className="relative rounded-xl overflow-hidden bg-black border border-gray-300 flex items-center justify-center flex-1 min-h-[210px]">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          className="w-full h-full object-cover max-h-[260px]"
                          style={{ transform: 'scaleX(-1)' }}
                        />
                        <canvas ref={canvasRef} style={{ display: 'none' }} width="640" height="480" />

                        <div className="absolute top-2.5 left-2.5 right-2.5 bg-gray-900/90 text-white py-1.5 px-2.5 rounded-lg flex items-center justify-between text-[11px] border border-white/10 select-none z-10">
                          <div className="flex items-center gap-1.5 truncate">
                            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${
                              isLandmarkerLoaded
                                ? (hasMultipleFaces
                                    ? 'bg-red-500 animate-pulse'
                                    : (faceValidation.isCentered && faceValidation.isProperDistance && faceValidation.isFacingForward && faceValidation.isGoodLighting && faceValidation.isSharp
                                       ? 'bg-green-500 animate-pulse'
                                       : 'bg-yellow-500 animate-pulse'))
                                : 'bg-amber-500 animate-pulse'
                            }`} />
                            <span className="font-semibold text-gray-100 truncate">
                              {isLandmarkerLoaded
                                ? (hasMultipleFaces ? 'Multiple faces!' : `Blink 2x (${blinkCount}/2)`)
                                : 'Loading camera AI...'}
                            </span>
                          </div>
                          {isLandmarkerLoaded && (
                            <span className={`font-bold px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${
                              hasMultipleFaces
                                ? "bg-red-500/20 text-red-300 border-red-500/30"
                                : lastActionText === "Blink!"
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/30"
                                : lastActionText.startsWith("Blink")
                                ? "bg-green-500/20 text-green-300 border-green-500/30"
                                : "bg-teal-600/20 text-teal-300 border-teal-500/30"
                            }`}>
                              {hasMultipleFaces ? "Warning" : lastActionText}
                            </span>
                          )}
                        </div>

                        {hasMultipleFaces && (
                          <div className="absolute inset-0 bg-red-950/85 flex flex-col items-center justify-center p-3 text-center select-none z-20">
                            <AlertCircle className="text-red-400 mb-1" size={26} />
                            <h4 className="font-bold text-red-200 text-xs">Multiple People Detected!</h4>
                            <p className="text-[11px] text-red-300 mt-0.5">Ensure only one person is visible.</p>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 bg-white border border-gray-200 rounded-lg p-2 text-[10px]">
                        <div className="flex items-center justify-between px-1.5 py-0.5 rounded bg-gray-50">
                          <span className="text-gray-600">Face</span>
                          <span className={`font-bold ${faceValidation.hasFace ? "text-green-700" : "text-red-600"}`}>
                            {faceValidation.hasFace ? "Yes" : "No"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-1.5 py-0.5 rounded bg-gray-50">
                          <span className="text-gray-600">Center</span>
                          <span className={`font-bold ${!faceValidation.hasFace ? "text-gray-400" : faceValidation.isCentered ? "text-green-700" : "text-amber-600"}`}>
                            {!faceValidation.hasFace ? "-" : faceValidation.isCentered ? "OK" : "Adj"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-1.5 py-0.5 rounded bg-gray-50">
                          <span className="text-gray-600">Dist</span>
                          <span className={`font-bold ${!faceValidation.hasFace ? "text-gray-400" : faceValidation.isProperDistance ? "text-green-700" : "text-amber-600"}`}>
                            {!faceValidation.hasFace ? "-" : faceValidation.isProperDistance ? "OK" : "Adj"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-1.5 py-0.5 rounded bg-gray-50">
                          <span className="text-gray-600">Pose</span>
                          <span className={`font-bold ${!faceValidation.hasFace ? "text-gray-400" : faceValidation.isFacingForward ? "text-green-700" : "text-amber-600"}`}>
                            {!faceValidation.hasFace ? "-" : faceValidation.isFacingForward ? "OK" : "Adj"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-1.5 py-0.5 rounded bg-gray-50">
                          <span className="text-gray-600">Light</span>
                          <span className={`font-bold ${!faceValidation.hasFace ? "text-gray-400" : faceValidation.isGoodLighting ? "text-green-700" : "text-red-600"}`}>
                            {!faceValidation.hasFace ? "-" : faceValidation.isGoodLighting ? "OK" : "Low"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-1.5 py-0.5 rounded bg-gray-50">
                          <span className="text-gray-600">Sharp</span>
                          <span className={`font-bold ${!faceValidation.hasFace ? "text-gray-400" : faceValidation.isSharp ? "text-green-700" : "text-red-600"}`}>
                            {!faceValidation.hasFace ? "-" : faceValidation.isSharp ? "OK" : "Blur"}
                          </span>
                        </div>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => capturePhoto(true)}
                          className="flex-1 bg-teal-700 hover:bg-teal-800 text-white py-2 rounded-lg font-semibold transition flex items-center justify-center gap-1.5 text-xs cursor-pointer"
                        >
                          <Camera size={14} />
                          Take Snapshot
                        </button>
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="bg-gray-200 hover:bg-gray-300 text-gray-800 py-2 px-4 rounded-lg font-semibold transition text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : formData.profileImage ? (
                    <div className="flex-1 flex flex-col items-center justify-center gap-3.5">
                      <div className="relative rounded-xl overflow-hidden border border-gray-300 shadow-sm w-full max-w-[260px] bg-black">
                        <img
                          src={formData.profileImage}
                          alt="Captured Profile"
                          className="w-full object-cover max-h-[260px]"
                        />
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, profileImage: "" })}
                          className="absolute top-2 right-2 bg-red-600 hover:bg-red-700 text-white rounded-full p-1 shadow transition cursor-pointer"
                          title="Remove photo"
                        >
                          <X size={14} />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={startCamera}
                        className="bg-teal-700 hover:bg-teal-800 text-white px-5 py-2 rounded-lg font-semibold transition flex items-center gap-1.5 text-xs cursor-pointer"
                      >
                        <Camera size={14} />
                        Retake Photo
                      </button>
                    </div>
                  ) : (
                    <div className="flex-1 flex flex-col items-center justify-center border-2 border-dashed border-gray-300 rounded-xl bg-white p-6 text-center">
                      <div className="w-14 h-14 rounded-full bg-teal-50 border border-teal-100 flex items-center justify-center text-teal-700 mb-3">
                        <Camera size={26} />
                      </div>
                      <h4 className="text-sm font-semibold text-gray-900 mb-1.5">
                        Profile Verification Picture
                      </h4>
                      <p className="text-xs text-gray-500 max-w-xs mb-4">
                        Required for official examiner identification and coordinator approval.
                      </p>

                      <div className="flex flex-wrap gap-2.5 justify-center">
                        <button
                          type="button"
                          onClick={startCamera}
                          className="bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 rounded-lg text-xs font-semibold transition shadow-sm flex items-center gap-1.5 cursor-pointer"
                        >
                          <Camera size={15} />
                          Use Live Camera
                        </button>
                        <label className="bg-white hover:bg-gray-100 text-gray-700 px-4 py-2 rounded-lg text-xs font-semibold border border-gray-300 transition cursor-pointer flex items-center shadow-sm">
                          Upload Image
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={handleFileChange}
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Footer Declaration & Submit inside the White Card */}
            <div className="mt-5 pt-4 border-t border-gray-200 flex flex-col sm:flex-row items-center justify-between gap-3">
              <label className="flex items-center gap-2.5 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={declarationAccepted}
                  onChange={(e) => setDeclarationAccepted(e.target.checked)}
                  disabled={loading}
                  className="w-4 h-4 rounded border-gray-300 accent-teal-700 cursor-pointer flex-shrink-0"
                />
                <span>
                  <strong>Official Declaration:</strong> By submitting this application, you certify all information provided is accurate. Account activation requires verification by your University Coordinator.
                </span>
              </label>
              <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => navigate("/login")}
                  className="flex-1 sm:flex-initial bg-white hover:bg-gray-100 text-gray-700 font-semibold py-2.5 px-5 rounded-lg border border-gray-300 transition text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || !declarationAccepted}
                  className="flex-1 sm:flex-initial bg-teal-700 hover:bg-teal-800 disabled:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed text-white font-semibold py-2.5 px-6 rounded-lg transition shadow-sm flex items-center justify-center gap-2 text-xs cursor-pointer whitespace-nowrap"
                >
                  {loading ? (
                    <>
                      <Loader className="animate-spin" size={15} />
                      Submitting...
                    </>
                  ) : (
                    "Complete & Submit Registration"
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default Register;




