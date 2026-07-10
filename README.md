# First + Last Frame Extractor 

Browser-only MP4 frame grabber for animation anchor frames.

- Static site only
- No backend
- No file upload
- Files are processed locally in the browser
- Includes `noindex` meta tags and `robots.txt`

## GitHub Pages

Publish from the `main` branch, `/root` folder.

## Version

v3 QC build.

Changes:

- Adds visible diagnostics so failures are not silent.
- Removes reliance on `requestVideoFrameCallback`, which can hang on paused local videos in some Edge/Chrome builds.
- Adds cache-busting query strings to `index.html` so GitHub Pages/browser cache does not keep serving the old JavaScript.
- Adds clearer codec/error messages.

## Note

This simple version uses the browser video player and canvas, not FFmpeg. The first frame is normally reliable. The last frame is captured near the end of the video using the offset field.
