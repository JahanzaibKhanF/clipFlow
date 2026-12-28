import type { Keyframe, KeyframeTrack, KfProp } from "../../../types/types";
import { evalTrack, makeKeyframe } from "../../keyframes";

/** Building blocks for compile.ts: each motion becomes keys for one property, and several
 *  motions on the same property are merged into the single track a layer may have. */
export type Key = { t: number; value: number; ease?: Keyframe["ease"] };
export const LINEAR: Keyframe["ease"] = [0, 0, 1, 1];
const RISE: Keyframe["ease"] = [0.333, 0.667, 0.667, 1], FALL: Keyframe["ease"] = [0.333, 0, 0.667, 0.333];

/** A smooth curve through the points that never overshoots them (monotone cubic), written as one
 *  ease per key. An end is eased to a stop unless `open` says the movement carries on past it. */
export function curve(points: { t: number; value: number }[], open: { start: boolean; end: boolean }): Key[] {
  const n = points.length, slope = points.slice(1).map((p, i) => (p.value - points[i].value) / (p.t - points[i].t));
  if (n < 2) return points.map((p) => ({ ...p }));
  const both = open.start && open.end && n === 2;
  const tangent = points.map((_, i) => {
    if (i === 0) return open.start ? slope[0] * (both ? 1 : 1.5) : 0;
    if (i === n - 1) return open.end ? slope[n - 2] * (both ? 1 : 1.5) : 0;
    const a = slope[i - 1], b = slope[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return points.map((p, i) => {
    if (i === n - 1) return { ...p, ease: LINEAR };
    const s = slope[i], part = (m: number) => (s === 0 ? 0 : Math.min(1, Math.max(0, m / s / 3)));
    return { ...p, ease: s === 0 ? LINEAR : [1 / 3, part(tangent[i]), 2 / 3, 1 - part(tangent[i + 1])] };
  });
}

/** Swings either side of `rest`, first in the direction of `amp`, starting and ending at rest. */
export function wave(start: number, end: number, cycles: number, amp: number, rest = 0): Key[] {
  const q = (end - start) / cycles / 4, keys: Key[] = [{ t: start, value: rest, ease: [0.33, 0.52, 0.64, 1] }];
  for (let i = 0; i < cycles * 2; i++) keys.push({ t: start + q * (2 * i + 1), value: rest + (i % 2 ? -amp : amp), ease: [0.364, 0, 0.636, 1] });
  keys[keys.length - 1].ease = [0.36, 0, 0.67, 0.48];
  return [...keys, { t: end, value: rest, ease: LINEAR }];
}
/** Goes to `peak` and back `times` times. */
export function beats(start: number, end: number, times: number, rest: number, peak: number): Key[] {
  const half = (end - start) / times / 2;
  return Array.from({ length: times * 2 + 1 }, (_, i) => ({ t: start + half * i, value: i % 2 ? peak : rest, ease: [0.364, 0, 0.636, 1] as Keyframe["ease"] }));
}
/** Real falling-body arcs. `rest` is the part of each cycle spent on the ground; `dip` is how far the middle lands below 0. */
export function arcs(start: number, end: number, times: number, height: number, rest = 0, dip = 0): Key[] {
  const p = (end - start) / times, keys: Key[] = [];
  for (let i = 0; i < times; i++) {
    const t = start + p * i, air = p * (1 - rest), last = i === times - 1;
    keys.push({ t, value: i ? dip : 0, ease: RISE }, { t: t + air / 2, value: -height, ease: FALL });
    if (rest && !last) keys.push({ t: t + air, value: 0, ease: LINEAR });
  }
  return [...keys, { t: end, value: 0, ease: LINEAR }];
}
/** Squeezes briefly at every landing except the first and last contact. */
export function squash(start: number, end: number, times: number, value: number): Key[] {
  const p = (end - start) / times, w = Math.min(0.09, p * 0.12), keys: Key[] = [{ t: start, value: 1, ease: LINEAR }];
  for (let i = 1; i < times; i++) keys.push({ t: start + p * i - w, value: 1 }, { t: start + p * i, value }, { t: start + p * i + w, value: 1, ease: LINEAR });
  return [...keys, { t: end, value: 1, ease: LINEAR }];
}

const EPS = 1e-4;
export function merge(prop: KfProp, parts: Key[][]): KeyframeTrack | null {
  const used = parts.filter((p) => p.length);
  if (!used.length) return null;
  const done = (keys: Key[]): KeyframeTrack => ({ prop, keys: keys.map((k) => makeKeyframe(k.t, k.value, k.ease)) });
  if (used.length === 1) return done(used[0]);
  const times = prop === "scale" || prop === "scaleX" || prop === "scaleY" || prop === "opacity";
  const tracks = used.map((keys) => ({ prop, keys: keys.map((k, i) => ({ id: String(i), ...k })) }));
  const at = (t: number) => tracks.reduce((v, tr) => (times ? v * evalTrack(tr, t)! : v + evalTrack(tr, t)!), times ? 1 : 0);
  const cuts = [...new Set(used.flat().map((k) => Math.round(k.t * 1000) / 1000))].sort((a, b) => a - b);
  const out: Key[] = [];
  const push = (k: Key) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last.t - k.t) < EPS) {
      // Same moment, same value: one key. A jump (a held value changing) needs a second key just after it.
      if (Math.abs(last.value - k.value) < 0.02 * Math.max(1, Math.abs(k.value) * 0.05)) { last.ease = k.ease; return; }
      k = { ...k, t: k.t + 0.001 };
    }
    out.push(k);
  };
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1], va = at(a + EPS), vb = at(b - EPS);
    const moving = tracks.filter((tr) => [0.25, 0.5, 1].some((u) => Math.abs(evalTrack(tr, a + EPS + (b - a - 2 * EPS) * u)! - evalTrack(tr, a + EPS)!) > 1e-3));
    const own = moving.length === 1 && moving[0].keys.findIndex((k) => Math.abs(k.t - a) < 2e-3);
    if (!moving.length) push({ t: a, value: va, ease: LINEAR });
    else if (own !== false && own >= 0 && Math.abs((moving[0].keys[own + 1]?.t ?? -1) - b) < 2e-3) push({ t: a, value: va, ease: moving[0].keys[own].ease });
    else {
      const n = Math.max(1, Math.ceil((b - a) / 0.15));
      for (let j = 0; j < n; j++) push({ t: a + ((b - a) * j) / n, value: j ? at(a + ((b - a) * j) / n) : va, ease: LINEAR });
    }
    push({ t: b, value: vb, ease: LINEAR });
  }
  return done(out);
}
