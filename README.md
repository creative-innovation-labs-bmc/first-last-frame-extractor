# First + Last Frame Extractor

A simple browser-only MP4 frame extractor for animation anchor frames.

It runs as a static site, so it can be hosted on GitHub Pages. Files are processed locally in the browser and are not uploaded to a server.

## What it does

- Drag/drop multiple MP4 files.
- Extracts a PNG from the first frame.
- Extracts a PNG from near the last frame.
- Previews both frames.
- Downloads individual PNGs.
- Downloads all PNGs as a ZIP, generated locally with no external dependency.

## Important limitation

This first version uses the browser video player and canvas. It is practical and work-laptop friendly, but it is not the same as FFmpeg frame-accurate decoding.

For AI video workflows where you need visual first/last anchors, it should usually be enough. If the final frame is black or slightly early, adjust the **Last-frame seek offset** value in the interface.

## Local use

You can open `index.html` directly in Chrome or Edge.

## GitHub Pages deployment

1. Create a new GitHub repository, for example `frame-extractor-web`.
2. Upload these files to the root of the repo:
   - `index.html`
   - `style.css`
   - `app.js`
   - `README.md`
   - `.nojekyll`
3. Go to **Settings > Pages**.
4. Set **Source** to **Deploy from a branch**.
5. Choose:
   - Branch: `main`
   - Folder: `/root`
6. Save.
7. GitHub will give you a Pages URL.

## Privacy note

The page reads selected files using the browser File API. It does not upload files or send video data anywhere.

## Browser support

Use a current version of Chrome or Microsoft Edge.

## Search visibility

This package includes `noindex` meta tags in `index.html` for general robots, Googlebot and Bingbot. This asks search engines not to index the hosted page.

Important: `noindex` is not access control. A public GitHub Pages URL is still public to anyone with the link. A public GitHub repository may also be visible through GitHub search.

For the lowest discoverability on a public GitHub Pages setup:

- Do not add a repo description or topics.
- Do not link to the Pages URL from public pages.
- Do not submit a sitemap.
- Use an unbranded, non-obvious repo name.
- Keep the README minimal if the repo is public.

For actual privacy, use a private GitHub Pages site under GitHub Enterprise Cloud, or host the static files behind company authentication.
