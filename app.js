const APP_VERSION = 'v6.1-multiformat-regression-qc-2026-07-15';

const SUPPORTED_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm']);
const SUPPORTED_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v', 'video/webm']);

const appShell = document.querySelector('.app-shell');
const chooseFilesButton = document.getElementById('chooseFilesButton');
const fileInput = document.getElementById('fileInput');
const clearButton = document.getElementById('clearButton');
const dropZone = document.getElementById('dropZone');
const offsetInput = document.getElementById('offsetInput');
const includeZipInput = document.getElementById('includeZipInput');
const progressText = document.getElementById('progressText');
const countText = document.getElementById('countText');
const progressBar = document.getElementById('progressBar');
const resultsElement = document.getElementById('results');
const resultTemplate = document.getElementById('resultTemplate');
const statusText = document.getElementById('statusText');
const versionText = document.getElementById('versionText');
const downloadZipButton = document.getElementById('downloadZipButton');
const downloadAllButton = document.getElementById('downloadAllButton');
const copyLogButton = document.getElementById('copyLogButton');
const logOutput = document.getElementById('logOutput');

const state = {
  results: [],
  previewUrls: [],
  processing: false,
  logLines: [`Ready. Build ${APP_VERSION}.`],
};

versionText.textContent = APP_VERSION;

chooseFilesButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => handleFiles(fileInput.files));
clearButton.addEventListener('click', clearResults);
addLog(`Platform: ${navigator.userAgent || 'unknown'} | touch: ${navigator.maxTouchPoints || 0} | viewport: ${window.innerWidth}x${window.innerHeight}`);
downloadZipButton.addEventListener('click', downloadZip);
downloadAllButton.addEventListener('click', downloadAllOneByOne);
includeZipInput.addEventListener('change', () => {
  downloadZipButton.disabled = !hasSuccessfulResults() || !includeZipInput.checked;
});
copyLogButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(state.logLines.join('\n'));
    setStatus('Log copied');
  } catch {
    setStatus('Could not copy log');
  }
});

['dragenter', 'dragover'].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add('is-dragging');
  });
});

['dragleave', 'drop'].forEach((eventName) => {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove('is-dragging');
  });
});

dropZone.addEventListener('drop', (event) => {
  const files = event.dataTransfer?.files;
  if (files?.length) handleFiles(files);
});

window.addEventListener('error', (event) => {
  addLog(`Window error: ${event.message || 'Unknown error'}`);
});

window.addEventListener('unhandledrejection', (event) => {
  addLog(`Unhandled promise rejection: ${event.reason?.message || event.reason || 'Unknown rejection'}`);
});

async function handleFiles(fileList) {
  if (state.processing) return;

  const files = Array.from(fileList).filter(isSupportedVideoFile);
  addLog(`Selected ${fileList.length} file(s). Supported video candidates: ${files.length}.`);

  if (!files.length) {
    setStatus('No supported videos found');
    progressText.textContent = 'Choose MP4, MOV, M4V or WebM files.';
    return;
  }

  state.processing = true;
  toggleInputs(false);
  setStatus('Processing');
  updateProgress(0, files.length);

  const offset = readOffset();
  const outputStems = makeUniqueOutputStems(files, state.results);
  addLog(`Using last-frame offset: ${offset.toFixed(3)}s.`);

  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    progressText.textContent = `Processing ${i + 1} of ${files.length}: ${file.name}`;
    setStatus(`Processing ${i + 1}/${files.length}`);
    addLog(`Start: ${file.name} (${formatBytes(file.size)}, type: ${file.type || 'unknown'}).`);

    try {
      const result = await extractFramesFromVideo(
        file,
        offset,
        (message) => addLog(`${file.name}: ${message}`),
        outputStems[i],
      );
      state.results.push(result);
      renderResult(result);
      successCount += 1;
      addLog(`Done: ${file.name}.`);
    } catch (error) {
      console.error(`Failed to process ${file.name}`, error);
      const result = makeErrorResult(file, error);
      state.results.push(result);
      renderError(result);
      failCount += 1;
      addLog(`FAILED: ${file.name}: ${result.message}`);
    }

    updateProgress(i + 1, files.length);
  }

  progressText.textContent = `Finished. ${successCount} succeeded, ${failCount} failed.`;
  countText.textContent = `${successCount} OK / ${failCount} failed`;
  downloadAllButton.disabled = !hasSuccessfulResults();
  downloadZipButton.disabled = !hasSuccessfulResults() || !includeZipInput.checked;
  setStatus(failCount ? 'Finished with errors' : 'Finished');
  toggleInputs(true);
  state.processing = false;
  fileInput.value = '';
}

