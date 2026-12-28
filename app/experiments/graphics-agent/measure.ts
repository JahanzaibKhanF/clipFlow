// Frame measurements for the text-only feedback round, used when the image review fails.
// Pure pixel arithmetic: these numbers are computed by our code, not seen by the model.
export type Pixels = { width: number; height: number; data: Uint8ClampedArray | number[] };
/** One sampled moment. `subject` (transparent background) is rendered with PAD extra frame
 *  sizes on every side, so anything drawn outside the visible frame can be counted. */
export type Sample = { frame: Pixels; subject: Pixels | null };
export const PAD = 0.5;

export type Measurements = {
  method: 'subject layer' | 'estimated from background';
  heightPercent: number; widthPercent: number; centerXPercent: number; centerYPercent: number;
  outOfFramePercent: number; detachedPieces: number; detachedPercent: number;
  contrast: number; travelXPercent: number; travelYPercent: number; poseChangePercent: number;
};
type Mask = { w: number; h: number; on: Uint8Array; x0: number; y0: number; fw: number; fh: number };

function subjectMask(s: Pixels): Mask {
  const on = new Uint8Array(s.width * s.height);
  for (let i = 0; i < on.length; i++) on[i] = s.data[i * 4 + 3] > 60 ? 1 : 0;
  const fw = s.width / (1 + 2 * PAD), fh = s.height / (1 + 2 * PAD);
  return { w: s.width, h: s.height, on, x0: fw * PAD, y0: fh * PAD, fw, fh };
}
/** Without a subject layer: whatever differs clearly from the typical colour of its row. */
function estimatedMask(f: Pixels): Mask {
  const on = new Uint8Array(f.width * f.height), mid = f.width >> 1;
  for (let y = 0; y < f.height; y++) {
    const med = [0, 1, 2].map((c) => { const row = Array.from({ length: f.width }, (_, x) => f.data[(y * f.width + x) * 4 + c]); return row.sort((a, b) => a - b)[mid]; });
    for (let x = 0; x < f.width; x++) {
      const i = (y * f.width + x) * 4;
      on[y * f.width + x] = Math.abs(f.data[i] - med[0]) + Math.abs(f.data[i + 1] - med[1]) + Math.abs(f.data[i + 2] - med[2]) > 90 ? 1 : 0;
    }
  }
  return { w: f.width, h: f.height, on, x0: 0, y0: 0, fw: f.width, fh: f.height };
}
/** Sizes of the 8-connected pieces of a mask, largest first. */
export function pieces(m: { w: number; h: number; on: Uint8Array }): number[] {
  const seen = new Uint8Array(m.on.length), sizes: number[] = [], stack: number[] = [];
  for (let s = 0; s < m.on.length; s++) {
    if (!m.on[s] || seen[s]) continue;
    let size = 0; seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, x = i % m.w, y = (i - x) / m.w; size++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, j = ny * m.w + nx;
        if (nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && m.on[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    sizes.push(size);
  }
  return sizes.sort((a, b) => b - a);
}
function box(m: Mask) {
  let l = m.w, t = m.h, r = -1, b = -1, area = 0, outside = 0, sx = 0, sy = 0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    if (!m.on[y * m.w + x]) continue;
    area++; sx += x; sy += y; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
    if (x < m.x0 || x >= m.x0 + m.fw || y < m.y0 || y >= m.y0 + m.fh) outside++;
  }
  return { l, t, r, b, area, outside, cx: sx / area, cy: sy / area };
}
const lin = (c: number) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** WCAG contrast between the subject's edge and the background just outside it. */
function edgeContrast(frame: Pixels, m: Mask): number {
  const sum = [0, 0], n = [0, 0], kx = frame.width / m.fw, ky = frame.height / m.fh;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && !!m.on[y * m.w + x];
  for (let y = Math.ceil(m.y0); y < m.y0 + m.fh; y++) for (let x = Math.ceil(m.x0); x < m.x0 + m.fw; x++) {
    const inside = at(x, y), R = 3;
    if ([at(x - R, y), at(x + R, y), at(x, y - R), at(x, y + R)].every((v) => v === inside)) continue;
    const fx = Math.min(frame.width - 1, Math.floor((x - m.x0) * kx)), fy = Math.min(frame.height - 1, Math.floor((y - m.y0) * ky)), i = (fy * frame.width + fx) * 4;
    const k = inside ? 0 : 1; n[k]++; sum[k] += 0.2126 * lin(frame.data[i]) + 0.7152 * lin(frame.data[i + 1]) + 0.0722 * lin(frame.data[i + 2]);
  }
  if (!n[0] || !n[1]) return 1;
  const [hi, lo] = [sum[0] / n[0], sum[1] / n[1]].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

/** Null when no sample contains anything that looks like a subject. */
export function measureFrames(samples: Sample[]): Measurements | null {
  const useLayer = samples.every((s) => s.subject);
  const all = samples.map((s) => { const m = useLayer ? subjectMask(s.subject!) : estimatedMask(s.frame); return { s, m, b: box(m) }; });
  const seen = all.filter((a) => a.b.area > a.m.fw * a.m.fh * 0.001);
  if (!seen.length) return null;
  const mean = (f: (a: (typeof seen)[number]) => number) => seen.reduce((t, a) => t + f(a), 0) / seen.length;
  const range = (f: (a: (typeof seen)[number]) => number) => Math.max(...seen.map(f)) - Math.min(...seen.map(f));
  const r1 = (v: number) => Math.round(v * 10) / 10;
  // Specks under 0.5% of the subject are antialiasing, not parts.
  const loose = seen.map((a) => pieces(a.m).slice(1).filter((n) => n > a.b.area * 0.005));
  // Pose change: compare silhouettes after lining up their centres, so sliding doesn't count.
  const poses = seen.slice(1).map((a, i) => {
    const p = seen[i], dx = Math.round(a.b.cx - p.b.cx), dy = Math.round(a.b.cy - p.b.cy); let diff = 0;
    for (let y = 0; y < a.m.h; y++) for (let x = 0; x < a.m.w; x++) {
      const px = x - dx, py = y - dy, before = px >= 0 && py >= 0 && px < p.m.w && py < p.m.h ? p.m.on[py * p.m.w + px] : 0;
      if (before !== a.m.on[y * a.m.w + x]) diff++;
    }
    return diff / (a.b.area + p.b.area) * 100;
  });
  return {
    method: useLayer ? 'subject layer' : 'estimated from background',
    heightPercent: r1(mean((a) => (a.b.b - a.b.t + 1) / a.m.fh * 100)), widthPercent: r1(mean((a) => (a.b.r - a.b.l + 1) / a.m.fw * 100)),
    centerXPercent: r1(mean((a) => (a.b.cx - a.m.x0) / a.m.fw * 100)), centerYPercent: r1(mean((a) => (a.b.cy - a.m.y0) / a.m.fh * 100)),
    outOfFramePercent: r1(Math.max(...seen.map((a) => a.b.outside / a.b.area * 100))),
    detachedPieces: Math.max(...loose.map((l) => l.length)), detachedPercent: r1(Math.max(...loose.map((l, i) => l.reduce((t, n) => t + n, 0) / seen[i].b.area * 100))),
    contrast: r1(mean((a) => edgeContrast(a.s.frame, a.m))),
    travelXPercent: r1(range((a) => a.b.cx / a.m.fw * 100)), travelYPercent: r1(range((a) => a.b.cy / a.m.fh * 100)),
    poseChangePercent: r1(poses.length ? Math.max(...poses) : 0),
  };
}

/** The measurements in words, each with its target, for the model and for the page. */
export function measurementReport(m: Measurements, targetHeightPercent = 50): { facts: string[]; problems: string[] } {
  const lo = Math.max(5, targetHeightPercent - 10), hi = Math.min(100, targetHeightPercent + 10), problems: string[] = [];
  if (m.heightPercent < lo && m.widthPercent < 75) problems.push(`Subject too small: ${m.heightPercent}% of frame height, target ${lo}-${hi}%. Scale it by about ${(targetHeightPercent / m.heightPercent).toFixed(1)} about its own centre, details included, and shorten its vertical movement so it stays inside the frame.`);
  if (m.heightPercent > hi + 15) problems.push(`Subject too large: ${m.heightPercent}% of frame height, target ${lo}-${hi}%.`);
  if (m.outOfFramePercent > 3) problems.push(`Up to ${m.outOfFramePercent}% of the subject is outside the frame.`);
  if (m.detachedPieces > 0) problems.push(`${m.detachedPieces} piece(s) of the subject (${m.detachedPercent}% of its area) are not touching the rest. Make every part overlap the part it is attached to in all frames.`);
  if (m.contrast < 1.5) problems.push(`Low contrast between subject and background: ${m.contrast}:1, target at least 1.5:1.`);
  if (m.poseChangePercent < 3 && m.travelXPercent < 3 && m.travelYPercent < 3) problems.push(`Almost no motion: the outline changes ${m.poseChangePercent}% and the subject travels ${m.travelXPercent}% x ${m.travelYPercent}%.`);
  return {
    facts: [
      `Subject size: ${m.widthPercent}% of frame width, ${m.heightPercent}% of frame height`, `Subject centre: ${m.centerXPercent}% across, ${m.centerYPercent}% down`,
      `Outside the frame: up to ${m.outOfFramePercent}%`, `Unconnected pieces: ${m.detachedPieces} (${m.detachedPercent}% of the subject)`,
      `Subject/background contrast: ${m.contrast}:1`, `Travel over the loop: ${m.travelXPercent}% across, ${m.travelYPercent}% down`, `Outline change between samples: up to ${m.poseChangePercent}%`,
    ], problems,
  };
}
