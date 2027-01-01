/** The browser side of an AI Animate job: requests, pictures from the sandbox, and drawings that survive a reload. */
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox, onceSeconds } from "./generatedCanvasSandbox";
import { createAnimateJob, type AnimateFrames } from "./animateJob";
import { loadDrawings, removeDrawing, saveDrawing } from "./animateStore";
import { LOOP_SECONDS, cycleTimes } from "./graphicsLoop";
import { resting } from "./resting";

const MAX_IMAGE_CHARS = 300000, TIMES = "clipflow:ai-animate-times";

async function render(code: string): Promise<{ frames: AnimateFrames; missing?: string[] } | { error: string; unavailable?: boolean }> {
  const sandbox = new GeneratedCanvasSandbox(AUTHOR_WIDTH, AUTHOR_HEIGHT);
  try {
    const loaded = await sandbox.load(code);
    if (!loaded.ok) return { error: loaded.error, unavailable: loaded.unavailable };
    const look: string[] = [], once = onceSeconds(code); let thumb = "", filled = true;
    for (const [t, scale] of [...cycleTimes(code).map((time) => [time, 1]), [(once ?? LOOP_SECONDS) / 2, 2]]) {
      const canvas = Object.assign(document.createElement("canvas"), { width: AUTHOR_WIDTH * scale, height: AUTHOR_HEIGHT * scale }), ctx = canvas.getContext("2d")!;
      const r = await sandbox.render(t, canvas.width, canvas.height);
      if (!r.ok) return { error: r.error, unavailable: r.unavailable };
      // Filled: all four corners are painted in every frame.
      if (r.bmp) {
        ctx.drawImage(r.bmp, 0, 0); const { width: w, height: h } = canvas;
        filled &&= [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]].every(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] > 25);
      }
      // Graphics may be transparent; the reviewer needs a plain backdrop.
      ctx.fillStyle = "#dfe3e8"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      if (r.bmp) { ctx.drawImage(r.bmp, 0, 0); r.bmp.close(); }
      let url = "";
      for (const quality of [0.9, 0.75, 0.5]) { url = canvas.toDataURL("image/jpeg", quality); if (url.length <= MAX_IMAGE_CHARS) break; }
      look.push(url);
      if (scale === 2) {
        const small = Object.assign(document.createElement("canvas"), { width: 240, height: 135 });
        small.getContext("2d")!.drawImage(canvas, 0, 0, 240, 135); thumb = small.toDataURL("image/jpeg", 0.8);
      }
    }
    const missing = sandbox.notes.filter((n) => !/^(Only \d|build returned no camera)/.test(n)); // those cost nothing that can be seen
    return { frames: { look, thumb, filled, ...(once ? { once } : {}) }, ...(missing.length ? { missing } : {}) };
  } finally { sandbox.dispose(); }
}

/** Why 3D cannot be shown in this browser, or "". Asked before an AI call is spent on it. */
export async function no3d(): Promise<string> {
  const sandbox = new GeneratedCanvasSandbox(16, 9);
  try {
    const r = await sandbox.load("function build(THREE) { return { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), update() {} }; }", true);
    return r.ok || !r.unavailable ? "" : r.error;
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
