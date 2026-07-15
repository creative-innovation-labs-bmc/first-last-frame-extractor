# First + Last Frame Extractor v6.1

A static, browser-only GitHub Pages utility for extracting PNG stills from the first and near-last frames of common browser-playable video files.

## Supported containers

- MP4
- MOV
- M4V
- WebM

A supported extension does not guarantee playback. The browser must also support the codec inside the container. H.264 MP4/M4V is the most reliable general option. H.264 MOV usually works. HEVC MOV support varies. WebM commonly uses VP8, VP9 or AV1.

The app does not target AVI, MKV, MXF, ProRes, DNxHD or DNxHR.

## Features

- Local browser processing with no video upload
- Multiple-file selection and desktop drag-and-drop
- First and near-last PNG extraction
- Resolution, duration, container, frame rate and codec metadata where available
- Individual PNG downloads or local ZIP generation
- Collision-safe output names when different source files share the same base name
- Responsive desktop, tablet and mobile layout
- No build step or external dependencies
- `noindex` metadata and `robots.txt`

## GitHub Pages deployment

Upload these files directly to the repository root. In **Settings > Pages**, select **Deploy from a branch**, then choose `main` and `/ (root)`.

## Limitations

This is not FFmpeg. It uses the browser video element and canvas. Codec support differs between browsers, operating systems and managed corporate devices. The final frame uses the configurable seek offset rather than exact decoded-frame indexing.

## Regression QC

MP4 extraction remains unchanged for normal single or uniquely named MP4 files. The standard output names remain `Video_FirstFrame.png` and `Video_LastFrame.png`.
