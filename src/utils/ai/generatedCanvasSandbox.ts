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
 *
 * Code that defines `build(THREE, w, h)` instead of `draw` is a 3D drawing: same iframe, same
 * CSP, another worker (threeSandbox.ts, imported only then). Callers need not know the kind.
 */
import type { GeneratedCanvasDetails } from "../../types/types";

/** Canvas size the experiments page renders at, and the default for layers that don't store one. */
export const AUTHOR_WIDTH = 640;
export const AUTHOR_HEIGHT = 360;

/** True for a 3D drawing. Comments are ignored; the code itself is the only mark, so saved layers need no new field. */
export const isThreeCode = (code: string) => /\bfunction\s+build\s*\(\s*THREE\b/.test(code.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ""));

/** True when a 3D drawing uses the library, also as `const { model } = LIB` or handed to another function. Older drawings never do. */
export const usesLibrary = (code: string) => /\bLIB\b/.test(code.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "").replace(/\bfunction\s+build\s*\([^)]*\)/, ""));

/**
 * How long a movement takes. Most drawings repeat every 3 seconds (`periodSeconds` of the layer). One that has a
 * beginning and an end plays once, and its first line says for how many seconds: "// once: 8". The server writes that
 * line (`markOnce`), never the AI, so sandbox, review, preview, export and a later change all read the same length.
 */
export const ONCE = { min: 3, max: 12, usual: 8 };
export function onceSeconds(code: string): number | undefined {
  const said = Number(/^\s*\/\/ once: (\d+(?:\.\d+)?)[ \t]*(?:\r?\n|$)/.exec(code)?.[1]);
  return said >= ONCE.min && said <= ONCE.max ? said : undefined;
}
/** A length this can have, or undefined when it is no number. */
export const onceLength = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(ONCE.max, Math.max(ONCE.min, v)) * 10) / 10 : undefined);
/** The code with its mark, or without any. */
export const markOnce = (code: string, seconds?: number): string => (seconds ? `// once: ${seconds}\n` : "") + code.replace(/^(?:\s*\/\/ once:[^\n]*(?:\n|$))+/, "");

type Timed = Pick<GeneratedCanvasDetails, "code" | "startTime" | "periodSeconds" | "movementStart">;
/** Seconds until the movement repeats or ends. */
export const passSeconds = (gc: Timed) => onceSeconds(gc.code) ?? gc.periodSeconds ?? 3;
/**
 * The drawing's own time at a moment of the video, for preview and export. A movement that plays once is cut like a
 * video when its layer is made shorter; before its beginning and after its end the first and the last picture stay.
 */
export function layerTime(gc: Timed, t: number): number {
  const elapsed = (t * 1000 - gc.startTime * 1000) / 1000, once = onceSeconds(gc.code);
  if (once) return Math.min(once, Math.max(0, elapsed + (gc.movementStart ?? 0)));
  const period = gc.periodSeconds ?? 3, phase = elapsed % period;
  return phase < 0 ? phase + period : phase;
}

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
function smoothPath(ctx, points, closed) {
  if (!points || points.length < 2) return;
  points = points.map(function (p) { return Array.isArray(p) ? { x: p[0], y: p[1] } : p; });
  var n = points.length, end = points[n - 1];
  ctx.beginPath();
  if (closed) ctx.moveTo((end.x + points[0].x) / 2, (end.y + points[0].y) / 2);
  else ctx.moveTo(points[0].x, points[0].y);
  for (var i = 0; i < (closed ? n : n - 1); i++) {
    var p0 = points[i], p1 = points[(i + 1) % n];
    var midX = (p0.x + p1.x) / 2, midY = (p0.y + p1.y) / 2;
    ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
  }
  if (closed) ctx.closePath(); else ctx.lineTo(end.x, end.y);
}
`;

const BLOCK_SRC = `const BLOCK = ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','indexedDB','caches',
  'Worker','SharedWorker','BroadcastChannel','WebTransport','localStorage','sessionStorage','document','window'];
