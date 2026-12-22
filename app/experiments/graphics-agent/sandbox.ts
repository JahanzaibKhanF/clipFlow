// Ported from docs/ai-audit/prototypes/graphics-agent-prototype.html, unweakened: dangerous
// globals are removed from the Worker's scope BEFORE any model code loads, model code is
// loaded via new Function(...) (never eval on the main thread), and every render/load call
// has a hard timeout that kills and respawns the Worker.
//
// HELPERS below are new for M2: a small set of GENERIC drawing primitives (no subject-specific
// content) made available as plain global functions inside the Worker, declared before any
// model code loads so new Function(...)-created code can call them by name (functions created
// via the Function constructor run in the Worker's global scope, which includes these).
const HELPERS_SRC = `
function phase(t, period) { period = period || 1; var p = t % period; if (p < 0) p += period; return p / period; }
function fillEllipse(ctx, cx, cy, rx, ry, rotation) {
  ctx.beginPath(); ctx.ellipse(cx, cy, Math.abs(rx), Math.abs(ry), rotation || 0, 0, Math.PI * 2); ctx.fill();
}
function roundedLimb(ctx, x1, y1, x2, y2, width) {
  var dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len * (width / 2), ny = dx / len * (width / 2);
  ctx.beginPath();
  ctx.moveTo(x1 + nx, y1 + ny);
  ctx.lineTo(x2 + nx, y2 + ny);
  ctx.arc(x2, y2, width / 2, Math.atan2(ny, nx), Math.atan2(-ny, -nx));
  ctx.lineTo(x1 - nx, y1 - ny);
  ctx.arc(x1, y1, width / 2, Math.atan2(-ny, -nx), Math.atan2(ny, nx));
  ctx.closePath();
  ctx.fill();
}
function smoothPath(ctx, points, closed) {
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
let ctx = null, canvas = null, fn = null, W = 0, H = 0;
self.onmessage = (ev) => {
  const m = ev.data;
  if (m.cmd === 'load') {
    try {
      W = m.w; H = m.h;
      canvas = new OC(W, H);
      ctx = canvas.getContext('2d');
      fn = new Function(m.code + '\\n;return (typeof draw === "function") ? draw : null;')();
      if (!fn) throw new Error('Code must define function draw(ctx, t, w, h)');
      post({ id: m.id, ok: true });
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  } else if (m.cmd === 'render') {
    try {
      ctx.save(); ctx.clearRect(0, 0, W, H);
      fn(ctx, m.t, W, H);
      ctx.restore();
      const bmp = canvas.transferToImageBitmap();
      post({ id: m.id, ok: true, bmp }, [bmp]);
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  }
};
`;

// This real page (unlike the static prototype) also needs to call its own /api route, so the
// Worker cannot simply inherit the top-level page's CSP the way the prototype's standalone demo
// did — that page had no network needs of its own. Hosting the Worker inside an opaque-origin
// sandboxed iframe (sandbox="allow-scripts", deliberately WITHOUT allow-same-origin) with its
// OWN strict CSP meta tag gives the sandbox real network isolation without touching the parent
// page's own fetches at all — stronger isolation than the prototype's flat demo, not weaker.
// Bridged to the parent purely via postMessage (works regardless of origin, by design).
export const IFRAME_SRC_DOC = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'">
</head><body><script>
(function(){
  'use strict';
  var W = 640, H = 360, FRAME_TIMEOUT_MS = 1500;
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
        window.parent.postMessage({ rid: m.rid, ok: r.ok, error: r.error, killed: !!r.killed }, '*');
      });
    } else if (m.cmd === 'render') {
      sb.call({ cmd: 'render', t: m.t }).then(function (r) {
        if (r.ok) window.parent.postMessage({ rid: m.rid, ok: true, bmp: r.bmp }, '*', [r.bmp]);
        else window.parent.postMessage({ rid: m.rid, ok: false, error: r.error, killed: !!r.killed }, '*');
      });
    }
  });
})();
</script></body></html>`;

export type SandboxResult = { ok: true; bmp?: ImageBitmap } | { ok: false; error: string; killed: boolean };
