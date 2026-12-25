// The region-picker overlay page (specs/qrsync R11, 2026-12-22 revision,
// E16f): one self-contained HTML document — the grabbed frame letterboxed
// with its aspect ratio preserved, a crosshair cursor, a bright dashed drag
// rectangle with everything outside it dimmed, Esc to cancel. It is handed to
// the overlay window as a `data:text/html` URL, so nothing is read from disk
// and the page has no origin of its own; the only thing it can do is report
// the finished drag (or a cancel) through `window.infiniaRegionPicker`, the
// two-function bridge the overlay preload exposes. The drag geometry is sent
// raw (both corners + the frame's on-screen box); the normalization, the 2%
// usability threshold and the clamping live in main/region-picker.ts where
// they are unit-testable.

/** The drag corner or pointer position, in overlay page pixels. */
interface OverlayPoint {
  x: number
  y: number
}

/** Builds the overlay page with the grabbed frame embedded as a data URL. */
export function overlayPageHtml(frameDataUrl: string): string {
  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>select region</title>
<style>
  html, body {
    margin: 0; width: 100%; height: 100%; overflow: hidden;
    background: transparent; cursor: crosshair;
    user-select: none; -webkit-user-select: none;
  }
  body { display: flex; align-items: center; justify-content: center; }
  #frame { max-width: 100%; max-height: 100%; -webkit-user-drag: none; }
  #select {
    position: fixed; display: none; pointer-events: none;
    border: 2px dashed #ffd60a;
    box-shadow: 0 0 0 200000px rgba(0, 0, 0, 0.45);
  }
</style>
</head>
<body>
<img id="frame" alt="" draggable="false" src="${frameDataUrl}">
<div id="select"></div>
<script>
  'use strict';
  var frame = document.getElementById('frame');
  var select = document.getElementById('select');
  var start = null;
  function pointOf(event) { return { x: event.clientX, y: event.clientY }; }
  function boxOf(element) {
    var rect = element.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  }
  function draw(rect) {
    select.style.left = rect.x + 'px';
    select.style.top = rect.y + 'px';
    select.style.width = rect.width + 'px';
    select.style.height = rect.height + 'px';
    select.style.display = 'block';
  }
  window.addEventListener('mousedown', function (event) {
    if (event.button !== 0) return;
    start = pointOf(event);
  });
  window.addEventListener('mousemove', function (event) {
    if (start === null) return;
    var point = pointOf(event);
    draw({
      x: Math.min(start.x, point.x), y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x), height: Math.abs(point.y - start.y),
    });
  });
  window.addEventListener('mouseup', function (event) {
    if (start === null) return;
    var report = { frame: boxOf(frame), start: start, end: pointOf(event) };
    start = null;
    select.style.display = 'none';
    window.infiniaRegionPicker.report(report);
  });
  window.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') window.infiniaRegionPicker.cancel();
  });
  window.addEventListener('contextmenu', function (event) { event.preventDefault(); });
</script>
</body>
</html>
`
  return html
}

/**
 * The overlay page as a `data:` URL — self-contained (works identically in
 * dev and packaged builds, no ASAR path juggling), same-origin-free, and
 * usable with the hardened `webPreferences` the overlay shares with the main
 * window (contextIsolation on, no Node integration, sandbox on).
 */
export function overlayPageUrl(frameDataUrl: string): string {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(overlayPageHtml(frameDataUrl))
}
