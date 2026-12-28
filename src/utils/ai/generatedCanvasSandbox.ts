/**
 * GeneratedCanvasSandbox — promoted from app/experiments/graphics-agent/sandbox.ts
 * (Graphics Agent Milestone 1/2) so Milestone 3 (a generated-canvas layer on the real
 * editor timeline) can reuse the EXACT same isolation guarantees, unweakened:
 *   - dangerous globals (fetch, XMLHttpRequest, document, localStorage, etc.) are
 *     stripped from the Worker's scope BEFORE any model code loads;
 *   - model code is loaded via `new Function(...)` inside that Worker, never `eval`
 *     on the main thread;
 *   - every render/load call has a hard per-call timeout that kills and respawns
 *     the Worker;
 *   - the Worker itself is hosted inside an opaque-origin sandboxed iframe
 *     (sandbox="allow-scripts", deliberately WITHOUT allow-same-origin) with its own
 *     strict CSP meta tag, bridged to the host page purely via postMessage — the
 *     model's code can never reach `document`, `localStorage`, `fetch`, or the parent
 *     page, regardless of what runs inside it.
 *
 * Two sizes are involved. The AUTHORING size (`buildIframeSrcDoc(width, height)`) is the
 * canvas the code was written for; draw() always gets it as w/h, so fixed pixel sizes in
 * the code mean the same thing everywhere. The OUTPUT size is passed per render; the
 * worker scales the context to it, so a large layer is drawn sharp, not upscaled.
 * `GeneratedCanvasSandbox` is
 * a small class wrapping one iframe + its own postMessage request/response bridge, so
 * the editor can run several independent sandboxes (one per layer) side by side.
 */
import type { GeneratedCanvasDetails } from "../../types/types";

/** Canvas size the experiments page renders at, and the default for layers that don't store one. */
export const AUTHOR_WIDTH = 640;
export const AUTHOR_HEIGHT = 360;