function isSupportedVideoFile(file) {
  const extension = getFileExtension(file.name);
  return SUPPORTED_MIME_TYPES.has((file.type || '').toLowerCase()) || SUPPORTED_EXTENSIONS.has(extension);
}

function getFileExtension(fileName) {
  const match = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

function detectContainer(file) {
  const extension = getFileExtension(file.name);
  if (extension === 'webm' || file.type === 'video/webm') return { key: 'webm', label: 'WebM' };
  if (extension === 'mov' || file.type === 'video/quicktime') return { key: 'mov', label: 'QuickTime MOV' };
  if (extension === 'm4v' || file.type === 'video/x-m4v') return { key: 'm4v', label: 'M4V' };
  return { key: 'mp4', label: 'MP4' };
}

function readOffset() {
  const value = Number.parseFloat(offsetInput.value);
  if (Number.isFinite(value) && value > 0) return value;
  return 0.08;
}

async function extractFramesFromVideo(file, endOffsetSeconds, log, outputStem = stripExtension(file.name)) {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');

  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.disablePictureInPicture = true;
  video.src = objectUrl;

  try {
    log('Loading metadata.');
    video.load();
    await waitForMetadata(video, 20000);

    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('The browser could not read this video duration. The container or codec may not be supported by this browser.');
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      throw new Error('The browser could not read this video size. The codec may not be supported by this browser.');
    }

    const container = detectContainer(file);
    const playConfidence = file.type ? video.canPlayType(file.type) : '';
    log(`Metadata OK: ${width}x${height}, ${duration.toFixed(3)}s, container ${container.label}, browser confidence ${playConfidence || 'not reported'}.`);

    const videoInfo = await readVideoInfo(file, duration, log);
    log(`Video info: frame rate ${videoInfo.frameRateLabel}, codec ${videoInfo.codecLabel}.`);

    const firstTime = 0;
    const lastTime = Math.max(0, duration - endOffsetSeconds);

    log(`Capturing first frame at ${firstTime.toFixed(3)}s.`);
    const first = await captureFrame(video, firstTime, width, height, log);

    log(`Capturing last frame at ${lastTime.toFixed(3)}s.`);
    const last = await captureFrame(video, lastTime, width, height, log);

    const firstName = `${outputStem}_FirstFrame.png`;
    const lastName = `${outputStem}_LastFrame.png`;

    return {
      ok: true,
      sourceName: file.name,
      duration,
      width,
      height,
      container: videoInfo.container,
      containerLabel: videoInfo.containerLabel,
      frameRate: videoInfo.frameRate,
      frameRateLabel: videoInfo.frameRateLabel,
      codec: videoInfo.codec,
      codecLabel: videoInfo.codecLabel,
      offset: endOffsetSeconds,
      firstTime: first.time,
      lastTime: last.time,
      firstName,
      lastName,
      firstBlob: first.blob,
      lastBlob: last.blob,
      firstPreviewUrl: URL.createObjectURL(first.blob),
      lastPreviewUrl: URL.createObjectURL(last.blob),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

async function waitForMetadata(video, timeoutMs) {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth && video.videoHeight) return;

  await waitUntil(() => {
    if (video.error) {
      throw new Error(mediaErrorMessage(video.error));
    }
    return video.readyState >= HTMLMediaElement.HAVE_METADATA && video.videoWidth && video.videoHeight;
  }, timeoutMs, 'Timed out while loading video metadata. The file may be unsupported or blocked by the browser.');
}

async function captureFrame(video, requestedTime, width, height, log) {
  const maxTime = Math.max(video.duration - 0.001, 0);
  const safeTime = Math.min(Math.max(requestedTime, 0), maxTime);

  await seekVideo(video, safeTime, log);
  await waitForDecodedFrame(video, log);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  if (!context) throw new Error('Could not create a canvas context.');

  context.drawImage(video, 0, 0, width, height);

  const blob = await canvasToBlob(canvas, 'image/png', 1);
  if (!blob || blob.size === 0) throw new Error('Could not create PNG from the canvas.');

  return { blob, time: safeTime };
}

async function seekVideo(video, time, log) {
  const current = Number.isFinite(video.currentTime) ? video.currentTime : 0;

  if (Math.abs(current - time) <= 0.002 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    log(`Seek skipped, already at ${time.toFixed(3)}s.`);
    return;
  }

  log(`Seeking to ${time.toFixed(3)}s.`);

  await new Promise((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      finish(reject, new Error(`Timed out while seeking to ${time.toFixed(3)}s.`));
    }, 15000);

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('error', onError);
      fn(value);
    };

    const onSeeked = () => finish(resolve);
    const onLoadedData = () => {
      if (Math.abs(video.currentTime - time) <= 0.050) finish(resolve);
    };
    const onCanPlay = () => {
      if (Math.abs(video.currentTime - time) <= 0.050) finish(resolve);
    };
    const onError = () => finish(reject, new Error(mediaErrorMessage(video.error)));

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('loadeddata', onLoadedData, { once: true });
    video.addEventListener('canplay', onCanPlay, { once: true });
    video.addEventListener('error', onError, { once: true });

    try {
      video.currentTime = time;
    } catch (error) {
      finish(reject, error);
    }
  });
}

