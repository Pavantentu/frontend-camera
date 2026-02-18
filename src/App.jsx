import React, { useState, useRef, useEffect, useCallback } from 'react';
import './App.css';

const App = () => {
  const [stream, setStream] = useState(null);
  const [capturedImage, setCapturedImage] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [borderStatus, setBorderStatus] = useState('waiting'); // waiting, detecting, success, error
  const [corners, setCorners] = useState([]);
  const [isValidDocument, setIsValidDocument] = useState(false);
  const [scanQuality, setScanQuality] = useState(0);
  const [autoCrop, setAutoCrop] = useState(true);
  const [showEdges, setShowEdges] = useState(true);
  const [filter, setFilter] = useState('none'); // none, magic, grayscale, bw
  const [showSettings, setShowSettings] = useState(false);
  const [ocrText, setOcrText] = useState('');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const overlayCanvasRef = useRef(null);
  const animationFrameRef = useRef(null);
  const fileInputRef = useRef(null);

  // Handle file upload from gallery
  const handleFileUpload = (event) => {
    const file = event.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setError('Please select an image file.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      setCapturedImage(e.target.result);
      setSuccess('Image uploaded from gallery.');
      setError('');
    };
    reader.onerror = () => setError('Failed to read file.');
    reader.readAsDataURL(file);
  };

  // Initialize camera
  const startCamera = useCallback(async () => {
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      });

      setStream(mediaStream);
      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }
      setError('');
      setBorderStatus('detecting');
    } catch (err) {
      setError('Unable to access camera. Please ensure camera permissions are granted.');
      console.error('Camera error:', err);
    }
  }, []);

  // Stop camera
  const stopCamera = useCallback(() => {
    if (stream) {
      stream.getTracks().forEach(track => track.stop());
      setStream(null);
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
  }, [stream]);

  // Detect document borders
  const detectDocumentBorders = useCallback(() => {
    if (!videoRef.current || !canvasRef.current || !overlayCanvasRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    const ctx = canvas.getContext('2d');
    const overlayCtx = overlayCanvas.getContext('2d');

    // Set canvas dimensions to match video
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    overlayCanvas.width = video.videoWidth;
    overlayCanvas.height = video.videoHeight;

    // Draw video frame to canvas
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Get image data for processing
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    // Simple edge detection using Sobel operator
    const grayData = new Uint8ClampedArray(canvas.width * canvas.height);

    // Convert to grayscale
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      grayData[i / 4] = gray;
    }

    // Find edges using gradient
    const edgeData = new Uint8ClampedArray(canvas.width * canvas.height);
    let maxGradient = 0;

    for (let y = 1; y < canvas.height - 1; y++) {
      for (let x = 1; x < canvas.width - 1; x++) {
        const idx = y * canvas.width + x;

        // Sobel operator
        const gx =
          grayData[(y - 1) * canvas.width + (x + 1)] -
          grayData[(y - 1) * canvas.width + (x - 1)] +
          2 * grayData[y * canvas.width + (x + 1)] -
          2 * grayData[y * canvas.width + (x - 1)] +
          grayData[(y + 1) * canvas.width + (x + 1)] -
          grayData[(y + 1) * canvas.width + (x - 1)];

        const gy =
          grayData[(y + 1) * canvas.width + (x - 1)] -
          grayData[(y - 1) * canvas.width + (x - 1)] +
          2 * grayData[(y + 1) * canvas.width + x] -
          2 * grayData[(y - 1) * canvas.width + x] +
          grayData[(y + 1) * canvas.width + (x + 1)] -
          grayData[(y - 1) * canvas.width + (x + 1)];

        const gradient = Math.sqrt(gx * gx + gy * gy);
        edgeData[idx] = gradient;
        maxGradient = Math.max(maxGradient, gradient);
      }
    }

    // Threshold edges
    const threshold = maxGradient * 0.3;
    const points = [];

    for (let y = 0; y < canvas.height; y += 5) {
      for (let x = 0; x < canvas.width; x += 5) {
        if (edgeData[y * canvas.width + x] > threshold) {
          points.push({ x, y });
        }
      }
    }

    // Find corners using convex hull approximation
    if (points.length > 10) {
      const hull = findConvexHull(points);
      if (hull.length === 4) {
        // Sort corners in clockwise order
        const sortedCorners = sortCornersClockwise(hull);
        setCorners(sortedCorners);

        // Draw corners on overlay
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

        if (showEdges) {
          overlayCtx.strokeStyle = '#00ff00';
          overlayCtx.lineWidth = 3;

          overlayCtx.beginPath();
          overlayCtx.moveTo(sortedCorners[0].x, sortedCorners[0].y);
          for (let i = 1; i < sortedCorners.length; i++) {
            overlayCtx.lineTo(sortedCorners[i].x, sortedCorners[i].y);
          }
          overlayCtx.closePath();
          overlayCtx.stroke();

          // Draw corner points
          sortedCorners.forEach(corner => {
            overlayCtx.fillStyle = '#ff0000';
            overlayCtx.beginPath();
            overlayCtx.arc(corner.x, corner.y, 5, 0, 2 * Math.PI);
            overlayCtx.fill();
          });
        }

        // Validate document
        validateDocument(sortedCorners, canvas.width, canvas.height);
        setBorderStatus('success');
      } else {
        setBorderStatus('error');
      }
    } else {
      setBorderStatus('detecting');
    }
  }, []);

  // Find convex hull (simplified version)
  const findConvexHull = (points) => {
    // Find the point with the lowest y (and leftmost if tie)
    let start = points[0];
    for (let i = 1; i < points.length; i++) {
      if (points[i].y < start.y || (points[i].y === start.y && points[i].x < start.x)) {
        start = points[i];
      }
    }

    // Sort points by polar angle with start point
    const sorted = points.filter(p => p !== start).sort((a, b) => {
      const angleA = Math.atan2(a.y - start.y, a.x - start.x);
      const angleB = Math.atan2(b.y - start.y, b.x - start.x);
      return angleA - angleB;
    });

    // Graham scan
    const hull = [start];
    for (const point of sorted) {
      while (hull.length >= 2) {
        const last = hull[hull.length - 1];
        const secondLast = hull[hull.length - 2];

        const cross = (last.x - secondLast.x) * (point.y - last.y) -
          (last.y - secondLast.y) * (point.x - last.x);

        if (cross <= 0) {
          hull.pop();
        } else {
          break;
        }
      }
      hull.push(point);
    }

    return hull;
  };

  // Sort corners clockwise
  const sortCornersClockwise = (corners) => {
    const center = corners.reduce((acc, corner) => ({
      x: acc.x + corner.x / corners.length,
      y: acc.y + corner.y / corners.length
    }), { x: 0, y: 0 });

    return corners.sort((a, b) => {
      const angleA = Math.atan2(a.y - center.y, a.x - center.x);
      const angleB = Math.atan2(b.y - center.y, b.x - center.x);
      return angleA - angleB;
    });
  };

  // Validate document
  const validateDocument = (corners, width, height) => {
    // 1. Check for basic detection
    if (corners.length === 0) {
      setError('Point camera at document');
      setIsValidDocument(false);
      return;
    }

    if (corners.length < 4) {
      setError('Align all four corners');
      setIsValidDocument(false);
      return;
    }

    if (corners.length > 4) {
      setError('Multiple objects detected. Ensure only one document is visible.');
      setIsValidDocument(false);
      return;
    }

    // 2. Check coverage/size
    const area = calculatePolygonArea(corners);
    const frameArea = width * height;
    const coverage = area / frameArea;

    setScanQuality(coverage * 100);

    if (coverage < 0.6) {
      setError('Move closer to document');
      setIsValidDocument(false);
      return;
    }

    if (coverage > 0.98) {
      setError('Too close. Move camera back.');
      setIsValidDocument(false);
      return;
    }

    // 3. Check skewness/angles
    const angles = calculateCornerAngles(corners);
    const isSkewed = angles.some(angle => angle < 65 || angle > 115);

    if (isSkewed) {
      setError('Document skewed. Hold camera parallel to paper.');
      setIsValidDocument(false);
      return;
    }

    // 4. Success state
    setError('');
    setIsValidDocument(true);
    setSuccess('Perfect! Tap to capture.');
  };

  // Calculate polygon area
  const calculatePolygonArea = (points) => {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const j = (i + 1) % points.length;
      area += points[i].x * points[j].y;
      area -= points[j].x * points[i].y;
    }
    return Math.abs(area / 2);
  };

  // Calculate corner angles
  const calculateCornerAngles = (corners) => {
    return corners.map((corner, i) => {
      const prev = corners[(i + 3) % 4];
      const next = corners[(i + 1) % 4];

      const v1 = { x: prev.x - corner.x, y: prev.y - corner.y };
      const v2 = { x: next.x - corner.x, y: next.y - corner.y };

      const dot = v1.x * v2.x + v1.y * v2.y;
      const mag1 = Math.sqrt(v1.x * v1.x + v1.y * v1.y);
      const mag2 = Math.sqrt(v2.x * v2.x + v2.y * v2.y);

      const angle = Math.acos(dot / (mag1 * mag2)) * 180 / Math.PI;
      return angle;
    });
  };

  // Capture image
  const captureImage = useCallback(() => {
    if (!videoRef.current || !canvasRef.current || !isValidDocument) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    ctx.drawImage(video, 0, 0);

    // Apply perspective correction if needed
    if (autoCrop && corners.length === 4) {
      const correctedCanvas = document.createElement('canvas');
      const correctedCtx = correctedCanvas.getContext('2d');

      // Calculate corrected dimensions
      const width = Math.max(
        distance(corners[0], corners[1]),
        distance(corners[2], corners[3])
      );
      const height = Math.max(
        distance(corners[1], corners[2]),
        distance(corners[3], corners[0])
      );

      correctedCanvas.width = width;
      correctedCanvas.height = height;

      // Apply perspective transform
      // This is a simplified version - for production, use a proper perspective transform library
      correctedCtx.drawImage(canvas, 0, 0, width, height);

      setCapturedImage(correctedCanvas.toDataURL('image/jpeg', 0.95));
    } else {
      setCapturedImage(canvas.toDataURL('image/jpeg', 0.95));
    }

    stopCamera();
    setSuccess('Document captured successfully!');
  }, [corners, isValidDocument, stopCamera, autoCrop]);

  // Apply image filters
  const applyFilter = useCallback((imageData, filterType) => {
    const data = imageData.data;
    const len = data.length;

    if (filterType === 'grayscale') {
      for (let i = 0; i < len; i += 4) {
        const avg = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        data[i] = data[i + 1] = data[i + 2] = avg;
      }
    } else if (filterType === 'bw') {
      for (let i = 0; i < len; i += 4) {
        const avg = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const val = avg > 128 ? 255 : 0;
        data[i] = data[i + 1] = data[i + 2] = val;
      }
    } else if (filterType === 'magic') {
      // Simple Contrast/Brightness enhancement
      const contrast = 1.2;
      const brightness = 10;
      for (let i = 0; i < len; i += 4) {
        data[i] = Math.min(255, Math.max(0, (data[i] - 128) * contrast + 128 + brightness));
        data[i + 1] = Math.min(255, Math.max(0, (data[i + 1] - 128) * contrast + 128 + brightness));
        data[i + 2] = Math.min(255, Math.max(0, (data[i + 2] - 128) * contrast + 128 + brightness));
      }
    }
    return imageData;
  }, []);

  // Update effect to re-process image when filter changes
  useEffect(() => {
    if (!capturedImage) return;

    // We would ideally re-process the raw capture, but for now we apply to current preview
    // In a full implementation, we'd store the 'raw' capture and switch filters on the fly
  }, [filter, capturedImage]);

  // Handle upload and processing
  const handleUpload = async () => {
    if (!capturedImage) return;

    setProcessing(true);
    setError('');
    setSuccess('');

    try {
      // If a filter is applied (other than 'none'), we need to re-process the image data
      let finalImageData = capturedImage;

      if (filter !== 'none') {
        const img = new Image();
        img.src = capturedImage;
        await new Promise(resolve => img.onload = resolve);

        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);

        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const filteredData = applyFilter(imageData, filter);
        ctx.putImageData(filteredData, 0, 0);

        finalImageData = canvas.toDataURL('image/jpeg', 0.95);
      }

      const response = await fetch('http://localhost:5000/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          image: finalImageData
        }),
      });

      const data = await response.json();

      if (response.ok) {
        setSuccess('Document saved successfully!');
        if (data.text) {
          setOcrText(data.text);
        } else {
          // Small delay then go back to start only if NO OCR text
          setTimeout(() => {
            setCapturedImage(null);
            setSuccess('');
            startCamera();
          }, 2000);
        }
      } else {
        setError(data.error || 'Failed to process document');
      }
    } catch (err) {
      setError('Connection error. Is the backend server running?');
    } finally {
      setProcessing(false);
    }
  };

  // Calculate distance between two points
  const distance = (p1, p2) => {
    return Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
  };

  // Animation loop for border detection
  useEffect(() => {
    if (stream && borderStatus === 'detecting') {
      const detectLoop = () => {
        detectDocumentBorders();
        animationFrameRef.current = requestAnimationFrame(detectLoop);
      };
      detectLoop();
    }

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [stream, borderStatus, detectDocumentBorders]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  return (
    <div className="app">
      <header className={`app-header ${stream ? 'scanning' : ''}`}>
        <h1>Document Scanner</h1>
        {!stream && <p>Ultra-fast document borders detection</p>}
      </header>

      <main className="main-content">
        {!stream && !capturedImage && (
          <div className="start-screen">
            <button onClick={startCamera} className="btn btn-primary">
              <span className="icon">📷</span>
              Start Scanning
            </button>

            <button
              onClick={() => fileInputRef.current.click()}
              className="btn-full btn-secondary-full"
              style={{ marginTop: '20px', backgroundColor: 'var(--surface-color)', padding: '16px 24px', borderRadius: '50px' }}
            >
              <span style={{ marginRight: '10px' }}>📁</span>
              Upload from Gallery
            </button>

            <input
              type="file"
              ref={fileInputRef}
              style={{ display: 'none' }}
              accept="image/*"
              onChange={handleFileUpload}
            />

            <p className="info-text">
              Hold the camera steady or upload a clear photo/screenshot.
            </p>
          </div>
        )}

        {stream && (
          <div className="scanner-container">
            <div className="video-wrapper">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                className="video-preview"
              />
              <canvas
                ref={overlayCanvasRef}
                className="overlay-canvas"
              />
              <canvas
                ref={canvasRef}
                style={{ display: 'none' }}
              />

              <div className="scanning-line"></div>

              <div className="status-overlay">
                {borderStatus === 'detecting' && !error && (
                  <div className="status-message">
                    <div className="spinner"></div>
                    <span>Searching for document...</span>
                  </div>
                )}
                {error && (
                  <div className="status-message error">
                    <span>⚠ {error}</span>
                  </div>
                )}
                {borderStatus === 'success' && isValidDocument && (
                  <div className="status-message success">
                    <span>✓ Optimized Alignment</span>
                  </div>
                )}
              </div>

              {scanQuality > 0 && (
                <div className="quality-indicator">
                  Coverage: {Math.round(scanQuality)}%
                </div>
              )}
            </div>

            <div className="controls">
              <button
                onClick={stopCamera}
                className="btn-icon"
              >
                ✕
              </button>

              <button
                onClick={captureImage}
                className="btn-shutter"
                disabled={!isValidDocument}
                title={isValidDocument ? 'Capture' : 'Align document'}
              />

              <button
                className="btn-icon"
                onClick={() => setShowSettings(!showSettings)}
              >
                ⚙
              </button>
            </div>

            {showSettings && (
              <div className="settings-panel">
                <div className="settings-header">
                  <h3>Scanner Settings</h3>
                  <button onClick={() => setShowSettings(false)}>✕</button>
                </div>
                <div className="setting-item">
                  <span>Auto Crop (Perspective)</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={autoCrop}
                      onChange={() => setAutoCrop(!autoCrop)}
                    />
                    <span className="slider"></span>
                  </label>
                </div>
                <div className="setting-item">
                  <span>Show Edge Detection</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={showEdges}
                      onChange={() => setShowEdges(!showEdges)}
                    />
                    <span className="slider"></span>
                  </label>
                </div>
              </div>
            )}

            {error && (
              <div className="error-toast">
                {error}
              </div>
            )}
          </div>
        )}

        {capturedImage && (
          <div className="result-container">
            <div className="result-header">
              <button onClick={() => { setCapturedImage(null); startCamera(); }} className="btn-icon">
                ←
              </button>
              <h3>Review Scan</h3>
              <div className="btn-icon" style={{ opacity: 0 }}></div>
            </div>

            {processing && (
              <div className="status-overlay" style={{ top: '100px' }}>
                <div className="status-message">
                  <div className="spinner"></div>
                  <span>Saving document...</span>
                </div>
              </div>
            )}

            <div className="scanned-image-wrapper">
              <img
                src={capturedImage}
                alt="Scanned document"
                className="scanned-image"
                style={{
                  filter: filter === 'grayscale' ? 'grayscale(100%)' :
                    filter === 'bw' ? 'contrast(200%) grayscale(100%) brightness(1.2)' :
                      filter === 'magic' ? 'contrast(1.4) brightness(1.1)' : 'none'
                }}
              />
            </div>

            <div className="filter-options">
              <button
                onClick={() => setFilter('none')}
                className={filter === 'none' ? 'active' : ''}
              >
                Original
              </button>
              <button
                onClick={() => setFilter('magic')}
                className={filter === 'magic' ? 'active' : ''}
              >
                Magic
              </button>
              <button
                onClick={() => setFilter('grayscale')}
                className={filter === 'grayscale' ? 'active' : ''}
              >
                B&W
              </button>
              <button
                onClick={() => setFilter('bw')}
                className={filter === 'bw' ? 'active' : ''}
              >
                Scan
              </button>
            </div>

            {ocrText && (
              <div className="ocr-result">
                <div className="ocr-header">
                  <span>Extracted Text</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(ocrText);
                      setSuccess('Copied to clipboard!');
                      setTimeout(() => setSuccess(''), 2000);
                    }}
                    className="btn-text"
                  >
                    Copy
                  </button>
                </div>
                <textarea
                  value={ocrText}
                  onChange={(e) => setOcrText(e.target.value)}
                  className="ocr-textarea"
                />
              </div>
            )}

            <div className="result-actions">
              <button
                onClick={() => handleUpload(filter)}
                className="btn-full btn-primary-full"
                disabled={processing}
              >
                {processing ? 'Saving...' : 'Save Document'}
              </button>

              <button
                onClick={() => {
                  const link = document.createElement('a');
                  link.download = `scan_${Date.now()}.jpg`;
                  link.href = capturedImage;
                  link.click();
                }}
                className="btn-full btn-secondary-full"
                disabled={processing}
              >
                Download to Gallery
              </button>

              <button
                onClick={() => {
                  setCapturedImage(null);
                  setCorners([]); // Reset corners
                  setIsValidDocument(false);
                  setOcrText(''); // Reset OCR
                  startCamera();
                  setSuccess('');
                  setError('');
                }}
                className="btn-full btn-secondary-full"
                style={{ color: '#ff3b30' }}
                disabled={processing}
              >
                Retake
              </button>
            </div>

            {success && (
              <div className="status-overlay" style={{ top: '80%' }}>
                <div className="status-message success">
                  {success}
                </div>
              </div>
            )}

            {(error && !stream) && (
              <div className="error-toast">
                {error}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