export const HELPERS_SRC = `
function phase(t, period) { period = period || 1; var p = t % period; if (p < 0) p += period; return p / period; }
function fillEllipse(ctx, cx, cy, rx, ry, rotation) {
  ctx.beginPath(); ctx.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), rotation || 0, 0, Math.PI * 2); ctx.fill();
}
function roundedLimb(ctx, x1, y1, x2, y2, width) {
  var dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len * (width / 2), ny = dx / len * (width / 2);
  ctx.beginPath();
  ctx.moveTo(x1 + nx, y1 + ny);
  ctx.lineTo(x2 + nx, y2 + ny);
  ctx.arc(x2, y2, width / 2, Math.atan2(ny, nx), Math.atan2(-ny, -nx), true);
  ctx.lineTo(x1 - nx, y1 - ny);
  ctx.arc(x1, y1, width / 2, Math.atan2(-ny, -nx), Math.atan2(ny, nx), true);
  ctx.closePath();
  ctx.fill();
}
function pts(list) { return (list || []).map(function (p) { return Array.isArray(p) ? { x: p[0], y: p[1] } : p; }); }
function smoothPath(ctx, points, closed) {
  points = pts(points);
  if (!points || points.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  var n = points.length;
  for (var i = 0; i < (closed ? n : n - 1); i++) {
    var p0 = points[i], p1 = points[(i + 1) % n];
    var midX = (p0.x + p1.x) / 2, midY = (p0.y + p1.y) / 2;
    ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
  }
  if (closed) ctx.closePath();
}
function smoothShape(ctx, points) {
  points = pts(points);
  var n = points.length; if (n < 3) return;
  var at = function (i) { return points[(i + n) % n]; };
  ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y);
  for (var i = 0; i < n; i++) {
    var a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
    ctx.bezierCurveTo(b.x + (c.x - a.x) / 6, b.y + (c.y - a.y) / 6, c.x - (d.x - b.x) / 6, c.y - (d.y - b.y) / 6, c.x, c.y);
  }
  ctx.closePath();
}
function taperedLimb(ctx, x1, y1, x2, y2, w1, w2) {
  var r1 = Math.abs(w1) / 2, r2 = Math.abs(w2) / 2, len = Math.hypot(x2 - x1, y2 - y1), dir = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  if (len <= Math.abs(r1 - r2)) { var big = r1 > r2; ctx.arc(big ? x1 : x2, big ? y1 : y2, Math.max(r1, r2), 0, Math.PI * 2); }
  else { var a = Math.acos((r1 - r2) / len); ctx.arc(x1, y1, r1, dir + a, dir - a + Math.PI * 2); ctx.arc(x2, y2, r2, dir - a, dir + a); ctx.closePath(); }
  ctx.fill();
}
function jointedLimb(ctx, x, y, angle1, len1, bend, len2, w1, w2) {
  var a2 = angle1 + bend, jx = x + Math.sin(angle1) * len1, jy = y + Math.cos(angle1) * len1;
  var ex = jx + Math.sin(a2) * len2, ey = jy + Math.cos(a2) * len2, mid = (w1 + w2) / 2;
  taperedLimb(ctx, x, y, jx, jy, w1, mid); taperedLimb(ctx, jx, jy, ex, ey, mid, w2);
  return { jointX: jx, jointY: jy, endX: ex, endY: ey, angle: a2 };
}
function stops(g, colors) { for (var i = 0; i < colors.length; i++) g.addColorStop(colors.length > 1 ? i / (colors.length - 1) : 0, colors[i]); return g; }
function linearFill(ctx, x1, y1, x2, y2, colors) { return stops(ctx.createLinearGradient(x1, y1, x2, y2), colors); }
function radialFill(ctx, x, y, r, colors) { return stops(ctx.createRadialGradient(x, y, 0, x, y, Math.max(0.01, r)), colors); }
function softShadow(ctx, cx, cy, rx, ry, alpha) {
  var a = alpha === undefined ? 0.35 : alpha;
  ctx.save(); ctx.translate(cx, cy); ctx.scale(Math.max(0.01, Math.abs(rx)), Math.max(0.01, Math.abs(ry)));
  ctx.fillStyle = radialFill(ctx, 0, 0, 1, ['rgba(0,0,0,' + a + ')', 'rgba(0,0,0,' + a * 0.6 + ')', 'rgba(0,0,0,0)']);
  ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill(); ctx.restore();
}
function outline(ctx, color, width) { ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.strokeStyle = color; ctx.lineWidth = width || 2; ctx.stroke(); ctx.restore(); }
function tint(hex, k) {
  var m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return hex;
  var to = k > 0 ? 255 : 0, a = Math.abs(k), out = 'rgb(';
  for (var i = 0; i < 3; i++) { var c = parseInt(m[1].substr(i * 2, 2), 16); out += Math.round(c + (to - c) * a) + (i < 2 ? ',' : ')'); }
  return out;
}
function paintPath(ctx, top, bottom, color, lineColor) {
  ctx.save(); ctx.fillStyle = linearFill(ctx, 0, top, 0, bottom, [tint(color, 0.25), color, tint(color, -0.2)]); ctx.fill(); ctx.restore();
  if (lineColor) outline(ctx, lineColor, 2.5);
}
function paintShape(ctx, points, color, lineColor) {
  points = pts(points);
  if (points.length < 3) return;
  var ys = points.map(function (p) { return p.y; });
  smoothShape(ctx, points); paintPath(ctx, Math.min.apply(null, ys), Math.max.apply(null, ys), color, lineColor);
}
function paintPolygon(ctx, points, radius, color, lineColor) {
  points = pts(points);
  var n = points.length; if (n < 3) return;
  var a = points[n - 1], ys = points.map(function (p) { return p.y; });
  ctx.beginPath(); ctx.moveTo((a.x + points[0].x) / 2, (a.y + points[0].y) / 2);
  for (var i = 0; i < n; i++) {
    var p = points[i], q = points[(i + 1) % n], o = points[(i + n - 1) % n];
    var r = Math.min(Math.abs(radius || 0), Math.hypot(q.x - p.x, q.y - p.y) / 2.5, Math.hypot(o.x - p.x, o.y - p.y) / 2.5);
    ctx.arcTo(p.x, p.y, q.x, q.y, r);
  }
  ctx.closePath(); paintPath(ctx, Math.min.apply(null, ys), Math.max.apply(null, ys), color, lineColor);
}
function paintEllipse(ctx, cx, cy, rx, ry, rotation, color, lineColor) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, rotation || 0, 0, Math.PI * 2); paintPath(ctx, cy - ry, cy + ry, color, lineColor);
}
function ease(u) { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); }
function gait(t, period, offset) {
  var p = phase(t + (offset || 0) * (period || 1), period);
  if (p < 0.5) return { swing: 1 - 4 * p, lift: 0 };
  var u = (p - 0.5) * 2;
  return { swing: -1 + 2 * ease(u), lift: Math.sin(Math.PI * u) };
}
`;