async function waitForDecodedFrame(video, log) {
  // Do not rely solely on requestVideoFrameCallback. On some corporate Edge/Chrome
  // builds it does not fire reliably for paused blob videos. The two RAFs and small
  // delay give the compositor time to present the seeked frame before drawImage.
  await nextAnimationFrame();
  await nextAnimationFrame();
  await sleep(60);

  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    log('Waiting for current frame data.');
    await waitUntil(() => {
      if (video.error) throw new Error(mediaErrorMessage(video.error));
      return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    }, 5000, 'Timed out waiting for current frame data.');
  }
}

function waitUntil(predicate, timeoutMs, timeoutMessage) {
  return new Promise((resolve, reject) => {
    const start = performance.now();

    const tick = () => {
      try {
        if (predicate()) {
          resolve();
          return;
        }
      } catch (error) {
        reject(error);
        return;
      }

      if (performance.now() - start > timeoutMs) {
        reject(new Error(timeoutMessage));
        return;
      }

      window.setTimeout(tick, 50);
    };

    tick();
  });
}

function nextAnimationFrame() {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not create PNG from the canvas.'));
    }, type, quality);
  });
}

function mediaErrorMessage(error) {
  if (!error) return 'The browser could not load this video.';
  const messages = {
    1: 'Video loading was aborted.',
    2: 'A network error occurred while loading the video.',
    3: 'The browser could not decode this video. The codec may be unsupported.',
    4: 'The browser says this video source is not supported. The container or codec may be unsupported.',
  };
  return messages[error.code] || `Video error code ${error.code}.`;
}

function renderResult(result) {
  state.previewUrls.push(result.firstPreviewUrl, result.lastPreviewUrl);

  const fragment = resultTemplate.content.cloneNode(true);
  const card = fragment.querySelector('.result-card');
  fragment.querySelector('.result-name').textContent = result.sourceName;
  fragment.querySelector('.result-meta').innerHTML = makeResultMetaHtml(result);
  fragment.querySelector('.first-preview').src = result.firstPreviewUrl;
  fragment.querySelector('.last-preview').src = result.lastPreviewUrl;

  fragment.querySelector('.download-first').addEventListener('click', () => downloadBlob(result.firstBlob, result.firstName));
  fragment.querySelector('.download-last').addEventListener('click', () => downloadBlob(result.lastBlob, result.lastName));

  resultsElement.prepend(card);
  appShell?.classList.add('has-results');
  window.setTimeout(() => {
    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
  }, 80);
}

