(() => {
  'use strict';

  const SCALES = [
    1.0, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6,
    0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2
  ];
  const EXTRA_FALLBACK_SCALES = [0.15, 0.1, 0.05];
  const MIN_QUALITY = 0.45;
  const MAX_QUALITY = 0.92;
  const FALLBACK_MIN_QUALITY = 0.25;
  const BINARY_SEARCH_STEPS = 8;

  const SUPPORTED_MIME_TYPES = new Set([
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/bmp'
  ]);
  const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp|bmp)$/i;

  function isSupportedImageFile(file) {
    if (!file) return false;
    if (file.type && SUPPORTED_MIME_TYPES.has(file.type.toLowerCase())) {
      return true;
    }
    return typeof file.name === 'string' && SUPPORTED_EXT_RE.test(file.name);
  }

  function clampTargetKB(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 150;
    return Math.min(5000, Math.max(20, Math.round(num)));
  }

  function getMaxBytes(targetKB) {
    return Math.floor(clampTargetKB(targetKB) * 985);
  }

  function normalizeRotation(deg) {
    const n = Number(deg) || 0;
    return ((Math.round(n / 90) * 90) % 360 + 360) % 360;
  }

  function buildOutputFileName(originalName) {
    const fallback = 'image';
    const raw = (originalName || fallback).trim() || fallback;
    const stripped = raw.replace(/\.[^/.]+$/, '');
    const safeBase = (stripped || fallback).replace(/[\\/:*?"<>|]/g, '_');
    return `${safeBase}_compressed.jpg`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) {
      return `${kb.toFixed(1)} KB`;
    }
    return `${(kb / 1024).toFixed(2)} MB`;
  }

  function formatExactBytes(bytes) {
    return `${Number(bytes || 0).toLocaleString('zh-CN')} B`;
  }

  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('无法解码图片，请确认文件未损坏且为 JPG/PNG/WebP/BMP 格式'));
      };
      img.src = objectUrl;
    });
  }

  function canvasToJpegBlob(canvas, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Canvas 导出 JPEG 失败'));
            return;
          }
          resolve(blob);
        },
        'image/jpeg',
        quality
      );
    });
  }

  function drawToCanvas(canvas, image, targetWidth, targetHeight, rotation) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const rot = normalizeRotation(rotation);
    const isRotated90 = rot === 90 || rot === 270;

    ctx.translate(targetWidth / 2, targetHeight / 2);
    if (rot !== 0) {
      ctx.rotate((rot * Math.PI) / 180);
    }

    if (isRotated90) {
      ctx.drawImage(
        image,
        -targetHeight / 2,
        -targetWidth / 2,
        targetHeight,
        targetWidth
      );
    } else {
      ctx.drawImage(
        image,
        -targetWidth / 2,
        -targetHeight / 2,
        targetWidth,
        targetHeight
      );
    }
    ctx.restore();
  }

  async function searchQualityOnCanvas(canvas, maxBytes, minQ, maxQ) {
    const highBlob = await canvasToJpegBlob(canvas, maxQ);
    if (highBlob.size <= maxBytes) {
      return { blob: highBlob, quality: maxQ, metTarget: true };
    }

    const lowBlob = await canvasToJpegBlob(canvas, minQ);
    if (lowBlob.size > maxBytes) {
      return { blob: lowBlob, quality: minQ, metTarget: false };
    }

    let low = minQ;
    let high = maxQ;
    let bestBlob = lowBlob;
    let bestQuality = minQ;

    for (let i = 0; i < BINARY_SEARCH_STEPS; i++) {
      const mid = (low + high) / 2;
      const midBlob = await canvasToJpegBlob(canvas, mid);
      if (midBlob.size <= maxBytes) {
        bestBlob = midBlob;
        bestQuality = mid;
        low = mid;
      } else {
        high = mid;
      }
    }

    return { blob: bestBlob, quality: bestQuality, metTarget: true };
  }

  /**
   * Compress an HTMLImageElement with a clarity-first strategy:
   * Iterate scales from 100% downward; at each scale, binary search JPEG quality
   * in [0.45, 0.92]. Fall back to [0.25, 0.45] only for extreme small targets.
   */
  async function compressImageElement(image, options = {}) {
    const targetKB = clampTargetKB(options.targetKB ?? 150);
    const maxBytes = getMaxBytes(targetKB);
    const rotation = normalizeRotation(options.rotation ?? 0);

    const origWidth = image.naturalWidth || image.width;
    const origHeight = image.naturalHeight || image.height;
    const isRotated90 = rotation === 90 || rotation === 270;
    const baseWidth = isRotated90 ? origHeight : origWidth;
    const baseHeight = isRotated90 ? origWidth : origHeight;

    const canvas = document.createElement('canvas');
    let lastAttempt = null;

    // Pass 1: Primary quality range [0.45, 0.92] across standard scale ladder
    for (const scale of SCALES) {
      const w = Math.max(1, Math.round(baseWidth * scale));
      const h = Math.max(1, Math.round(baseHeight * scale));
      drawToCanvas(canvas, image, w, h, rotation);

      const attempt = await searchQualityOnCanvas(
        canvas,
        maxBytes,
        MIN_QUALITY,
        MAX_QUALITY
      );
      lastAttempt = {
        ...attempt,
        width: w,
        height: h,
        scale,
        originalWidth: origWidth,
        originalHeight: origHeight,
        rotatedBaseWidth: baseWidth,
        rotatedBaseHeight: baseHeight,
        rotation,
        targetKB,
        maxBytes
      };

      if (attempt.metTarget) {
        return lastAttempt;
      }
    }

    // Pass 2: Fallback quality range [0.25, 0.45] starting at smallest standard scale (0.2)
    // and shrinking further only if needed for extreme dimensions / tiny KB targets.
    const fallbackScales = [SCALES[SCALES.length - 1], ...EXTRA_FALLBACK_SCALES];
    for (const scale of fallbackScales) {
      const w = Math.max(1, Math.round(baseWidth * scale));
      const h = Math.max(1, Math.round(baseHeight * scale));
      drawToCanvas(canvas, image, w, h, rotation);

      const attempt = await searchQualityOnCanvas(
        canvas,
        maxBytes,
        FALLBACK_MIN_QUALITY,
        MIN_QUALITY
      );
      lastAttempt = {
        ...attempt,
        width: w,
        height: h,
        scale,
        originalWidth: origWidth,
        originalHeight: origHeight,
        rotatedBaseWidth: baseWidth,
        rotatedBaseHeight: baseHeight,
        rotation,
        targetKB,
        maxBytes
      };

      if (attempt.metTarget) {
        return lastAttempt;
      }
    }

    return lastAttempt;
  }

  window.ImageCompressor = {
    SCALES,
    MIN_QUALITY,
    MAX_QUALITY,
    FALLBACK_MIN_QUALITY,
    isSupportedImageFile,
    clampTargetKB,
    getMaxBytes,
    normalizeRotation,
    buildOutputFileName,
    formatBytes,
    formatExactBytes,
    loadImageFromBlob,
    compressImageElement
  };
})();
