/** The browser side of an AI Animate job: requests, pictures from the sandbox, and drawings that survive a reload. */
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox, keepTried, onceSeconds } from "./generatedCanvasSandbox";
import { createAnimateJob, type AnimateFrames, type AnimatePorts } from "./animateJob";
import { loadDrawings, removeDrawing, saveDrawing } from "./animateStore";
import { LOOP_SECONDS, cycleTimes } from "./graphicsLoop";
import { resting } from "./resting";

const MAX_IMAGE_CHARS = 300000, TIMES = "clipflow:ai-animate-times";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const canvasOf = (width: number, height: number, often = false) => Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: often })!;
/** All four corners are painted. */
const corners = (ctx: CanvasRenderingContext2D) => { const { width: w, height: h } = ctx.canvas; return [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]].every(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] > 25); };
/** Graphics may be transparent; the reviewer and the small picture need a plain backdrop. */
const onGrey = (ctx: CanvasRenderingContext2D, bmp?: ImageBitmap) => { ctx.fillStyle = "#dfe3e8"; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); if (bmp) ctx.drawImage(bmp, 0, 0, ctx.canvas.width, ctx.canvas.height); };
const thumbOf = (picture: HTMLCanvasElement) => { const small = canvasOf(240, 135); small.drawImage(picture, 0, 0, 240, 135); return small.canvas.toDataURL("image/jpeg", 0.8); };

/**
 * Runs the code and takes pictures. `quick`: somebody waits, so every moment is only tried at a small size; the
 * pictures for the check are made later (`more`), with pauses, because the drawing is playing by then.
 */
const render: AnimatePorts["render"] = (code, quick) => pictures(code, quick ? "quick" : "all");
async function pictures(code: string, how: "quick" | "all" | "calm"): ReturnType<AnimatePorts["render"]> {
  const sandbox = new GeneratedCanvasSandbox(AUTHOR_WIDTH, AUTHOR_HEIGHT), once = onceSeconds(code), middle = (once ?? LOOP_SECONDS) / 2;
  let handed = false; const rest = async (began: number) => { if (how === "calm") await pause(Math.min(1500, 80 + (performance.now() - began) * 1.5)); };
  try {
    const loaded = await sandbox.load(code);
    if (!loaded.ok) return { error: loaded.error, unavailable: loaded.unavailable };
    const look: string[] = []; let thumb = "", filled = true;
    if (how === "quick") {
      const ctx = canvasOf(160, 90, true);
      for (const t of cycleTimes(code)) {
        const r = await sandbox.render(t, 160, 90, "play"); if (!r.ok) return { error: r.error, unavailable: r.unavailable };
        ctx.clearRect(0, 0, 160, 90); if (r.bmp) { ctx.drawImage(r.bmp, 0, 0); r.bmp.close(); filled &&= corners(ctx); }
      }
      const r = await sandbox.render(middle, 320, 180), ctx2 = canvasOf(320, 180); if (!r.ok) return { error: r.error, unavailable: r.unavailable };
      onGrey(ctx2, r.bmp); r.bmp?.close(); thumb = thumbOf(ctx2.canvas); handed = true; keepTried(code, sandbox);
    } else for (const [t, scale] of [...cycleTimes(code).map((time) => [time, 1]), [middle, 2]]) {
      const began = performance.now(), ctx = canvasOf(AUTHOR_WIDTH * scale, AUTHOR_HEIGHT * scale, true), canvas = ctx.canvas;
      const r = await sandbox.render(t, canvas.width, canvas.height);
      if (!r.ok) return { error: r.error, unavailable: r.unavailable };
      if (r.bmp) { ctx.drawImage(r.bmp, 0, 0); filled &&= corners(ctx); }
      onGrey(ctx, r.bmp); r.bmp?.close();
      let url = "";
      // Busy frames can exceed the route's per-image limit, so lower the quality.
      for (const q of [0.9, 0.75, 0.5]) { url = canvas.toDataURL("image/jpeg", q); if (url.length <= MAX_IMAGE_CHARS) break; }
      look.push(url); if (scale > 1) thumb = thumbOf(canvas);
      await rest(began);
    }
    const missing = sandbox.notes.filter((n) => !/^(Only \d|build returned no camera)/.test(n)); // those cost nothing that can be seen
    const more = how === "quick" ? async () => { await pause(1500); const r = await pictures(code, "calm"); return "error" in r ? undefined : r.frames; } : undefined;
    return { frames: { look, thumb, filled, ...(once ? { once } : {}), ...(more ? { more } : {}) }, ...(missing.length ? { missing } : {}) };
  } finally { if (!handed) sandbox.dispose(); }
}

/** 3D works here: asked once, because the answer takes a second and does not change. A "no" is asked again. */
let works = false;
/** Why 3D cannot be shown in this browser, or "". Asked before an AI call is spent on it. */
export async function no3d(): Promise<string> {
  if (works) return "";
  const sandbox = new GeneratedCanvasSandbox(16, 9);
  try {
    const r = await sandbox.load("function build(THREE) { return { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), update() {} }; }", true);
    works = r.ok; return r.ok || !r.unavailable ? "" : r.error;
  } finally { sandbox.dispose(); }
}

export const animateJob = createAnimateJob({
  render, no3d, resting,
  async post(path, body, signal, onEvent) {
    const response = await fetch("/api/ai/graphics-agent" + path, { method: "POST", headers: { "Content-Type": "application/json", ...(onEvent ? { Accept: "application/x-ndjson" } : {}) }, body: JSON.stringify(body), signal });
    if (!onEvent || !response.body || !response.headers.get("content-type")?.includes("ndjson")) return { status: response.status, data: await response.json().catch(() => ({})) };
    const reader = response.body.getReader(), decoder = new TextDecoder(); let rest = "";
    while (true) {
      const { value, done } = await reader.read(), lines = (rest += decoder.decode(value, { stream: !done })).split("\n");
      rest = done ? "" : lines.pop()!;
      for (const line of lines) if (line) { const event = JSON.parse(line); if (event.type === "done") return { status: event.status, data: event.data }; onEvent(event); }
      if (done) throw new Error("The reply ended early.");
    }
  },
  async models() {
    const response = await fetch("/api/ai/director");
    // 503 is "no local model and no key", which the job reports as a missing key.
    return response.ok ? ((await response.json()) as { models: { name: string }[] }).models.map((m) => m.name) : [];
  },
  load: loadDrawings, save: saveDrawing, remove: removeDrawing,
  loadTimes: () => { const saved = JSON.parse(localStorage.getItem(TIMES) ?? "[]"); return Array.isArray(saved) ? saved.filter((t) => t && t.seconds > 0 && t.lines > 0) : []; },
  saveTimes: (times) => localStorage.setItem(TIMES, JSON.stringify(times)),
});
