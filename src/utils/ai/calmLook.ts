/** Small pictures of what the video shows over time, for calmPlace.ts. Made while the AI works on the title, so nobody waits for them. */
import type { AppContextType } from "../../types/types";
import { LOOK_H, LOOK_W, lookAt, type Look } from "./calmPlace";
import { AUTHOR_HEIGHT, AUTHOR_WIDTH, GeneratedCanvasSandbox, layerTime } from "./generatedCanvasSandbox";

const MOMENTS = 6;
/** Empty when there is nothing to see or to avoid. Never throws. */
export async function calmLook(app: AppContextType, signal: AbortSignal): Promise<Look[]> {
  const { width, height } = app.containerDimenions, drawings = [...app.generatedCanvasesDetails].sort((a, b) => (b.zIndex ?? 0) - (a.zIndex ?? 0)); // back to front
  const others = [app.clipsDetails.filter((c) => !c.audioOnly), app.imagesDetails, app.shapesDetails, app.brushesDetails].some((l) => l.length > 0);
  const stage = others ? [...document.querySelectorAll<HTMLCanvasElement>(".preview-stage canvas")].sort((a, b) => b.width - a.width)[0] : null;
  if (!width || !height || (!drawings.length && !stage)) return [];
  const ctx = Object.assign(document.createElement("canvas"), { width: LOOK_W, height: LOOK_H }).getContext("2d", { willReadFrequently: true })!, sx = LOOK_W / width, sy = LOOK_H / height, looks: Look[] = [], open = new Map<string, GeneratedCanvasSandbox>();
  try {
    // What the preview shows now stands for videos, photos and shapes.
    const now = stage && Object.assign(document.createElement("canvas"), { width: LOOK_W, height: LOOK_H }); if (now) now.getContext("2d")!.drawImage(stage!, 0, 0, LOOK_W, LOOK_H);
    const from = Math.min(...drawings.map((d) => d.startTime), Infinity), to = Math.max(...drawings.map((d) => d.endTime), 0); let before: Uint8ClampedArray | undefined;
    for (let i = 0; i < (drawings.length ? MOMENTS : 1); i++) {
      const at = drawings.length ? from + ((to - from) * (i + 0.5)) / MOMENTS : app.currentTime;
      ctx.globalAlpha = 1; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, LOOK_W, LOOK_H); if (now) ctx.drawImage(now, 0, 0);
      for (const d of drawings) if (at >= d.startTime && at <= d.endTime) {
        let sandbox = open.get(d.id);
        if (!sandbox) { open.set(d.id, sandbox = new GeneratedCanvasSandbox(d.authorWidth || AUTHOR_WIDTH, d.authorHeight || AUTHOR_HEIGHT)); if (!(await sandbox.load(d.code, true)).ok) return looks; }
        const r = await sandbox.render(layerTime(d, at), 160, 90); if (signal.aborted || !r.ok) return looks;
        if (r.bmp) { ctx.globalAlpha = d.opacity ?? 1; ctx.drawImage(r.bmp, d.x * sx, d.y * sy, d.width * sx, d.height * sy); r.bmp.close(); }
      }
      const { data } = ctx.getImageData(0, 0, LOOK_W, LOOK_H); looks.push({ at, busy: lookAt(data, before) }); before = data;
    }
    return looks;
  } catch { return looks; } finally { for (const s of open.values()) s.dispose(); }
}