export const WORKER_SRC = `
${HELPERS_SRC}
const post = self.postMessage.bind(self);
const OC = OffscreenCanvas;
const BLOCK = ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','indexedDB','caches',
  'Worker','SharedWorker','BroadcastChannel','WebTransport','localStorage','sessionStorage','document','window'];
for (const k of BLOCK) {
  try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); }
  catch (e) { try { self[k] = undefined; } catch (_) {} }
}
let ctx = null, canvas = null, fn = null, subjectFn = null, W = 0, H = 0, SX = 1, SY = 1, OX = 0, OY = 0, setCTM = null;
// Shadows and px filters ignore the context transform, and setTransform/resetTransform
// replace it. Shadow those members on this one context so scaled output still matches
// what the code draws at its authoring size.
function adaptContext(c) {
  const proto = Object.getPrototypeOf(c);
  setCTM = c.setTransform.bind(c);
  const getCTM = c.getTransform && c.getTransform.bind(c);
  c.resetTransform = () => setCTM(SX, 0, 0, SY, OX, OY);
  c.setTransform = (...a) => {
    setCTM(SX, 0, 0, SY, OX, OY);
    if (a.length >= 6) c.transform(...a);
    else if (a[0]) { const m = DOMMatrix.fromMatrix(a[0]); c.transform(m.a, m.b, m.c, m.d, m.e, m.f); }
  };
  if (getCTM) c.getTransform = () => new DOMMatrix([1 / SX, 0, 0, 1 / SY, -OX / SX, -OY / SY]).multiply(getCTM());
  const scaled = (name, scale) => {
    const d = Object.getOwnPropertyDescriptor(proto, name); if (!d || !d.set) return;
    Object.defineProperty(c, name, { get: () => d.get.call(c) / scale(), set: (v) => d.set.call(c, v * scale()) });
  };
  scaled('shadowBlur', () => Math.sqrt(SX * SY)); scaled('shadowOffsetX', () => SX); scaled('shadowOffsetY', () => SY);
  const f = Object.getOwnPropertyDescriptor(proto, 'filter');
  if (f && f.set) {
    let value = 'none';
    Object.defineProperty(c, 'filter', { get: () => value, set: (v) => {
      value = v; f.set.call(c, String(v).replace(/(-?[\\d.]+)px/g, (_, n) => n * Math.sqrt(SX * SY) + 'px'));
    } });
  }
  Object.defineProperty(c, 'canvas', { value: Object.freeze({ width: W, height: H }) });
}
self.onmessage = (ev) => {
  const m = ev.data;
  if (m.cmd === 'load') {
    try {
      W = m.w; H = m.h;
      canvas = new OC(W, H);
      ctx = canvas.getContext('2d');
      adaptContext(ctx);
      const made = new Function(m.code + '\\n;return { draw: typeof draw === "function" ? draw : null, subject: typeof drawSubject === "function" ? drawSubject : null };')();
      fn = made.draw; subjectFn = made.subject;
      if (!fn) throw new Error('Code must define function draw(ctx, t, w, h)');
      post({ id: m.id, ok: true, hasSubject: !!subjectFn });
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  } else if (m.cmd === 'render') {
    try {
      const ow = m.ow || W, oh = m.oh || H;
      if (canvas.width !== ow || canvas.height !== oh) { canvas.width = ow; canvas.height = oh; }
      // Measuring: drawSubject() alone on a transparent canvas, with 'pad' extra frame sizes
      // on every side so anything outside the visible frame can be seen.
      const pad = m.subject ? m.pad || 0 : 0;
      if (m.subject && !subjectFn) throw new Error('Code has no drawSubject(ctx, t, w, h)');
      SX = ow / (W * (1 + 2 * pad)); SY = oh / (H * (1 + 2 * pad)); OX = pad * W * SX; OY = pad * H * SY;
      // Code split into its own small functions sometimes reads t, w or h without passing them on.
      self.t = m.t; self.w = W; self.h = H;
      ctx.save(); setCTM(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, ow, oh); setCTM(SX, 0, 0, SY, OX, OY);
      (m.subject ? subjectFn : fn)(ctx, m.t, W, H);
      ctx.restore();
      const bmp = canvas.transferToImageBitmap();
      post({ id: m.id, ok: true, bmp }, [bmp]);
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  }
};
`;