function renderError(result) {
  const fragment = resultTemplate.content.cloneNode(true);
  const card = fragment.querySelector('.result-card');
  card.classList.add('error-card');
  fragment.querySelector('.result-name').textContent = result.sourceName;
  fragment.querySelector('.result-meta').textContent = result.message;
  fragment.querySelector('.result-badge').textContent = 'Failed';
  fragment.querySelector('.first-preview').remove();
  fragment.querySelector('.last-preview').remove();
  fragment.querySelector('.download-first').disabled = true;
  fragment.querySelector('.download-last').disabled = true;
  resultsElement.prepend(card);
  appShell?.classList.add('has-results');
}


function makeResultMetaHtml(result) {
  const items = [
    `container: <strong>${escapeHtml(result.containerLabel || 'unknown')}</strong>`,
    `${escapeHtml(String(result.width))}×${escapeHtml(String(result.height))}`,
    `duration: <strong>${escapeHtml(formatSeconds(result.duration))}</strong>`,
    `frame rate: <strong>${escapeHtml(result.frameRateLabel || 'unknown')}</strong>`,
    `codec: <strong>${escapeHtml(result.codecLabel || 'unknown')}</strong>`,
    `first ${escapeHtml(result.firstTime.toFixed(3))}s`,
    `last ${escapeHtml(result.lastTime.toFixed(3))}s`,
  ];

  return items.map((item) => `<span class="meta-item">${item}</span>`).join('');
}

function escapeHtml(value) {
  return value.replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  }[char]));
}

function makeErrorResult(file, error) {
  return {
    ok: false,
    sourceName: file.name,
    message: error?.message || 'Unknown error',
  };
}

function updateProgress(done, total) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  progressBar.style.width = `${percent}%`;
  countText.textContent = `${done}/${total}`;
}

function clearResults() {
  if (state.processing) return;
  for (const url of state.previewUrls) URL.revokeObjectURL(url);
  state.results = [];
  state.previewUrls = [];
  resultsElement.innerHTML = '';
  appShell?.classList.remove('has-results');
  progressBar.style.width = '0%';
  progressText.textContent = 'No files processed yet.';
  countText.textContent = '0 results';
  downloadZipButton.disabled = true;
  downloadAllButton.disabled = true;
  state.logLines = [`Ready. Build ${APP_VERSION}.`];
  logOutput.textContent = state.logLines.join('\n');
  setStatus('Ready');
}

function toggleInputs(enabled) {
  chooseFilesButton.disabled = !enabled;
  clearButton.disabled = !enabled;
  offsetInput.disabled = !enabled;
  includeZipInput.disabled = !enabled;
}

function setStatus(message) {
  statusText.textContent = message;
}

function addLog(message) {
  const stamp = new Date().toLocaleTimeString();
  const line = `[${stamp}] ${message}`;
  state.logLines.push(line);
  if (state.logLines.length > 300) state.logLines.shift();
  logOutput.textContent = state.logLines.join('\n');
  logOutput.scrollTop = logOutput.scrollHeight;
}

function hasSuccessfulResults() {
  return state.results.some((result) => result.ok);
}

function stripExtension(fileName) {
  return fileName.replace(/\.[^/.]+$/, '');
}


