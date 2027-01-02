/**
 * The frames of generated drawings for the live preview. Export never uses this: it renders every frame itself.
 *
 * While the video plays, frames lie on a grid of GRID per second, are drawn ahead of the playhead and are kept,
 * because most movements repeat. While it is paused, the exact moment is drawn once at full size. 3D drawings are
 * smaller while playing, smaller still when they are slow; flat ones are as sharp as the screen shows them. All kept frames
 * together stay inside BUDGET, and this class is the only owner of their bitmaps.
 * No React, DOM or sandbox code here, so the rules can be tested.
 */
export const GRID = 30, BUDGET = 128 * 1024 * 1024;
/** Longest edge of a 3D frame while playing; the next one is used when drawing takes longer than SLOW_MS. */
export const PLAY_EDGES = [960, 720, 540], SLOW_MS = 32;
/** A flat drawing is never smaller than this, nor smaller than it is on the screen. */
const FLAT_EDGE = 1280;
/** Fitting a whole repeat into the memory never makes a 3D frame smaller than this. */
const LOOP_EDGE = 640;
/** A paused video draws ahead only after this much quiet, so that scrubbing stays light. */
const QUIET_MS = 400, SOON = 2, MIN_KEPT = 6;

/** `local`: the drawing's own time at a moment of the video. `pass`: how long it is until it repeats or ends. */
export type PreviewLayer = { id: string; code: string; width: number; height: number; start: number; end: number; pass: number; repeats: boolean; local: (t: number) => number; three: boolean; /** Its code is loaded. */ ready: boolean };
export type FrameReply = { ok: true; bmp?: ImageBitmap } | { ok: false; unavailable?: boolean; error: string };
export type PreviewPorts = {
  render(id: string, t: number, width: number, height: number, quality: "play" | "still"): Promise<FrameReply>;
  /** A better picture of the moment that is shown has come. */ onPicture(): void;
  /** The first picture of new code is there. */ onFresh?(id: string, code: string): void;
  /** A frame is finished, so the next one can be asked for. */ onDone(): void;
  onUnavailable(id: string, error: string): void;
  now?: () => number; budget?: number;
};
type Kept = {
  code: string; /** By grid position; null where the code failed, so that it is not asked again and again. */ frames: Map<number, ImageBitmap | null>;
  sharp?: { key: string; bmp: ImageBitmap | null }; shown?: ImageBitmap; /** `shown` belongs to nobody else any more. */ loose: boolean;
  /** Its code has had a picture. */ seen: boolean; busy: boolean; ms: number; timed: number; edge: number;
};

export class PreviewFrames {
  private kept = new Map<string, Kept>();
  private now: () => number; private budget: number;
  private at = { t: -1, since: 0 };
  constructor(private ports: PreviewPorts) { this.now = ports.now ?? (() => performance.now()); this.budget = ports.budget ?? BUDGET; }

  private of(l: PreviewLayer): Kept {
    let k = this.kept.get(l.id);
    if (!k) this.kept.set(l.id, k = { code: l.code, frames: new Map(), loose: false, seen: false, busy: false, ms: 0, timed: 0, edge: 0 });
    // New code: its old frames go, but the picture on the screen stays until there is a new one.
    if (k.code !== l.code) { this.empty(k); Object.assign(k, { code: l.code, seen: false, ms: 0, timed: 0, edge: 0 }); }
    return k;
  }
  private close(k: Kept, bmp?: ImageBitmap | null) { if (!bmp) return; if (bmp === k.shown) k.loose = true; else bmp.close(); }
  private empty(k: Kept) { for (const b of k.frames.values()) this.close(k, b); k.frames.clear(); this.close(k, k.sharp?.bmp); k.sharp = undefined; }
  private show(k: Kept, bmp: ImageBitmap) { if (bmp === k.shown) return bmp; if (k.loose) k.shown?.close(); k.loose = false; return (k.shown = bmp); }

  private count = (l: PreviewLayer) => Math.max(1, Math.round(l.pass * GRID) + (l.repeats ? 0 : 1));
  private index = (l: PreviewLayer, t: number) => { const i = Math.round(l.local(t) * GRID), n = this.count(l); return l.repeats ? i % n : Math.min(n - 1, i); };
  private sharpKey = (l: PreviewLayer, t: number) => `${l.local(t)} ${l.width} ${l.height}`;
  /** Size of a frame while playing. `scale`: how large the video is on the screen. `share`: bytes for this drawing. */
  private size(l: PreviewLayer, k: Kept, scale: number, share: number): [number, number] {
    const long = Math.max(l.width, l.height);
    // A whole repeat in 3D should fit into the memory, or it would be drawn again every time.
    const whole = l.repeats ? Math.max(LOOP_EDGE / long, Math.sqrt(share / this.count(l) / (l.width * l.height * 4))) : 1;
    const fit = Math.min(1, l.three ? Math.min(PLAY_EDGES[k.edge] / long, Math.max(0.25, scale), whole) : Math.max(FLAT_EDGE / long, scale));
    return [Math.max(1, Math.round(l.width * fit)), Math.max(1, Math.round(l.height * fit))];
  }