const FRAME_TIMEOUT_MS = 1500;
// Outer safety net, strictly ABOVE (never replacing) the iframe's own
// FRAME_TIMEOUT_MS kill-and-respawn logic below — guards only against the iframe
// itself never responding at all (e.g. the whole frame failing to load), so a
// caller (the export loop in particular) can never hang forever on one layer.
const OUTER_TIMEOUT_MS = FRAME_TIMEOUT_MS + 1500;
// How long the iframe may take to load its srcdoc and announce itself (see `ready`
// below). Separate from the per-call timeouts, which only start once it is listening.
const READY_TIMEOUT_MS = 10000;

// Builds the sandboxed iframe's full srcdoc HTML. `width`/`height` are the authoring
// size passed to draw(); clamped to sane positive integers so a
// bad value can never get templated into the generated HTML/JS as anything other
// than a number literal.
export function buildIframeSrcDoc(width: number, height: number): string {
  const w = Math.max(1, Math.round(Number.isFinite(width) ? width : 640));
  const h = Math.max(1, Math.round(Number.isFinite(height) ? height : 360));
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'">
</head><body><script>
(function(){
  'use strict';
  var W = ${w}, H = ${h}, FRAME_TIMEOUT_MS = ${FRAME_TIMEOUT_MS};
  function Sandbox() { this.nextId = 1; this.pending = new Map(); this.spawn(); }
  Sandbox.prototype.spawn = function () {
    var url = URL.createObjectURL(new Blob([${JSON.stringify(WORKER_SRC)}], { type: 'text/javascript' }));
    this.worker = new Worker(url); URL.revokeObjectURL(url);
    var self2 = this;
    this.worker.onmessage = function (ev) {
      var p = self2.pending.get(ev.data.id); if (!p) return;
      self2.pending.delete(ev.data.id); clearTimeout(p.timer); p.resolve(ev.data);
    };
    this.worker.onerror = function (ev) { ev.preventDefault(); };
  };
  Sandbox.prototype.kill = function (reason) {
    this.worker.terminate();
    for (var entry of this.pending) { clearTimeout(entry[1].timer); entry[1].resolve({ ok: false, error: reason, killed: true }); }
    this.pending.clear(); this.spawn();
  };
  Sandbox.prototype.call = function (msg, transfer) {
    var self2 = this;
    return new Promise(function (resolve) {
      var id = self2.nextId++;
      var timer = setTimeout(function () { self2.kill('Terminated: code did not finish within ' + FRAME_TIMEOUT_MS + ' ms'); }, FRAME_TIMEOUT_MS);
      self2.pending.set(id, { resolve: resolve, timer: timer });
      self2.worker.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  };
  var sb = new Sandbox();
  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.cmd === 'load') {
      sb.call({ cmd: 'load', code: m.code, w: W, h: H }).then(function (r) {
        window.parent.postMessage({ rid: m.rid, ok: r.ok, error: r.error, killed: !!r.killed, hasSubject: r.hasSubject }, '*');
      });
    } else if (m.cmd === 'render') {
      sb.call({ cmd: 'render', t: m.t, ow: m.ow, oh: m.oh, subject: m.subject, pad: m.pad }).then(function (r) {
        if (r.ok) window.parent.postMessage({ rid: m.rid, ok: true, bmp: r.bmp }, '*', [r.bmp]);
        else window.parent.postMessage({ rid: m.rid, ok: false, error: r.error, killed: !!r.killed }, '*');
      });
    }
  });
  // Announce that the listener above exists. Anything the host posts before this point
  // is delivered to the iframe's initial about:blank document and silently lost.
  window.parent.postMessage({ ready: true }, '*');
})();
</script></body></html>`;
}

export type SandboxResult = { ok: true; bmp?: ImageBitmap; hasSubject?: boolean } | { ok: false; error: string; killed: boolean };

type SandboxCommand = { cmd: "load"; code: string } | { cmd: "render"; t: number; ow?: number; oh?: number };

// Longest output edge the worker will rasterize; a larger layer is upscaled from this.
const MAX_OUTPUT_EDGE = 4096;

/**
 * One independent sandbox: its own hidden opaque-origin iframe + its own
 * postMessage request/response bridge, correlated by a per-instance request id.
 * Several instances can run side by side (one per generated-canvas layer) without
 * cross-talk — each instance only resolves messages whose `event.source` is its
 * own iframe's `contentWindow`.
 */
export class GeneratedCanvasSandbox {
  private width: number;
  private height: number;
  private iframe: HTMLIFrameElement | null = null;
  private pending = new Map<number, (r: SandboxResult) => void>();
  private nextRid = 1;
  private ready: Promise<boolean> = Promise.resolve(false);
  private settleReady: (ok: boolean) => void = () => {};
  private reported = false;
  private onMessage = (ev: MessageEvent) => {
    if (!this.iframe || ev.source !== this.iframe.contentWindow) return;
    const m = ev.data;
    if (!m || typeof m !== "object") return;
    if (m.ready === true) { this.settleReady(true); return; }
    if (typeof m.rid !== "number") return;
    const resolve = this.pending.get(m.rid);
    if (!resolve) return;
    this.pending.delete(m.rid);
    resolve(m.ok ? { ok: true, bmp: m.bmp } : { ok: false, error: m.error, killed: !!m.killed });
  };

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  private ensureIframe(): HTMLIFrameElement {
    if (this.iframe) return this.iframe;
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.setAttribute("aria-hidden", "true");
    f.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none;";
    f.srcdoc = buildIframeSrcDoc(this.width, this.height);
    this.ready = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), READY_TIMEOUT_MS);
      this.settleReady = (ok) => { clearTimeout(timer); resolve(ok); };
    });
    this.iframe = f;
    window.addEventListener("message", this.onMessage);
    document.body.appendChild(f);
    return f;
  }

  private async call(msg: SandboxCommand): Promise<SandboxResult> {
    const iframe = this.ensureIframe();
    const isReady = await this.ready;
    // Disposed while waiting (StrictMode unmount, layer deleted): expected, not an error.
    if (this.iframe !== iframe) return { ok: false, error: "Sandbox disposed", killed: true };
    const result: SandboxResult = isReady
      ? await this.send(iframe, msg)
      : { ok: false, error: `Sandbox iframe did not become ready within ${READY_TIMEOUT_MS} ms`, killed: true };
    // One error per load(), so a layer failing on every frame can't flood the console.
    if (!result.ok && this.iframe === iframe && !this.reported) {
      this.reported = true;
      console.error(`[generated-canvas] Sandbox ${msg.cmd} failed: ${result.error}`);
    }
    return result;
  }

  private send(iframe: HTMLIFrameElement, msg: SandboxCommand): Promise<SandboxResult> {
    return new Promise((resolve) => {
      const rid = this.nextRid++;
      let settled = false;
      const settle = (r: SandboxResult) => {
        if (settled) return;
        settled = true;
        this.pending.delete(rid);
        resolve(r);
      };
      const outerTimer = setTimeout(() => settle({ ok: false, error: "Sandbox unresponsive", killed: true }), OUTER_TIMEOUT_MS);
      this.pending.set(rid, (r) => { clearTimeout(outerTimer); settle(r); });
      iframe.contentWindow?.postMessage({ ...msg, rid }, "*");
    });
  }

  load(code: string): Promise<SandboxResult> { this.reported = false; return this.call({ cmd: "load", code }); }
  /** Renders draw(ctx, t, authoring w, authoring h), rasterized at outWidth x outHeight. */
  render(t: number, outWidth = this.width, outHeight = this.height): Promise<SandboxResult> {
    const fit = Math.min(1, MAX_OUTPUT_EDGE / Math.max(outWidth, outHeight));
    const px = (n: number) => Math.max(1, Math.round(n * fit) || 1);
    return this.call({ cmd: "render", t, ow: px(outWidth), oh: px(outHeight) });
  }

  dispose() {
    window.removeEventListener("message", this.onMessage);
    this.iframe?.remove();
    this.iframe = null;
    this.settleReady(false);
    for (const resolve of [...this.pending.values()]) resolve({ ok: false, error: "Sandbox disposed", killed: true });
    this.pending.clear();
  }
}

/** The one way preview and export create a layer's sandbox and render its frames. */
export function createLayerSandbox(gc: GeneratedCanvasDetails): GeneratedCanvasSandbox {
  return new GeneratedCanvasSandbox(gc.authorWidth || AUTHOR_WIDTH, gc.authorHeight || AUTHOR_HEIGHT);
}
export function renderLayerFrame(sandbox: GeneratedCanvasSandbox, gc: GeneratedCanvasDetails, t: number): Promise<SandboxResult> {
  return sandbox.render(t, gc.width, gc.height);
}
