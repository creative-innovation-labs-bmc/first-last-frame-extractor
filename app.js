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
const downloadZipButton = document.getElementById('downloadZipButton');
const downloadAllButton = document.getElementById('downloadAllButton');

const state = {
  results: [],
  previewUrls: [],
  processing: false,
};

chooseFilesButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => handleFiles(fileInput.files));
clearButton.addEventListener('click', clearResults);
downloadZipButton.addEventListener('click', downloadZip);
downloadAllButton.addEventListener('click', downloadAllOneByOne);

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

async function handleFiles(fileList) {
  if (state.processing) return;

  const files = Array.from(fileList).filter(isProbablyMp4);
  if (!files.length) {
    setStatus('No MP4 files found');
    progressText.textContent = 'Choose or drop MP4 files.';
    return;
  }

  state.processing = true;
  toggleInputs(false);
  setStatus('Processing');
  updateProgress(0, files.length);

  const offset = readOffset();

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    progressText.textContent = `Processing ${i + 1} of ${files.length}: ${file.name}`;

    try {
      const result = await extractFramesFromVideo(file, offset);
      state.results.push(result);
      renderResult(result);
      setStatus(`Processed ${state.results.length}`);
    } catch (error) {
      console.error(`Failed to process ${file.name}`, error);
      const result = makeErrorResult(file, error);
      state.results.push(result);
      renderError(result);
      setStatus('Some files failed');
    }

    updateProgress(i + 1, files.length);
  }

  progressText.textContent = `Finished. ${state.results.length} result${state.results.length === 1 ? '' : 's'} available.`;
  countText.textContent = `${state.results.length} result${state.results.length === 1 ? '' : 's'}`;
  downloadAllButton.disabled = !hasSuccessfulResults();
  downloadZipButton.disabled = !hasSuccessfulResults() || !includeZipInput.checked;
  toggleInputs(true);
  state.processing = false;
  fileInput.value = '';
}

function isProbablyMp4(file) {
  return file.type === 'video/mp4' || file.name.toLowerCase().endsWith('.mp4');
}

function readOffset() {
  const value = Number.parseFloat(offsetInput.value);
  if (Number.isFinite(value) && value > 0) return value;
  return 0.04;
}

async function extractFramesFromVideo(file, endOffsetSeconds) {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');

  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;
  video.load();

  try {
    if (video.readyState < 1) {
      await waitForEvent(video, 'loadedmetadata', 20000);
    }
    await waitUntilReadyForFrame(video);

    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('The browser could not read this video duration.');
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      throw new Error('The browser could not read this video size.');
    }

    const first = await captureFrame(video, 0, width, height);
    const lastTime = Math.max(0, duration - endOffsetSeconds);
    const last = await captureFrame(video, lastTime, width, height);

    const baseName = stripExtension(file.name);
    const firstName = `${baseName}_FirstFrame.png`;
    const lastName = `${baseName}_LastFrame.png`;

    return {
      ok: true,
      sourceName: file.name,
      duration,
      width,
      height,
      offset: endOffsetSeconds,
      firstName,
      lastName,
      firstBlob: first.blob,
      lastBlob: last.blob,
      firstPreviewUrl: URL.createObjectURL(first.blob),
      lastPreviewUrl: URL.createObjectURL(last.blob),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
    video.removeAttribute('src');
    video.load();
  }
}

async function waitUntilReadyForFrame(video) {
  if (video.readyState >= 2) return;
  await waitForEvent(video, 'loadeddata', 20000);
}

async function captureFrame(video, time, width, height) {
  const safeTime = Math.min(Math.max(time, 0), Math.max(video.duration - 0.001, 0));

  if (Math.abs(video.currentTime - safeTime) > 0.002) {
    await seekVideo(video, safeTime);
  }

  await allowBrowserToPaintVideoFrame(video);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) {
    throw new Error('Could not create a canvas context.');
  }

  context.drawImage(video, 0, 0, width, height);

  const blob = await canvasToBlob(canvas, 'image/png', 1);
  return { blob, time: safeTime };
}

function seekVideo(video, time) {
  return new Promise((resolve, reject) => {
    const safeTime = Math.min(Math.max(time, 0), Math.max(video.duration - 0.001, 0));
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out while seeking to ${safeTime.toFixed(3)}s.`));
    }, 15000);

    const cleanup = () => {
      window.clearTimeout(timeout);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };

    const onSeeked = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error('The browser reported a video seek error.'));
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = safeTime;
  });
}

async function allowBrowserToPaintVideoFrame(video) {
  // Some Chromium/Edge builds never fire requestVideoFrameCallback on a paused
  // local video. Race it against a short timeout so the app cannot hang at 0/1.
  if ('requestVideoFrameCallback' in video) {
    await Promise.race([
      new Promise((resolve) => video.requestVideoFrameCallback(() => resolve())),
      sleep(250),
    ]);
    return;
  }

  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not create PNG from the canvas.'));
    }, type, quality);
  });
}

function waitForEvent(target, eventName, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${eventName}.`));
    }, timeoutMs);

    const cleanup = () => {
      window.clearTimeout(timeout);
      target.removeEventListener(eventName, onEvent);
      target.removeEventListener('error', onError);
    };

    const onEvent = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error('The browser could not load this video.'));
    };

    target.addEventListener(eventName, onEvent, { once: true });
    target.addEventListener('error', onError, { once: true });
  });
}

function renderResult(result) {
  state.previewUrls.push(result.firstPreviewUrl, result.lastPreviewUrl);

  const fragment = resultTemplate.content.cloneNode(true);
  const card = fragment.querySelector('.result-card');
  fragment.querySelector('.result-name').textContent = result.sourceName;
  fragment.querySelector('.result-meta').textContent = `${result.width}×${result.height} • ${formatSeconds(result.duration)} • last offset ${result.offset.toFixed(3)}s`;
  fragment.querySelector('.first-preview').src = result.firstPreviewUrl;
  fragment.querySelector('.last-preview').src = result.lastPreviewUrl;

  fragment.querySelector('.download-first').addEventListener('click', () => downloadBlob(result.firstBlob, result.firstName));
  fragment.querySelector('.download-last').addEventListener('click', () => downloadBlob(result.lastBlob, result.lastName));

  resultsElement.prepend(card);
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
  progressBar.style.width = '0%';
  progressText.textContent = 'No files processed yet.';
  countText.textContent = '0 results';
  downloadZipButton.disabled = true;
  downloadAllButton.disabled = true;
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

function hasSuccessfulResults() {
  return state.results.some((result) => result.ok);
}

function stripExtension(fileName) {
  return fileName.replace(/\.[^/.]+$/, '');
}

function formatSeconds(seconds) {
  return `${seconds.toFixed(3)}s`;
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
