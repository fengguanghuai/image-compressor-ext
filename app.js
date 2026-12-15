(() => {
  'use strict';

  const {
    isSupportedImageFile,
    clampTargetKB,
    getMaxBytes,
    normalizeRotation,
    buildOutputFileName,
    formatBytes,
    formatExactBytes,
    loadImageFromBlob,
    compressImageElement
  } = window.ImageCompressor;

  const targetKbInput = document.getElementById('targetKbInput');
  const byteBudgetHint = document.getElementById('byteBudgetHint');
  const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));
  const recompressAllBtn = document.getElementById('recompressAllBtn');
  const downloadAllBtn = document.getElementById('downloadAllBtn');
  const clearAllBtn = document.getElementById('clearAllBtn');
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  const dragOverlay = document.getElementById('dragOverlay');
  const summaryBar = document.getElementById('summaryBar');
  const summaryText = document.getElementById('summaryText');
  const imageList = document.getElementById('imageList');
  const pwaGuide = document.getElementById('pwaGuide');
  const toastEl = document.getElementById('toast');

  // Preview modal elements
  const previewModal = document.getElementById('previewModal');
  const modalBackdrop = document.getElementById('modalBackdrop');
  const modalTitle = document.getElementById('modalTitle');
  const modalMeta = document.getElementById('modalMeta');
  const modalBody = document.getElementById('modalBody');
  const modalImage = document.getElementById('modalImage');
  const modalZoomBtn = document.getElementById('modalZoomBtn');
  const modalRotateBtn = document.getElementById('modalRotateBtn');
  const modalDownloadBtn = document.getElementById('modalDownloadBtn');
  const modalCloseBtn = document.getElementById('modalCloseBtn');

  let targetKB = 150;
  let idCounter = 0;
  let toastTimer = null;
  let dragDepth = 0;
  let previewItemId = null;
  let isActualZoom = false;
  let isDownloadingAll = false;

  /** @type {Array<object>} */
  const items = [];

  function isMobileDevice() {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod|Android/i.test(ua)) return true;
    return Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  function isStandaloneMode() {
    return Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
        window.navigator.standalone === true
    );
  }

  function canShareFiles(files) {
    if (
      typeof navigator.share !== 'function' ||
      typeof navigator.canShare !== 'function' ||
      !files ||
      files.length === 0
    ) {
      return false;
    }
    try {
      return navigator.canShare({ files });
    } catch {
      return false;
    }
  }

  function supportsFileShare() {
    try {
      const probe = new File([new Uint8Array([0xff, 0xd8])], 'probe.jpg', {
        type: 'image/jpeg'
      });
      return canShareFiles([probe]);
    } catch {
      return false;
    }
  }

  const preferShareSave = isMobileDevice() && supportsFileShare();

  function createOutputFile(item) {
    return new File([item.result.blob], buildOutputFileName(item.name), {
      type: 'image/jpeg'
    });
  }

  function setupEnvironmentUI() {
    downloadAllBtn.textContent = preferShareSave ? '批量保存到相册' : '下载全部';
    modalDownloadBtn.textContent = preferShareSave ? '保存 / 分享' : '下载';

    const isWeb = location.protocol === 'https:' || location.protocol === 'http:';
    if (pwaGuide && isWeb && !isStandaloneMode()) {
      pwaGuide.classList.remove('hidden');
      const details = pwaGuide.querySelector('details');
      const chevron = pwaGuide.querySelector('.pwa-guide-chevron');
      if (details && chevron) {
        details.addEventListener('toggle', () => {
          chevron.textContent = details.open ? '收起' : '展开';
        });
      }
    }
  }

  function registerServiceWorker() {
    if (
      (location.protocol === 'https:' || location.protocol === 'http:') &&
      'serviceWorker' in navigator
    ) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 2600);
  }

  function updateTargetUI(kb) {
    targetKB = clampTargetKB(kb);
    targetKbInput.value = String(targetKB);
    byteBudgetHint.textContent = `严格 ≤ ${formatExactBytes(getMaxBytes(targetKB))}`;

    for (const btn of presetBtns) {
      const btnKb = Number(btn.dataset.kb);
      btn.classList.toggle('active', btnKb === targetKB);
    }
  }

  function formatPasteFileName(mimeType) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_` +
      `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const ext = mimeType && mimeType.includes('jpeg') ? 'jpg' : 'png';
    return `clipboard_${stamp}.${ext}`;
  }

  function revokeItemUrl(item) {
    if (item && item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
      item.previewUrl = null;
    }
  }

  function updateControlsAndSummary() {
    const total = items.length;
    const doneItems = items.filter((it) => it.status === 'done' && it.result);
    const compressingCount = items.filter((it) => it.status === 'compressing').length;

    recompressAllBtn.disabled = total === 0 || compressingCount > 0;
    downloadAllBtn.disabled = doneItems.length === 0 || isDownloadingAll;
    clearAllBtn.disabled = total === 0;

    if (total === 0) {
      summaryBar.classList.add('hidden');
      return;
    }

    const metCount = doneItems.filter((it) => it.result.metTarget).length;
    const origTotal = doneItems.reduce((sum, it) => sum + it.originalSize, 0);
    const outTotal = doneItems.reduce((sum, it) => sum + it.result.blob.size, 0);
    const ratio = origTotal > 0 ? Math.round(((origTotal - outTotal) / origTotal) * 100) : 0;

    let text = `共 ${total} 张图片`;
    if (compressingCount > 0) {
      text += ` · ${compressingCount} 张处理中`;
    } else {
      text += ` · ${metCount}/${doneItems.length} 张达标`;
      if (doneItems.length > 0) {
        const diffLabel = ratio >= 0 ? `节省 ${ratio}%` : `增加 ${Math.abs(ratio)}%`;
        text += ` · 总体积 ${formatBytes(origTotal)} → ${formatBytes(outTotal)}（${diffLabel}）`;
      }
    }

    summaryText.textContent = text;
    summaryBar.classList.remove('hidden');
  }

  function createCardElement(item) {
    const card = document.createElement('article');
    card.className = 'image-card';
    card.dataset.id = item.id;

    // Thumbnail area
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'card-thumb-wrap';
    thumbWrap.title = '点击查看大图预览';

    const img = document.createElement('img');
    img.className = 'card-thumb';
    img.alt = item.name;
    if (item.previewUrl) {
      img.src = item.previewUrl;
    }
    thumbWrap.appendChild(img);

    if (item.status === 'done' && item.previewUrl) {
      const overlay = document.createElement('div');
      overlay.className = 'card-thumb-overlay';
      overlay.textContent = '点击查看大图';
      thumbWrap.appendChild(overlay);
      thumbWrap.addEventListener('click', () => openPreview(item.id));
    } else if (item.status === 'compressing') {
      const mask = document.createElement('div');
      mask.className = 'card-loading-mask';
      const spinner = document.createElement('div');
      spinner.className = 'spinner';
      const label = document.createElement('span');
      label.textContent = '正在本地压缩...';
      mask.appendChild(spinner);
      mask.appendChild(label);
      thumbWrap.appendChild(mask);
    }

    card.appendChild(thumbWrap);

    // Body
    const body = document.createElement('div');
    body.className = 'card-body';

    const head = document.createElement('div');
    head.className = 'card-head';

    const filenameEl = document.createElement('h3');
    filenameEl.className = 'card-filename';
    filenameEl.textContent = item.rotation ? `${item.name}（旋转 ${item.rotation}°）` : item.name;
    filenameEl.title = item.name;
    head.appendChild(filenameEl);

    const pill = document.createElement('span');
    pill.className = 'status-pill';
    if (item.status === 'compressing') {
      pill.classList.add('working');
      pill.textContent = '压缩中';
    } else if (item.status === 'error') {
      pill.classList.add('error');
      pill.textContent = '失败';
    } else if (item.result && item.result.metTarget) {
      pill.classList.add('ok');
      pill.textContent = '已达标';
    } else {
      pill.classList.add('warn');
      pill.textContent = '未达标';
    }
    head.appendChild(pill);
    body.appendChild(head);

    if (item.status === 'error') {
      const errBox = document.createElement('div');
      errBox.className = 'card-error';
      errBox.textContent = item.errorMessage || '处理失败';
      body.appendChild(errBox);
    } else {
      const metrics = document.createElement('div');
      metrics.className = 'metrics';

      // Size row
      const sizeRow = document.createElement('div');
      sizeRow.className = 'metric-row';
      const sizeLabel = document.createElement('span');
      sizeLabel.className = 'metric-label';
      sizeLabel.textContent = '文件体积';

      const sizeVal = document.createElement('div');
      sizeVal.className = 'metric-value';
      if (item.result) {
        const outBytes = item.result.blob.size;
        const origSpan = document.createTextNode(`${formatBytes(item.originalSize)} → `);
        const outSpan = document.createElement('span');
        outSpan.className = item.result.metTarget ? 'strong-ok' : 'strong-warn';
        outSpan.textContent = formatBytes(outBytes);

        const sub = document.createElement('span');
        sub.className = 'metric-sub';
        sub.textContent = `${formatExactBytes(item.originalSize)} → ${formatExactBytes(outBytes)}`;

        sizeVal.appendChild(origSpan);
        sizeVal.appendChild(outSpan);
        sizeVal.appendChild(sub);
      } else {
        sizeVal.textContent = `${formatBytes(item.originalSize)} (${formatExactBytes(item.originalSize)})`;
      }
      sizeRow.appendChild(sizeLabel);
      sizeRow.appendChild(sizeVal);
      metrics.appendChild(sizeRow);

      // Dimensions row
      const dimRow = document.createElement('div');
      dimRow.className = 'metric-row';
      const dimLabel = document.createElement('span');
      dimLabel.className = 'metric-label';
      dimLabel.textContent = '图片尺寸';

      const dimVal = document.createElement('div');
      dimVal.className = 'metric-value';
      if (item.result) {
        dimVal.textContent =
          `${item.result.originalWidth} × ${item.result.originalHeight} → ` +
          `${item.result.width} × ${item.result.height}`;

        const sub = document.createElement('span');
        sub.className = 'metric-sub';
        const scalePct = Math.round(item.result.scale * 100);
        const qualityPct = Math.round(item.result.quality * 100);
        sub.textContent = `缩放 ${scalePct}% · 画质 ${qualityPct}% · 目标 ≤ ${item.result.targetKB} KB`;
        dimVal.appendChild(sub);
      } else if (item.originalWidth && item.originalHeight) {
        dimVal.textContent = `${item.originalWidth} × ${item.originalHeight}`;
      } else {
        dimVal.textContent = '读取中...';
      }
      dimRow.appendChild(dimLabel);
      dimRow.appendChild(dimVal);
      metrics.appendChild(dimRow);

      body.appendChild(metrics);
    }

    // Actions
    const actions = document.createElement('div');
    actions.className = 'card-actions';

    const rotateBtn = document.createElement('button');
    rotateBtn.type = 'button';
    rotateBtn.className = 'btn btn-secondary btn-sm';
    rotateBtn.textContent = '旋转 90°';
    rotateBtn.disabled = item.status === 'compressing' || !item.imageElement;
    rotateBtn.addEventListener('click', () => rotateItem(item.id));

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'btn btn-primary btn-sm';
    downloadBtn.textContent = preferShareSave ? '保存 / 分享' : '下载';
    downloadBtn.disabled = item.status !== 'done' || !item.result;
    downloadBtn.addEventListener('click', () => saveOrDownloadItem(item));

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn btn-ghost-danger btn-sm btn-remove';
    removeBtn.textContent = '移除';
    removeBtn.addEventListener('click', () => removeItem(item.id));

    actions.appendChild(rotateBtn);
    actions.appendChild(downloadBtn);
    actions.appendChild(removeBtn);
    body.appendChild(actions);

    card.appendChild(body);
    return card;
  }

  function renderCard(item) {
    const existing = imageList.querySelector(`[data-id="${item.id}"]`);
    const nextCard = createCardElement(item);
    if (existing) {
      existing.replaceWith(nextCard);
    } else {
      imageList.appendChild(nextCard);
    }
    updateControlsAndSummary();

    if (previewItemId === item.id) {
      syncPreviewModal();
    }
  }

  async function compressItem(item) {
    const currentRun = ++item.runId;
    item.status = 'compressing';
    item.errorMessage = null;
    renderCard(item);

    try {
      if (!item.imageElement) {
        const img = await loadImageFromBlob(item.file);
        if (item.runId !== currentRun) return;
        item.imageElement = img;
        item.originalWidth = img.naturalWidth;
        item.originalHeight = img.naturalHeight;
      }

      const result = await compressImageElement(item.imageElement, {
        targetKB,
        rotation: item.rotation
      });

      if (item.runId !== currentRun) return;

      revokeItemUrl(item);
      item.result = result;
      item.previewUrl = URL.createObjectURL(result.blob);
      item.status = 'done';
      renderCard(item);
    } catch (err) {
      if (item.runId !== currentRun) return;
      item.status = 'error';
      item.errorMessage = err instanceof Error ? err.message : '图片压缩失败';
      renderCard(item);
    }
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const validFiles = [];
    let skipped = 0;

    for (const file of files) {
      if (isSupportedImageFile(file)) {
        validFiles.push(file);
      } else {
        skipped++;
      }
    }

    if (skipped > 0) {
      showToast(`已跳过 ${skipped} 个不支持的文件（仅支持 JPG / PNG / WebP / BMP）`);
    }

    if (validFiles.length === 0) return;

    // Ensure targetKB reflects latest input before starting compression
    updateTargetUI(targetKbInput.value);

    const newItems = validFiles.map((file) => ({
      id: `img_${++idCounter}`,
      file,
      name: file.name || formatPasteFileName(file.type),
      originalSize: file.size,
      originalWidth: 0,
      originalHeight: 0,
      imageElement: null,
      rotation: 0,
      status: 'compressing',
      errorMessage: null,
      result: null,
      previewUrl: null,
      runId: 0
    }));

    for (const item of newItems) {
      items.push(item);
      renderCard(item);
    }

    // Process sequentially to keep browser UI responsive on large batches
    for (const item of newItems) {
      if (!items.includes(item)) continue;
      await compressItem(item);
    }
  }

  function rotateItem(itemId) {
    const item = items.find((it) => it.id === itemId);
    if (!item || !item.imageElement) return;
    item.rotation = normalizeRotation(item.rotation + 90);
    compressItem(item);
  }

  function downloadItem(item) {
    if (!item || !item.result || !item.previewUrl) return;
    const link = document.createElement('a');
    link.href = item.previewUrl;
    link.download = buildOutputFileName(item.name);
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function saveOrDownloadItem(item) {
    if (!item || !item.result || !item.previewUrl) return;
    if (preferShareSave) {
      const file = createOutputFile(item);
      if (canShareFiles([file])) {
        try {
          await navigator.share({
            files: [file],
            title: file.name
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
    }
    downloadItem(item);
  }

  async function downloadAll() {
    const readyItems = items.filter((it) => it.status === 'done' && it.result && it.previewUrl);
    if (readyItems.length === 0 || isDownloadingAll) return;

    if (preferShareSave) {
      const files = readyItems.map(createOutputFile);
      if (canShareFiles(files)) {
        isDownloadingAll = true;
        updateControlsAndSummary();
        try {
          await navigator.share({
            files,
            title: `压缩图片（共 ${files.length} 张）`
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        } finally {
          isDownloadingAll = false;
          updateControlsAndSummary();
        }
      }
    }

    isDownloadingAll = true;
    updateControlsAndSummary();
    showToast(`开始下载 ${readyItems.length} 张压缩后的图片...`);

    try {
      for (let i = 0; i < readyItems.length; i++) {
        downloadItem(readyItems[i]);
        if (i < readyItems.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, 180));
        }
      }
    } finally {
      isDownloadingAll = false;
      updateControlsAndSummary();
    }
  }

  function removeItem(itemId) {
    const idx = items.findIndex((it) => it.id === itemId);
    if (idx === -1) return;
    const [removed] = items.splice(idx, 1);
    removed.runId++;
    revokeItemUrl(removed);

    const cardEl = imageList.querySelector(`[data-id="${itemId}"]`);
    if (cardEl) cardEl.remove();

    if (previewItemId === itemId) {
      closePreview();
    }
    updateControlsAndSummary();
  }

  function clearAll() {
    for (const item of items) {
      item.runId++;
      revokeItemUrl(item);
    }
    items.length = 0;
    imageList.replaceChildren();
    closePreview();
    updateControlsAndSummary();
  }

  async function recompressAll() {
    if (items.length === 0) return;
    updateTargetUI(targetKbInput.value);
    showToast(`正在按 ${targetKB} KB 上限重压全部图片...`);

    const snapshot = [...items];
    for (const item of snapshot) {
      if (!items.includes(item)) continue;
      await compressItem(item);
    }
  }

  // Preview Modal
  function setModalZoom(actual) {
    isActualZoom = Boolean(actual);
    modalImage.classList.toggle('actual', isActualZoom);
    modalImage.classList.toggle('fit', !isActualZoom);
    modalBody.classList.toggle('actual-size', isActualZoom);
    modalZoomBtn.textContent = isActualZoom ? '适应窗口' : '1:1 原图查看';
  }

  function syncPreviewModal() {
    const item = items.find((it) => it.id === previewItemId);
    if (!item) {
      closePreview();
      return;
    }

    modalTitle.textContent = item.rotation ? `${item.name}（旋转 ${item.rotation}°）` : item.name;
    if (item.status === 'compressing') {
      modalMeta.textContent = '正在重新压缩...';
      modalRotateBtn.disabled = true;
      modalDownloadBtn.disabled = true;
    } else if (item.result && item.previewUrl) {
      const outBytes = item.result.blob.size;
      const statusText = item.result.metTarget ? '已达标' : '未达标';
      modalMeta.textContent =
        `${formatBytes(outBytes)}（${formatExactBytes(outBytes)}，${statusText}） · ` +
        `${item.result.width} × ${item.result.height} · ` +
        `缩放 ${Math.round(item.result.scale * 100)}% · 画质 ${Math.round(item.result.quality * 100)}%`;
      modalImage.src = item.previewUrl;
      modalRotateBtn.disabled = false;
      modalDownloadBtn.disabled = false;
    }
  }

  function openPreview(itemId) {
    const item = items.find((it) => it.id === itemId);
    if (!item || !item.previewUrl) return;
    previewItemId = itemId;
    setModalZoom(false);
    syncPreviewModal();
    previewModal.classList.remove('hidden');
  }

  function closePreview() {
    previewItemId = null;
    previewModal.classList.add('hidden');
    modalImage.removeAttribute('src');
  }

  // Event bindings
  targetKbInput.addEventListener('input', () => {
    const raw = Number(targetKbInput.value);
    if (Number.isFinite(raw) && raw > 0) {
      const clamped = clampTargetKB(raw);
      byteBudgetHint.textContent = `严格 ≤ ${formatExactBytes(getMaxBytes(clamped))}`;
      for (const btn of presetBtns) {
        btn.classList.toggle('active', Number(btn.dataset.kb) === raw);
      }
    }
  });

  targetKbInput.addEventListener('blur', () => {
    updateTargetUI(targetKbInput.value);
  });

  targetKbInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      updateTargetUI(targetKbInput.value);
      if (items.length > 0) {
        recompressAll();
      }
    }
  });

  for (const btn of presetBtns) {
    btn.addEventListener('click', () => {
      updateTargetUI(Number(btn.dataset.kb));
    });
  }

  recompressAllBtn.addEventListener('click', recompressAll);
  downloadAllBtn.addEventListener('click', downloadAll);
  clearAllBtn.addEventListener('click', clearAll);

  dropZone.addEventListener('click', () => fileInput.click());
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length > 0) {
      addFiles(fileInput.files);
      fileInput.value = '';
    }
  });

  // Global drag & drop
  function hasFilesTransfer(e) {
    return Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
  }

  window.addEventListener('dragenter', (e) => {
    if (!hasFilesTransfer(e)) return;
    e.preventDefault();
    dragDepth++;
    dragOverlay.classList.remove('hidden');
    dropZone.classList.add('drag-active');
  });

  window.addEventListener('dragover', (e) => {
    if (!hasFilesTransfer(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (e) => {
    if (!hasFilesTransfer(e)) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dragOverlay.classList.add('hidden');
      dropZone.classList.remove('drag-active');
    }
  });

  window.addEventListener('drop', (e) => {
    if (!hasFilesTransfer(e)) return;
    e.preventDefault();
    dragDepth = 0;
    dragOverlay.classList.add('hidden');
    dropZone.classList.remove('drag-active');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFiles(e.dataTransfer.files);
    }
  });

  // Clipboard paste (Cmd/Ctrl+V)
  window.addEventListener('paste', (e) => {
    const clipboardData = e.clipboardData;
    if (!clipboardData) return;

    const pastedFiles = [];
    if (clipboardData.items) {
      for (const item of clipboardData.items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            const namedFile = file.name
              ? file
              : new File([file], formatPasteFileName(file.type), { type: file.type });
            pastedFiles.push(namedFile);
          }
        }
      }
    }

    if (pastedFiles.length === 0 && clipboardData.files && clipboardData.files.length > 0) {
      for (const file of clipboardData.files) {
        if (isSupportedImageFile(file)) {
          pastedFiles.push(file);
        }
      }
    }

    if (pastedFiles.length > 0) {
      e.preventDefault();
      showToast(`已从剪贴板粘贴 ${pastedFiles.length} 张图片`);
      addFiles(pastedFiles);
    }
  });

  // Modal events
  modalBackdrop.addEventListener('click', closePreview);
  modalCloseBtn.addEventListener('click', closePreview);
  modalZoomBtn.addEventListener('click', () => setModalZoom(!isActualZoom));
  modalRotateBtn.addEventListener('click', () => {
    if (previewItemId) rotateItem(previewItemId);
  });
  modalDownloadBtn.addEventListener('click', () => {
    const item = items.find((it) => it.id === previewItemId);
    if (item) saveOrDownloadItem(item);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && previewItemId) {
      closePreview();
    }
  });

  window.addEventListener('beforeunload', () => {
    for (const item of items) {
      revokeItemUrl(item);
    }
  });

  // Initialize environment UI, Service Worker and default target UI
  setupEnvironmentUI();
  registerServiceWorker();
  updateTargetUI(150);
  updateControlsAndSummary();
})();