for (const k of BLOCK) {
  try { Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false }); }
  catch (e) { try { self[k] = undefined; } catch (_) {} }
}`;

export const WORKER_SRC = `
${HELPERS_SRC}
const post = self.postMessage.bind(self);
const OC = OffscreenCanvas;
${BLOCK_SRC}
let ctx = null, canvas = null, fn = null, W = 0, H = 0, SX = 1, SY = 1, setCTM = null;
// Shadows and px filters ignore the context transform, and setTransform/resetTransform
// replace it. Shadow those members on this one context so scaled output still matches
// what the code draws at its authoring size.
function adaptContext(c) {
  const proto = Object.getPrototypeOf(c);
  setCTM = c.setTransform.bind(c);
  const getCTM = c.getTransform && c.getTransform.bind(c);
  c.resetTransform = () => setCTM(SX, 0, 0, SY, 0, 0);
  c.setTransform = (...a) => {
    setCTM(SX, 0, 0, SY, 0, 0);
    if (a.length >= 6) c.transform(...a);
    else if (a[0]) { const m = DOMMatrix.fromMatrix(a[0]); c.transform(m.a, m.b, m.c, m.d, m.e, m.f); }
  };
  if (getCTM) c.getTransform = () => new DOMMatrix([1 / SX, 0, 0, 1 / SY, 0, 0]).multiply(getCTM());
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
      fn = new Function(m.code + '\\n;return (typeof draw === "function") ? draw : null;')();
      if (!fn) throw new Error('Code must define function draw(ctx, t, w, h)');
      post({ id: m.id, ok: true });
    } catch (e) { post({ id: m.id, ok: false, error: String(e && e.message || e) }); }
  } else if (m.cmd === 'render') {
    try {
      const ow = m.ow || W, oh = m.oh || H;
      if (canvas.width !== ow || canvas.height !== oh) { canvas.width = ow; canvas.height = oh; }
      SX = ow / W; SY = oh / H;
      ctx.save(); setCTM(SX, 0, 0, SY, 0, 0); ctx.clearRect(0, 0, W, H);
      fn(ctx, m.t, W, H);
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
export function buildIframeSrcDoc(width: number, height: number, three?: { worker: string; loadMs: number; frameMs: number }): string {
  const w = Math.max(1, Math.round(Number.isFinite(width) ? width : 640));
  const h = Math.max(1, Math.round(Number.isFinite(height) ? height : 360));
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'">
</head><body><script>
(function(){
  'use strict';
  var W = ${w}, H = ${h}, FRAME_TIMEOUT_MS = ${three?.frameMs ?? FRAME_TIMEOUT_MS}, LOAD_TIMEOUT_MS = ${three?.loadMs ?? FRAME_TIMEOUT_MS}, used = false;
  function Sandbox() { this.nextId = 1; this.pending = new Map(); this.spawn(); }
  Sandbox.prototype.spawn = function () {
    var url = URL.createObjectURL(new Blob([${JSON.stringify(three?.worker ?? WORKER_SRC)}], { type: 'text/javascript' }));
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
      var id = self2.nextId++, limit = msg.cmd === 'load' ? LOAD_TIMEOUT_MS : FRAME_TIMEOUT_MS;
      var timer = setTimeout(function () { self2.kill('Terminated: code did not finish within ' + limit + ' ms'); }, limit);
      self2.pending.set(id, { resolve: resolve, timer: timer });
      self2.worker.postMessage(Object.assign({}, msg, { id: id }), transfer || []);
    });
  };
  var sb = new Sandbox();
  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || typeof m !== 'object') return;
    if (m.cmd === 'load') {
      // 3D code gets a new worker each time: nothing of the last scene stays in memory.
      if (m.lib && used) sb.kill('Replaced by newer code');
      used = true;
      sb.call({ cmd: 'load', code: m.code, lib: m.lib, library: m.library, film: m.film, soft: m.soft, seconds: m.seconds, w: W, h: H }).then(function (r) {
        window.parent.postMessage({ rid: m.rid, ok: r.ok, error: r.error, killed: !!r.killed, unavailable: !!r.unavailable, notes: r.notes, stepped: r.stepped, film: r.film }, '*');
      });
    } else if (m.cmd === 'render') {
      sb.call({ cmd: 'render', t: m.t, ow: m.ow, oh: m.oh, q: m.q }).then(function (r) {
        if (r.ok) window.parent.postMessage({ rid: m.rid, ok: true, bmp: r.bmp }, '*', [r.bmp]);
        else window.parent.postMessage({ rid: m.rid, ok: false, error: r.error, killed: !!r.killed, unavailable: !!r.unavailable }, '*');
      });
    } else if (m.cmd === 'free') {
      sb.call({ cmd: 'free' }).then(function () { window.parent.postMessage({ rid: m.rid, ok: true }, '*'); });
    }
  });
  // Announce that the listener above exists. Anything the host posts before this point
  // is delivered to the iframe's initial about:blank document and silently lost.
  window.parent.postMessage({ ready: true }, '*');
})();
</script></body></html>`;
}

export type SandboxResult = { ok: true; bmp?: ImageBitmap; /** 3D: what was left out or added so that it can be shown. */ notes?: string[]; /** 3D: played in steps from the beginning. */ stepped?: boolean } | { ok: false; error: string; killed: boolean; /** 3D cannot run here at all; the code is not to blame. */ unavailable?: boolean };

type Film = "full" | "quick" | "off";
/** How much light and air this computer can show (filmWorker.ts). The first 3D drawing with LIB decides for the page, so preview and export look alike. */
let film: Film | undefined;
/** How much work goes into one 3D picture: while playing, for a resting picture, for the finished video. */
export type Quality = "play" | "still" | "export";
type SandboxCommand = { cmd: "load"; code: string; lib?: string; /** 3D code that uses LIB: its files. */ library?: import("./library").LibraryInput; /** See `film` below. */ film?: Film; /** The parser for a guarded second try, see threeSoften.ts. */ soft?: string; /** 3D: length of the movement. */ seconds?: number } | { cmd: "render"; t: number; ow?: number; oh?: number; q?: Quality };

// Longest output edge the worker will rasterize; a larger layer is upscaled from this.
const MAX_OUTPUT_EDGE = 4096;

/** The library files of a 3D drawing that uses LIB; nothing is loaded for any other. */
const libraryOf = async (code: string) => (usesLibrary(code) ? (await import("./library")).libraryFor(code) : undefined);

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
  // Only for 3D drawings: what threeSandbox.ts gave, the code to load again after a crash, and how often that was needed in a row.
  private three: typeof import("./threeSandbox") | null = null;
  private threeCode = "";
  private soft: string | undefined; // the parser, once this code needed guarding
  /** What was left out of the loaded 3D drawing, or added, so that it can be shown. */ notes: string[] = [];
  private crashes = 0;
  private slow = false; // the last crash was the time limit, not the graphics
  private life = 0; // counts loads and disposals, so late answers of an older one are dropped
  private onMessage = (ev: MessageEvent) => {
    if (!this.iframe || ev.source !== this.iframe.contentWindow) return;
    const m = ev.data;
    if (!m || typeof m !== "object") return;
    if (m.ready === true) { this.settleReady(true); return; }
    if (typeof m.rid !== "number") return;
    const resolve = this.pending.get(m.rid);
    if (!resolve) return;
    this.pending.delete(m.rid);
    if (m.ok && m.film) film ??= m.film;
    resolve(m.ok ? { ok: true, bmp: m.bmp, ...(m.notes?.length ? { notes: m.notes } : {}), ...(m.stepped ? { stepped: true } : {}) } : { ok: false, error: m.error, killed: !!m.killed, ...(m.unavailable ? { unavailable: true } : {}) });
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
    f.srcdoc = buildIframeSrcDoc(this.width, this.height, this.three ? { worker: this.three.threeWorkerSource(BLOCK_SRC), loadMs: this.three.THREE_LOAD_MS, frameMs: this.three.THREE_FRAME_MS } : undefined);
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
    const iframe = this.ensureIframe(), life = this.life;
    const isReady = await this.ready;
    // Disposed while waiting (StrictMode unmount, layer deleted): expected, not an error.
    if (this.iframe !== iframe) return { ok: false, error: "Sandbox disposed", killed: true };
    const result: SandboxResult = isReady
      ? await this.send(iframe, msg)
      : { ok: false, error: `Sandbox iframe did not become ready within ${READY_TIMEOUT_MS} ms`, killed: true };
    if (msg.cmd === "load" && result.ok) this.notes = result.notes ?? [];
    // One error per load(), so a layer failing on every frame can't flood the console.
    // A frame that newer code has just replaced is no error either.
    if (!result.ok && this.iframe === iframe && this.life === life && !this.reported) {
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
      const outerTimer = setTimeout(() => settle({ ok: false, error: "Sandbox unresponsive", killed: true }),
        this.three ? (msg.cmd === "load" ? this.three.THREE_LOAD_MS : this.three.THREE_FRAME_MS) + 1500 : OUTER_TIMEOUT_MS);
      this.pending.set(rid, (r) => { clearTimeout(outerTimer); settle(r); });
      iframe.contentWindow?.postMessage({ ...msg, rid }, "*");
    });
  }

  /** `quiet`: failing is expected (a drawing that is still being written), so nothing goes to the console. */
  load(code: string, quiet = false): Promise<SandboxResult> {
    this.reported = quiet;
    if (isThreeCode(code)) return this.loadThree(code);
    if (this.three) { this.dispose(); this.three = null; } // the sandbox held a 3D drawing before
    return this.call({ cmd: "load", code });
  }
  private async loadThree(code: string): Promise<SandboxResult> {
    const life = ++this.life;
    const failed = (error: string): SandboxResult => ({ ok: false, error, killed: false, unavailable: true });
    let three: typeof import("./threeSandbox"), lib: string, library: Awaited<ReturnType<typeof libraryOf>>;
    try { three = await import("./threeSandbox"); [lib, library] = await Promise.all([three.threeSource(), libraryOf(code)]); }
    catch (e) { return failed(e instanceof Error && e.message.startsWith("The 3D part") ? e.message : "The 3D part of the editor could not be loaded. Check the connection and try again."); }
    if (this.life !== life) return { ok: false, error: "Sandbox disposed", killed: true };
    if (!this.three) { if (this.iframe) this.removeIframe(); this.three = three; }
    this.threeCode = code; this.crashes = 0; this.soft = undefined;
    const quiet = this.reported; this.reported = true;
    let first = await this.call({ cmd: "load", code, lib, library, ...(library ? { film } : {}), seconds: onceSeconds(code) });
    // Too slow once can be a busy computer and not the code: one more try costs less than a repair by the AI.
    if (!first.ok && first.killed && this.iframe && this.life === life) first = await this.reload();
    if (first.ok || first.killed || first.unavailable || this.life !== life) { this.report("load", first, quiet, life); return first; }
    const guarded = await this.guard(life);
    if (!guarded?.ok) this.report("load", first, quiet, life);
    return guarded?.ok ? guarded : first; // the first error says what is really wrong
  }
  /** Loads the same 3D code again with every statement guarded, or undefined when that cannot be tried. */
  private async guard(life: number): Promise<SandboxResult | undefined> {
    const soft = await (await import("./threeSoften")).softenSource(); if (!soft || this.life !== life) return undefined;
    this.soft = soft; return this.reload();
  }
  private async reload(): Promise<SandboxResult> {
    const code = this.threeCode, [lib, library] = await Promise.all([this.three!.threeSource(), libraryOf(code)]);
    return this.call({ cmd: "load", code, lib, library, ...(library ? { film } : {}), soft: this.soft, seconds: onceSeconds(code) });
  }
  /** One error per load(), so a layer failing on every frame can't flood the console. */
  private report(cmd: string, r: SandboxResult, quiet: boolean, life: number) {
    if (r.ok || quiet || this.life !== life || !this.iframe) { this.reported = quiet; return; }
    this.reported = true; console.error(`[generated-canvas] Sandbox ${cmd} failed: ${r.error}`);
  }
  /** Renders one frame (authoring w, h), rasterized at outWidth x outHeight. */
  async render(t: number, outWidth = this.width, outHeight = this.height, quality: Quality = "still"): Promise<SandboxResult> {
    const fit = Math.min(1, (this.three?.THREE_MAX_EDGE ?? MAX_OUTPUT_EDGE) / Math.max(outWidth, outHeight));
    const px = (n: number) => Math.max(1, Math.round(n * fit) || 1);
    const frame: SandboxCommand = { cmd: "render", t, ow: px(outWidth), oh: px(outHeight), ...(this.three ? { q: quality } : {}) };
    const three = this.three;
    if (!three) return this.call(frame);
    // A stopped worker or a lost graphics context takes the scene with it: load it again and try once more.
    // After two crashes in a row it stays off until the next load(), so it cannot keep the computer busy.
    if (this.crashes >= 2) return { ok: false, error: this.slow ? three.TOO_SLOW : three.NO_WEBGL, killed: false, unavailable: true };
    const life = this.life, first = await this.call(frame);
    if (first.ok) { this.crashes = 0; return first; }
    if (this.life !== life) return first;
    if (!(first.killed || first.unavailable)) { // an error that only this moment of the movement has
      if (this.soft || !(await this.guard(life))?.ok) return first;
      const guarded = await this.call(frame); return guarded.ok ? guarded : first;
    }
    this.crashes++; this.slow = !first.unavailable;
    const again = await this.reload();
    if (!again.ok) return again;
    const second = await this.call(frame);
    if (second.ok) this.crashes = 0; else if (this.life === life) { this.crashes++; this.slow = !second.unavailable; }
    return second;
  }

  private removeIframe() {
    const f = this.iframe;
    window.removeEventListener("message", this.onMessage);
    this.iframe = null;
    this.settleReady(false);
    for (const resolve of [...this.pending.values()]) resolve({ ok: false, error: "Sandbox disposed", killed: true });
    this.pending.clear();
    if (!f) return;
    if (!this.three) { f.remove(); return; }
    // Let a 3D worker give its graphics memory back first; removing the iframe then ends it in any case.
    f.contentWindow?.postMessage({ cmd: "free", rid: 0 }, "*");
    setTimeout(() => f.remove(), 250);
  }

  dispose() { this.life++; this.removeIframe(); }
}

/**
 * A drawing that was just tried out and will be shown next: the preview takes this sandbox instead of loading the
 * same code again, which saves one to three seconds in 3D. Only the latest is kept, and only for a short while.
 */
let tried: { code: string; sandbox: GeneratedCanvasSandbox; timer: ReturnType<typeof setTimeout> } | undefined;
export function keepTried(code: string, sandbox: GeneratedCanvasSandbox) {
  takeTried(tried?.code ?? "")?.dispose();
  tried = { code, sandbox, timer: setTimeout(() => takeTried(code)?.dispose(), 30000) };
}
export function takeTried(code: string): GeneratedCanvasSandbox | undefined {
  if (!tried || tried.code !== code) return undefined;
  const { sandbox, timer } = tried; clearTimeout(timer); tried = undefined; return sandbox;
}

/** The one way preview and export create a layer's sandbox, and the export's way to render its frames. */
export function createLayerSandbox(gc: GeneratedCanvasDetails): GeneratedCanvasSandbox {
  return new GeneratedCanvasSandbox(gc.authorWidth || AUTHOR_WIDTH, gc.authorHeight || AUTHOR_HEIGHT);
}
export function renderLayerFrame(sandbox: GeneratedCanvasSandbox, gc: GeneratedCanvasDetails, t: number): Promise<SandboxResult> {
  return sandbox.render(t, gc.width, gc.height, "export");
}
