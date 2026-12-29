/** The browser side of an AI Animate job: requests, pictures from the sandbox, and drawings that survive a reload. */
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox } from "./generatedCanvasSandbox";
import { createAnimateJob, type AnimateDrawing, type AnimateFrames } from "./animateJob";
import { LOOP_SECONDS, cycleTimes } from "./graphicsLoop";

const MAX_IMAGE_CHARS = 300000, SAVED = "clipflow:ai-animate-drawings";

async function render(code: string): Promise<{ frames: AnimateFrames } | { error: string }> {
  const sandbox = new GeneratedCanvasSandbox(AUTHOR_WIDTH, AUTHOR_HEIGHT);
  try {
    const loaded = await sandbox.load(code);
    if (!loaded.ok) return { error: loaded.error };
    const look: string[] = []; let thumb = "", filled = true;
    for (const [t, scale] of [...cycleTimes(code).map((time) => [time, 1]), [LOOP_SECONDS / 2, 2]]) {
      const canvas = Object.assign(document.createElement("canvas"), { width: AUTHOR_WIDTH * scale, height: AUTHOR_HEIGHT * scale }), ctx = canvas.getContext("2d")!;
      const r = await sandbox.render(t, canvas.width, canvas.height);
      if (!r.ok) return { error: r.error };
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
    return { frames: { look, thumb, filled } };
  } finally { sandbox.dispose(); }
}

export const animateJob = createAnimateJob({
  render,
  async post(path, body, signal) {
    const response = await fetch("/api/ai/graphics-agent" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  },
  async models() {
    const response = await fetch("/api/ai/director");
    // 503 is "no local model and no key", which the job reports as a missing key.
    return response.ok ? ((await response.json()) as { models: { name: string }[] }).models.map((m) => m.name) : [];
  },
  load: () => {
    const saved = JSON.parse(sessionStorage.getItem(SAVED) ?? "[]") as AnimateDrawing[];
    return Array.isArray(saved) ? saved.filter((d) => d && typeof d.id === "string" && typeof d.code === "string" && typeof d.thumb === "string") : [];
  },
  save: (drawings) => sessionStorage.setItem(SAVED, JSON.stringify(drawings)),
});
