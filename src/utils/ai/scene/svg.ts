import { extractSvg } from "../svgExperiment/validate";

/** Library pictures: static vector markup only. validateSvg() is for model-written SVG and
 *  rejects every gradient and clip path, which this artwork is made of, so its text-level
 *  limits (size, DTD, entities, CDATA) are reused and this narrower allowlist added. The
 *  picture is only ever shown through <img>, where the browser runs no script either. */
const TAGS = new Set("svg g defs symbol use path rect circle ellipse line polygon polyline linearGradient radialGradient stop clipPath mask".split(" "));

export function checkArtworkSvg(raw: string): string {
  const svg = extractSvg(raw);
  for (const m of svg.matchAll(/<\/?([^\s/>]*)/g)) if (!TAGS.has(m[1])) throw new Error(`Unsupported SVG element: ${m[1].slice(0, 30)}.`);
  if (/[\s"'/]on\w+\s*=/i.test(svg)) throw new Error("Event handlers are not allowed in artwork.");
  for (const m of svg.matchAll(/href\s*=\s*["']?([^"'\s>]*)/gi)) if (!m[1].startsWith("#")) throw new Error("Artwork may only reference itself.");
  for (const m of svg.matchAll(/url\(\s*["']?([^)]*)/gi)) if (!m[1].startsWith("#")) throw new Error("Artwork may only reference itself.");
  if (/style\s*=|@import|javascript:|data:/i.test(svg)) throw new Error("Unsupported content in artwork.");
  return svg;
}

const INNER = /^<svg[^>]*>([\s\S]*)<\/svg>$/;
/** The same picture mirrored and/or turned (degrees, clockwise), cut to `box` = [x, y, w, h]. */
export function orientSvg(svg: string, o: { mirror: boolean; rotate: number }, box: [number, number, number, number], size = 512): string {
  const inner = INNER.exec(svg)?.[1] ?? "", [x, y, w, h] = box, k = size / Math.max(w, h);
  const move = [o.rotate ? `rotate(${o.rotate} 64 64)` : "", o.mirror ? "translate(128 0) scale(-1 1)" : ""].filter(Boolean).join(" ");
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${[x, y, w, h].join(" ")}" width="${Math.round(w * k)}" height="${Math.round(h * k)}">${move ? `<g transform="${move}">${inner}</g>` : inner}</svg>`;
}

export function gradientSvg(top: string, bottom: string, width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/></svg>`;
}

/** The File and URL an image layer needs, rebuilt from markup kept in the project. */
export function svgMedia(svg: string, name: string): { src: string; image: File } {
  const image = new File([checkArtworkSvg(svg)], name, { type: "image/svg+xml" });
  return { src: URL.createObjectURL(image), image };
}
