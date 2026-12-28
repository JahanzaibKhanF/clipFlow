import { measureTextBlock } from "../../measureText";
import { compileScene, orientation, TEXT_FONT, TEXT_LINE, type Facing, type SceneLayers } from "./compile";
import type { ScenePlan } from "./plan";
import { orientSvg, svgMedia } from "./svg";

/** A picture as the art route returns it. */
export type SceneArt = { name: string; title: string; svg: string; facing: Facing };
export type BuiltScene = Omit<SceneLayers, "images"> & { images: (SceneLayers["images"][number] & { src: string; image: File })[] };

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el); el.onerror = () => reject(new Error("A picture could not be shown.")); el.src = src;
  });
}
/** The part of the picture that has any paint, so its feet and edges are where they look to be. */
async function contentBox(svg: string): Promise<[number, number, number, number]> {
  const N = 256, { src } = svgMedia(svg, "measure.svg");
  try {
    const c = Object.assign(document.createElement("canvas"), { width: N, height: N }), x = c.getContext("2d", { willReadFrequently: true })!;
    x.drawImage(await loadImage(src), 0, 0, N, N);
    const d = x.getImageData(0, 0, N, N).data;
    let l = N, t = N, r = -1, b = -1;
    for (let i = 3, p = 0; i < d.length; i += 4, p++) if (d[i] > 24) { const px = p % N, py = (p / N) | 0; l = Math.min(l, px); r = Math.max(r, px); t = Math.min(t, py); b = Math.max(b, py); }
    return r < 0 ? [0, 0, 128, 128] : [l - 64, t - 64, r - l + 1, b - t + 1];
  } finally { URL.revokeObjectURL(src); }
}
const measure = (text: string, fontSize: number, maxWidth: number) => {
  const m = measureTextBlock(text, fontSize, TEXT_FONT, TEXT_LINE, maxWidth, true);
  return { width: m.overflow ? maxWidth + 1 : m.width, height: m.height };
};

/** The one browser step between a plan and layers, shared by the preview page and the editor. */
export async function buildScene(plan: ScenePlan, art: (SceneArt | null)[], opts: { width: number; height: number; id: string; frontZ: number }): Promise<BuiltScene> {
  const prepared = await Promise.all(plan.actors.map(async (actor, i) => {
    const a = art[i];
    if (!a) return null;
    const o = orientation(actor, a.facing, opts), box = await contentBox(orientSvg(a.svg, o, [-64, -64, 256, 256], 256));
    return { facing: a.facing, picture: { title: a.title, svg: orientSvg(a.svg, o, box), aspect: box[2] / box[3] } };
  }));
  const layers = compileScene(plan, prepared, { ...opts, measure });
  return { ...layers, images: layers.images.map((l) => ({ ...l, ...svgMedia(l.svg, l.sourceFileName!) })) };
}