function makeUniqueOutputStems(files, existingResults = []) {
  const usedNames = new Set();

  for (const result of existingResults) {
    if (!result?.ok) continue;
    if (result.firstName) usedNames.add(result.firstName.toLowerCase());
    if (result.lastName) usedNames.add(result.lastName.toLowerCase());
  }

  const baseCounts = new Map();
  for (const file of files) {
    const baseKey = stripExtension(file.name).toLowerCase();
    baseCounts.set(baseKey, (baseCounts.get(baseKey) || 0) + 1);
  }

  return files.map((file) => {
    const baseName = stripExtension(file.name) || 'video';
    const baseKey = baseName.toLowerCase();
    const extension = getFileExtension(file.name).toUpperCase() || 'VIDEO';
    const needsContainerSuffix = (baseCounts.get(baseKey) || 0) > 1;
    const preferredStem = needsContainerSuffix ? `${baseName}_${extension}` : baseName;

    let stem = preferredStem;
    let sequence = 2;
    while (
      usedNames.has(`${stem}_firstframe.png`.toLowerCase()) ||
      usedNames.has(`${stem}_lastframe.png`.toLowerCase())
    ) {
      stem = `${preferredStem}_${sequence}`;
      sequence += 1;
    }

    usedNames.add(`${stem}_firstframe.png`.toLowerCase());
    usedNames.add(`${stem}_lastframe.png`.toLowerCase());
    return stem;
  });
}

function formatSeconds(seconds) {
  return `${seconds.toFixed(3)}s`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return 'unknown size';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}


async function readVideoInfo(file, fallbackDurationSeconds, log) {
  const container = detectContainer(file);
  let parsed = unknownVideoInfo();

  try {
    const buffer = await file.arrayBuffer();
    if (container.key === 'webm') {
      parsed = parseWebmVideoInfo(buffer);
    } else {
      parsed = parseMp4VideoInfo(buffer, fallbackDurationSeconds);
    }
  } catch (error) {
    log(`${container.label} metadata parser unavailable: ${error?.message || error}.`);
  }

  return {
    ...parsed,
    container: container.key,
    containerLabel: container.label,
  };
}

function unknownVideoInfo() {
  return {
    frameRate: null,
    frameRateLabel: 'unknown',
    codec: null,
    codecLabel: 'unknown',
  };
}

function parseWebmVideoInfo(buffer) {
  const bytes = new Uint8Array(buffer);
  const codecEntry = [
    ['V_VP9', 'VP9'],
    ['V_VP8', 'VP8'],
    ['V_AV1', 'AV1'],
    ['V_MPEG4/ISO/AVC', 'H.264 AVC'],
    ['V_MPEGH/ISO/HEVC', 'H.265 HEVC'],
  ].find(([codecId]) => indexOfAscii(bytes, codecId) >= 0);

  const codec = codecEntry ? codecEntry[0] : null;
  const codecLabel = codecEntry ? `${codecEntry[1]} (${codecEntry[0]})` : 'WebM codec unknown';

  let frameRate = null;
  const defaultDuration = findEbmlUnsigned(bytes, [0x23, 0xE3, 0x83]);
  if (Number.isFinite(defaultDuration) && defaultDuration > 0) {
    frameRate = 1_000_000_000 / defaultDuration;
  }

  if (!Number.isFinite(frameRate) || frameRate <= 0) {
    frameRate = findEbmlFloat(bytes, [0x23, 0x83, 0xE3]);
  }

  return {
    frameRate,
    frameRateLabel: formatFrameRateLabel(frameRate),
    codec,
    codecLabel,
  };
}