  /** The best picture there is right now. Never waits. */
  get(l: PreviewLayer, t: number, playing: boolean): ImageBitmap | null {
    const k = this.of(l);
    if (!playing && k.sharp?.bmp && k.sharp.key === this.sharpKey(l, t)) return this.show(k, k.sharp.bmp);
    const i = this.index(l, t), n = this.count(l);
    for (let back = 0; back < GRID / 3; back++) {
      const at = i - back, bmp = k.frames.get(at < 0 && l.repeats ? at + n : at);
      if (bmp) return this.show(k, bmp);
    }
    return k.shown ?? null;
  }

  /** Asks for what is needed most. Called often; each drawing has at most one frame in work. */
  pump(layers: PreviewLayer[], t: number, playing: boolean, scale: number): void {
    for (const [id, k] of this.kept) if (!layers.some((l) => l.id === id)) { this.empty(k); if (k.loose) k.shown?.close(); this.kept.delete(id); }
    const now = this.now(); if (t !== this.at.t) this.at = { t, since: now };
    const near = layers.filter((l) => t <= l.end && t >= l.start - (playing ? SOON : 0));
    for (const [id, k] of this.kept) if (!near.some((l) => l.id === id) && this.used() > this.budget / 2) this.empty(k);
    for (const l of near) {
      const k = this.of(l); if (!l.ready || k.busy) continue;
      const share = this.budget / near.length, [w, h] = this.size(l, k, scale, share), room = Math.max(MIN_KEPT, Math.floor(share / (w * h * 4))), key = this.sharpKey(l, t);
      this.trim(l, k, room);
      if (!playing && k.sharp?.key !== key) { void this.draw(l, k, l.local(t), l.width, l.height, false, (bmp) => { this.close(k, k.sharp?.bmp); k.sharp = { key, bmp }; }); continue; }
      // Ahead of a resting playhead one drawing at a time is enough.
      if (!playing && (now - this.at.since < QUIET_MS || [...this.kept.values()].some((o) => o.busy))) continue;
      const i = this.next(l, k, t, playing, room, w);
      if (i === null) continue;
      void this.draw(l, k, i / GRID, w, h, true, (bmp) => { this.close(k, k.frames.get(i)); k.frames.set(i, bmp); this.trim(l, k, room); });
    }
  }
  /** The first missing frame from the playhead on, or null when enough are ready. */
  private next(l: PreviewLayer, k: Kept, t: number, playing: boolean, room: number, width: number): number | null {
    // A frame that would come too late is skipped.
    const late = playing && t >= l.start ? Math.min(GRID / 2, Math.ceil((k.ms / 1000) * GRID)) : 0, from = Math.max(t, l.start);
    for (let ahead = late; ahead < Math.min(room, this.count(l) + late); ahead++) {
      const at = from + ahead / GRID; if (at > l.end) break;
      const i = this.index(l, at), there = k.frames.get(i);
      if (there === undefined || (there && there.width < width * 0.8)) return i; // missing, or from when the preview was smaller
    }
    return null;
  }
  /** Gives back the frames that are needed last. */
  private trim(l: PreviewLayer, k: Kept, room: number) {
    if (k.frames.size <= room) return;
    const n = this.count(l), here = this.index(l, Math.max(this.at.t, l.start)), wait = (i: number) => (i - here + n) % n;
    for (const i of [...k.frames.keys()].sort((a, b) => wait(b) - wait(a)).slice(0, k.frames.size - room)) { this.close(k, k.frames.get(i)); k.frames.delete(i); }
  }
  private async draw(l: PreviewLayer, k: Kept, local: number, w: number, h: number, grid: boolean, keep: (bmp: ImageBitmap | null) => void) {
    k.busy = true; const began = this.now(), r = await this.ports.render(l.id, local, w, h, grid ? "play" : "still").catch((): FrameReply => ({ ok: false, error: "" }));
    k.busy = false; const bmp = r.ok ? r.bmp ?? null : null;
    if (this.kept.get(l.id) !== k || k.code !== l.code) { bmp?.close(); return; } // removed or rewritten meanwhile
    if (!r.ok && r.unavailable) { this.ports.onUnavailable(l.id, r.error); return; }
    const ms = this.now() - began; if (grid) k.ms = k.timed++ ? k.ms * 0.8 + ms * 0.2 : ms;
    if (l.three && k.ms > SLOW_MS && k.timed > 8 && k.edge < PLAY_EDGES.length - 1) { k.edge++; k.timed = 0; }
    const first = !k.shown; keep(bmp);
    if (bmp && (!grid || first)) this.ports.onPicture();
    if (bmp && !k.seen) { k.seen = true; this.ports.onFresh?.(l.id, l.code); }
    this.ports.onDone();
  }
  /** Bytes of all kept frames. */
  used(): number { let n = 0; for (const k of this.kept.values()) for (const b of [...k.frames.values(), k.sharp?.bmp]) if (b) n += b.width * b.height * 4; return n; }
  dispose() { for (const k of this.kept.values()) { this.empty(k); if (k.loose) k.shown?.close(); k.shown = undefined; } this.kept.clear(); }
}