function indexOfAscii(bytes, text) {
  const pattern = new TextEncoder().encode(text);
  outer: for (let i = 0; i <= bytes.length - pattern.length; i += 1) {
    for (let j = 0; j < pattern.length; j += 1) {
      if (bytes[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function findBytePattern(bytes, pattern) {
  outer: for (let i = 0; i <= bytes.length - pattern.length; i += 1) {
    for (let j = 0; j < pattern.length; j += 1) {
      if (bytes[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function readEbmlSize(bytes, offset) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && !(first & mask)) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > bytes.length) return null;

  let value = first & (mask - 1);
  for (let i = 1; i < length; i += 1) value = value * 256 + bytes[offset + i];
  return { length, value };
}

function findEbmlUnsigned(bytes, elementId) {
  const index = findBytePattern(bytes, elementId);
  if (index < 0) return null;
  const sizeInfo = readEbmlSize(bytes, index + elementId.length);
  if (!sizeInfo || sizeInfo.value < 1 || sizeInfo.value > 8) return null;
  const dataStart = index + elementId.length + sizeInfo.length;
  if (dataStart + sizeInfo.value > bytes.length) return null;

  let value = 0;
  for (let i = 0; i < sizeInfo.value; i += 1) value = value * 256 + bytes[dataStart + i];
  return value;
}

function findEbmlFloat(bytes, elementId) {
  const index = findBytePattern(bytes, elementId);
  if (index < 0) return null;
  const sizeInfo = readEbmlSize(bytes, index + elementId.length);
  if (!sizeInfo || ![4, 8].includes(sizeInfo.value)) return null;
  const dataStart = index + elementId.length + sizeInfo.length;
  if (dataStart + sizeInfo.value > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + dataStart, sizeInfo.value);
  return sizeInfo.value === 4 ? view.getFloat32(0, false) : view.getFloat64(0, false);
}

function parseMp4VideoInfo(buffer, fallbackDurationSeconds) {
  const view = new DataView(buffer);
  const root = readChildBoxes(view, 0, view.byteLength);
  const moov = root.find((box) => box.type === 'moov');
  if (!moov) return unknownMp4Info();

  const tracks = readChildBoxes(view, moov.dataStart, moov.dataEnd).filter((box) => box.type === 'trak');

  for (const trak of tracks) {
    const info = readTrackInfo(view, trak, fallbackDurationSeconds);
    if (info?.isVideo) return info;
  }

  return unknownMp4Info();
}

function readTrackInfo(view, trak, fallbackDurationSeconds) {
  const trakChildren = readChildBoxes(view, trak.dataStart, trak.dataEnd);
  const mdia = trakChildren.find((box) => box.type === 'mdia');
  if (!mdia) return null;

  const mdiaChildren = readChildBoxes(view, mdia.dataStart, mdia.dataEnd);
  const hdlr = mdiaChildren.find((box) => box.type === 'hdlr');
  const handler = hdlr ? readHandlerType(view, hdlr) : null;
  if (handler !== 'vide') return null;

  const mdhd = mdiaChildren.find((box) => box.type === 'mdhd');
  const timing = mdhd ? readMdhd(view, mdhd) : null;

  const minf = mdiaChildren.find((box) => box.type === 'minf');
  const stbl = minf ? readChildBoxes(view, minf.dataStart, minf.dataEnd).find((box) => box.type === 'stbl') : null;
  const stblChildren = stbl ? readChildBoxes(view, stbl.dataStart, stbl.dataEnd) : [];

  const stsd = stblChildren.find((box) => box.type === 'stsd');
  const stts = stblChildren.find((box) => box.type === 'stts');
  const stsz = stblChildren.find((box) => box.type === 'stsz');
  const stz2 = stblChildren.find((box) => box.type === 'stz2');

  const codec = stsd ? readStsdCodec(view, stsd) : null;
  const codecLabel = codec ? formatCodecLabel(codec) : 'unknown';

  const sttsInfo = stts ? readStts(view, stts) : null;
  const sampleCountFromSize = stsz ? readStszSampleCount(view, stsz) : stz2 ? readStz2SampleCount(view, stz2) : null;
  const sampleCount = sttsInfo?.sampleCount || sampleCountFromSize || null;

  const trackDurationSeconds = timing && timing.timescale > 0 && timing.duration > 0
    ? timing.duration / timing.timescale
    : fallbackDurationSeconds;

  let frameRate = null;
  if (sttsInfo?.sampleCount && sttsInfo.durationTicks && timing?.timescale) {
    frameRate = sttsInfo.sampleCount / (sttsInfo.durationTicks / timing.timescale);
  } else if (sampleCount && Number.isFinite(trackDurationSeconds) && trackDurationSeconds > 0) {
    frameRate = sampleCount / trackDurationSeconds;
  }

  return {
    isVideo: true,
    frameRate,
    frameRateLabel: formatFrameRateLabel(frameRate),
    codec,
    codecLabel,
  };
}

function readChildBoxes(view, start, end) {
  const boxes = [];
  let offset = start;

  while (offset + 8 <= end) {
    const boxStart = offset;
    let size = view.getUint32(offset, false);
    const type = readType(view, offset + 4);
    offset += 8;

    if (size === 1) {
      if (offset + 8 > end) break;
      const largeSize = view.getBigUint64(offset, false);
      size = Number(largeSize);
      offset += 8;
    } else if (size === 0) {
      size = end - boxStart;
    }

    if (type === 'uuid') offset += 16;
    if (!Number.isFinite(size) || size < offset - boxStart) break;

    const boxEnd = Math.min(boxStart + size, end);
    if (boxEnd < offset) break;

    boxes.push({ type, start: boxStart, end: boxEnd, dataStart: offset, dataEnd: boxEnd });
    offset = boxEnd;
  }

  return boxes;
}

function readType(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readHandlerType(view, hdlr) {
  const offset = hdlr.dataStart;
  if (offset + 12 > hdlr.dataEnd) return null;
  return readType(view, offset + 8);
}

function readMdhd(view, mdhd) {
  const offset = mdhd.dataStart;
  if (offset + 4 > mdhd.dataEnd) return null;
  const version = view.getUint8(offset);

  if (version === 1) {
    if (offset + 32 > mdhd.dataEnd) return null;
    const timescale = view.getUint32(offset + 20, false);
    const duration = Number(view.getBigUint64(offset + 24, false));
    return { timescale, duration };
  }

  if (offset + 24 > mdhd.dataEnd) return null;
  const timescale = view.getUint32(offset + 12, false);
  const duration = view.getUint32(offset + 16, false);
  return { timescale, duration };
}

function readStsdCodec(view, stsd) {
  const offset = stsd.dataStart;
  if (offset + 16 > stsd.dataEnd) return null;
  const entryCount = view.getUint32(offset + 4, false);
  if (!entryCount) return null;

  const sampleEntryOffset = offset + 8;
  if (sampleEntryOffset + 8 > stsd.dataEnd) return null;

  const codecType = readType(view, sampleEntryOffset + 4);
  const sampleEntrySize = view.getUint32(sampleEntryOffset, false);
  const sampleEntryEnd = Math.min(sampleEntryOffset + sampleEntrySize, stsd.dataEnd);
  const details = readCodecDetails(view, codecType, sampleEntryOffset + 8, sampleEntryEnd);

  return details ? `${codecType}.${details}` : codecType;
}

function readCodecDetails(view, codecType, sampleEntryDataStart, sampleEntryEnd) {
  // Visual sample entries have a 78-byte header after the 8-byte sample-entry header.
  const childStart = sampleEntryDataStart + 78;
  if (childStart >= sampleEntryEnd) return null;

  const children = readChildBoxes(view, childStart, sampleEntryEnd);

  if (codecType === 'avc1' || codecType === 'avc3') {
    const avcC = children.find((box) => box.type === 'avcC');
    if (avcC && avcC.dataStart + 4 <= avcC.dataEnd) {
      const profile = toHex2(view.getUint8(avcC.dataStart + 1));
      const compat = toHex2(view.getUint8(avcC.dataStart + 2));
      const level = toHex2(view.getUint8(avcC.dataStart + 3));
      return `${profile}${compat}${level}`;
    }
  }

  if (codecType === 'av01') {
    const av1C = children.find((box) => box.type === 'av1C');
    if (av1C && av1C.dataStart + 4 <= av1C.dataEnd) return 'av1';
  }

  return null;
}

function readStts(view, stts) {
  const offset = stts.dataStart;
  if (offset + 8 > stts.dataEnd) return null;
  const entryCount = view.getUint32(offset + 4, false);
  let sampleCount = 0;
  let durationTicks = 0;
  let cursor = offset + 8;

  for (let i = 0; i < entryCount && cursor + 8 <= stts.dataEnd; i += 1) {
    const count = view.getUint32(cursor, false);
    const delta = view.getUint32(cursor + 4, false);
    sampleCount += count;
    durationTicks += count * delta;
    cursor += 8;
  }

  return { sampleCount, durationTicks };
}

function readStszSampleCount(view, stsz) {
  const offset = stsz.dataStart;
  if (offset + 12 > stsz.dataEnd) return null;
  return view.getUint32(offset + 8, false);
}

function readStz2SampleCount(view, stz2) {
  const offset = stz2.dataStart;
  if (offset + 12 > stz2.dataEnd) return null;
  return view.getUint32(offset + 8, false);
}

function unknownMp4Info() {
  return unknownVideoInfo();
}

function formatFrameRateLabel(frameRate) {
  if (!Number.isFinite(frameRate) || frameRate <= 0) return 'unknown';
  const rounded = Math.round(frameRate * 1000) / 1000;
  const common = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
  const match = common.find((value) => Math.abs(rounded - value) < 0.02);
  const value = match || rounded;
  return `${value.toFixed(Math.abs(value - Math.round(value)) < 0.001 ? 0 : 2)} fps`;
}

function formatCodecLabel(codec) {
  if (!codec) return 'unknown';
  const family = codec.split('.')[0];
  const labels = {
    avc1: 'H.264 AVC',
    avc3: 'H.264 AVC',
    hvc1: 'H.265 HEVC',
    hev1: 'H.265 HEVC',
    av01: 'AV1',
    mp4v: 'MPEG-4 Visual',
    vp09: 'VP9',
    vp08: 'VP8',
  };
  return labels[family] ? `${labels[family]} (${codec})` : codec;
}

function toHex2(value) {
  return value.toString(16).padStart(2, '0').toUpperCase();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadAllOneByOne() {
  const successful = state.results.filter((result) => result.ok);
  for (const result of successful) {
    downloadBlob(result.firstBlob, result.firstName);
    await sleep(150);
    downloadBlob(result.lastBlob, result.lastName);
    await sleep(150);
  }
}

async function downloadZip() {
  const successful = state.results.filter((result) => result.ok);
  if (!successful.length) return;

  setStatus('Building ZIP');
  downloadZipButton.disabled = true;

  try {
    const files = [];
    for (const result of successful) {
      files.push({ name: result.firstName, blob: result.firstBlob });
      files.push({ name: result.lastName, blob: result.lastBlob });
    }

    const zipBlob = await createZipBlob(files);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    downloadBlob(zipBlob, `frame-exports-${stamp}.zip`);
    setStatus('ZIP ready');
  } catch (error) {
    setStatus('ZIP failed');
    alert(error?.message || 'Could not build ZIP.');
  } finally {
    downloadZipButton.disabled = !hasSuccessfulResults() || !includeZipInput.checked;
  }
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

// Minimal no-compression ZIP writer. Keeps the app dependency-free for GitHub Pages.
async function createZipBlob(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const centralDirectory = [];
  let offset = 0;

  for (const file of files) {
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const nameBytes = encoder.encode(safeZipName(file.name));
    const crc = crc32(data);
    const compressedSize = data.length;
    const uncompressedSize = data.length;
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);

    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, compressedSize, true);
    localView.setUint32(22, uncompressedSize, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    chunks.push(localHeader, data);

    centralDirectory.push({ nameBytes, crc, compressedSize, uncompressedSize, offset });
    offset += localHeader.length + data.length;
  }

  const centralStart = offset;

  for (const file of centralDirectory) {
    const centralHeader = new Uint8Array(46 + file.nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);

    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, file.crc, true);
    centralView.setUint32(20, file.compressedSize, true);
    centralView.setUint32(24, file.uncompressedSize, true);
    centralView.setUint16(28, file.nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, file.offset, true);
    centralHeader.set(file.nameBytes, 46);

    chunks.push(centralHeader);
    offset += centralHeader.length;
  }

  const centralSize = offset - centralStart;
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, centralDirectory.length, true);
  endView.setUint16(10, centralDirectory.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, centralStart, true);
  endView.setUint16(20, 0, true);
  chunks.push(end);

  return new Blob(chunks, { type: 'application/zip' });
}

function safeZipName(name) {
  return name.replace(/[\\/:*?"<>|]/g, '_');
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
