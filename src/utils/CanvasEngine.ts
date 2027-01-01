/**
 * CanvasEngine — the core compositor.
 *
 * One hidden HTMLVideoElement PER CLIP (never in DOM, just for decoding).
 * Drives playback via requestAnimationFrame + wall-clock dt.
 * Seek is synchronous to the RAF loop — loop is stopped during seek, restarted after.
 *
 * BUG FIX (crash: two clips using the SAME source file at once — e.g. a
 * clip duplicated and blurred/stretched as its own full-bleed background,
 * a very common layout): the video pool used to be keyed by `clip.src`,
 * meaning two clips referencing the same file SHARED one HTMLVideoElement.
 * Every tick, both clips' scheduling logic fought over that one element's
 * `currentTime`/play state — whichever clip's code ran last in the loop
 * "won" for that frame, so both layers displayed IDENTICAL content instead
 * of each clip's own trim/speed, and the seek target could visibly fight
 * between the two clips' positions. The WebCodecs export pipeline mirrors
 * this same src-keyed pattern (see webCodecsRender.ts) and could
 * additionally throw a hard decoder error in this scenario (surfaced as
 * "Encode worker crashed"), because the decode timestamps requested for
 * that one shared source could jump backward whenever the "winning" clip
 * changed between frames — WebCodecs requires monotonically increasing
 * decode order per stream.
 *
 * Fixed by keying the pool by `clip.id` instead: every clip gets its own
 * independent `<video>` element (and, on export, its own independent
 * decoder), even when several clips point at the exact same file. Slightly
 * more decode work when a source is reused, but the only way to give each
 * clip a fully independent, always-valid playhead.
 */

import { ClipDetails } from "../types/types";
import { mapOutputElapsedToSourceTime, hasSpeedRamp } from "./speedRamp";

export type EngineState = "idle" | "playing" | "paused" | "ended";

export class CanvasEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  // Keyed by clip.id (NOT clip.src — see the class-level bug-fix note above).
  private videoPool: Map<string, HTMLVideoElement> = new Map();
  private clips: ClipDetails[] = [];
  private _currentTime = 0;
  private _state: EngineState = "idle";
  private rafId: number | null = null;
  private lastRealTime: number | null = null;
  private _isSeeking = false;
  private _seekToken = 0;
  // If play() is called while a seek is still in flight (more common on
  // mobile, where seeking can genuinely take longer than desktop), it used
  // to just silently do nothing with no retry — a tap-to-play right after
  // scrubbing could permanently fail to start playback. Now it queues the
  // intent and the seek's own completion handler honors it.
  private _pendingPlay = false;

  public onTimeUpdate: ((t: number) => void) | null = null;
  public onEnded: (() => void) | null = null;
  public onFrameReady: (() => void) | null = null;
  // Fires whenever the aggregate "is any currently-active video waiting on
  // data" state changes — driven by real `waiting`/`canplay`/`playing`
  // events per <video>, not polling. Screen.tsx uses this to show a real
  // loading indicator (like After Effects' "please wait") instead of
  // letting the canvas just go black while a clip buffers or seeks.
  public onBufferingChange: ((isBuffering: boolean) => void) | null = null;
  // Fires whenever any pooled video's `buffered` TimeRanges may have grown —
  // the ranges are already converted to MASTER-timeline seconds (see
  // getBufferedRanges below), so the caller can draw a YouTube-style
  // buffered bar directly without knowing anything about clips/pooling.
  public onBufferedRangesChange: ((ranges: { start: number; end: number }[]) => void) | null = null;
  // Keyed by clip.id, same as videoPool.
  private waitingClipIds = new Set<string>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    // alpha:true is required so background-removed clips (which can have
    // genuinely transparent pixels) don't get silently flattened to opaque
    // black. Requested explicitly here rather than relying on some other
    // caller having already created the context with alpha:true first —
    // getContext() only honors options on the FIRST call for a given
    // canvas, so any future caller of CanvasEngine that doesn't happen to
    // go through CompositorCanvas.tsx would otherwise reintroduce the
    // black-background bug silently.
    this.ctx = canvas.getContext("2d", { alpha: true })!;
  }

  // ── Load clips ────────────────────────────────────────────────────────
  load(clips: ClipDetails[]) {
    this.clips = [...clips].sort((a, b) => a.startPosition - b.startPosition);
    const newClipIds = new Set(clips.map(c => c.id));

    for (const [id, vid] of this.videoPool) {
      if (!newClipIds.has(id)) {
        vid.src = "";
        vid.load();
        this.videoPool.delete(id);
        if (this.waitingClipIds.delete(id)) this.onBufferingChange?.(this.waitingClipIds.size > 0);
      }
    }

    for (const clip of clips) {
      const existing = this.videoPool.get(clip.id);
      if (!existing) {
        const vid = document.createElement("video");
        vid.src = clip.src;
        vid.preload = "auto";
        vid.muted = clip.muted ?? false;
        vid.playsInline = true;
        vid.load();
        this.videoPool.set(clip.id, vid);
        this._attachBufferingListeners(vid, clip.id);
      } else if (clip.src && existing.src !== clip.src) {
        // Same clip id, but its src changed — e.g. media was just relinked
        // (empty src -> real blob URL) or the folder was reconnected with a
        // fresh object URL. Re-point the SAME pooled element rather than
        // leaving it stuck showing the old/empty source: since the pool is
        // now keyed by clip.id (not src), a src change alone would
        // otherwise never be picked up here.
        existing.src = clip.src;
        existing.load();
      }
    }

    this._syncAllVideoPositions();
    this._drawFrame();
    this._emitBufferedRanges();
  }

  private _attachBufferingListeners(vid: HTMLVideoElement, clipId: string) {
    const markWaiting = () => {
      this.waitingClipIds.add(clipId);
      this.onBufferingChange?.(this.waitingClipIds.size > 0);
    };
    const markReady = () => {
      if (this.waitingClipIds.delete(clipId)) {
        this.onBufferingChange?.(this.waitingClipIds.size > 0);
      }
      // While playing, the RAF loop redraws every frame anyway. While
      // paused, NOTHING else will ever redraw the canvas once a clip
      // finishes loading — without this, a freshly-added clip whose video
      // wasn't ready yet at the moment _drawFrame() first ran would stay
      // blank/frozen indefinitely, since drawImage() on a not-yet-ready
      // video silently no-ops rather than erroring.
      // Not `=== "paused"`: a fresh engine is "idle" until the first play, and
      // "ended" after the last frame, and nothing redraws it then either.
      if (this._state !== "playing") this._drawFrame();
      this._emitBufferedRanges();
    };
    vid.addEventListener("waiting", markWaiting);
    vid.addEventListener("stalled", markWaiting);
    vid.addEventListener("canplay", markReady);
    vid.addEventListener("playing", markReady);
    vid.addEventListener("loadeddata", markReady);
    vid.addEventListener("seeked", markReady);
    vid.addEventListener("error", markReady);
    // `progress` is what actually fires as bytes arrive — this is the real
    // "how much of the file has downloaded" signal a YouTube-style bar needs
    // (a local blob: URL is typically fully available already by the time
    // `loadeddata`/`canplay` fire, via markReady above; `progress` covers
    // the streamed/network-fetched case where buffered grows over time).
    vid.addEventListener("progress", () => this._emitBufferedRanges());
  }

  /**
   * Every pooled video's `buffered` TimeRanges (its own decode-local
   * seconds), converted to MASTER-timeline seconds via that clip's
   * startPosition/startTime, clamped to the clip's own on-timeline span.
   * Approximate for speed-ramped clips (their source:master time mapping
   * isn't linear) — close enough for a visual buffered indicator.
   */
  getBufferedRanges(): { start: number; end: number }[] {
    const out: { start: number; end: number }[] = [];
    for (const clip of this.clips) {
      const vid = this.videoPool.get(clip.id);
      if (!vid) continue;
      const localStart = clip.startTime ?? 0;
      const masterStart = clip.startPosition ?? 0;
      const masterEnd = clip.endPosition ?? masterStart;
      const buf = vid.buffered;
      for (let i = 0; i < buf.length; i++) {
        const s = Math.max(masterStart, masterStart + (buf.start(i) - localStart));
        const e = Math.min(masterEnd, masterStart + (buf.end(i) - localStart));
        if (e > s) out.push({ start: s, end: e });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }

  private _emitBufferedRanges() {
    this.onBufferedRangesChange?.(this.getBufferedRanges());
  }

  // ── Play ──────────────────────────────────────────────────────────────
  play() {
    if (this._state === "playing") return;
    if (this._isSeeking) { this._pendingPlay = true; return; } // resumed once the in-flight seek finishes
    // BUG THIS FIXES: after a clip finished naturally, `_currentTime` is
    // left sitting at the very end (see the "ended" branch in the RAF
    // loop below) and never gets reset — nothing else in the codebase
    // rewinds it either. Pressing Play again used to just re-enter the
    // RAF loop, immediately see `_currentTime >= total` on the very
    // first tick, and re-fire "ended" without ever visibly playing a
    // single frame. Matches how every normal video player behaves:
    // pressing play after the end restarts from the beginning.
    if (this._state === "ended") this._currentTime = 0;
    this._pendingPlay = false;
    this._state = "playing";
    this.lastRealTime = null;
    this._stopRAF();
    this._startRAF();
  }

  // ── Pause ─────────────────────────────────────────────────────────────
  pause() {
    this._pendingPlay = false; // an explicit pause always wins over a queued play intent
    if (this._state === "paused") return;
    this._state = "paused";
    this.lastRealTime = null;
    this._stopRAF();
    for (const vid of this.videoPool.values()) vid.pause();
    this._drawFrame();
  }

  // ── Seek ──────────────────────────────────────────────────────────────
  // Uses a monotonically increasing token rather than the shared
  // `_isSeeking` boolean to identify "am I still the most recent seek".
  // BUG THIS FIXES: with a shared boolean, rapidly scrubbing the timeline
  // (seekTo called again before the previous seek's video.seeked promises
  // resolve) could let an OLDER seek's completion callback fire after a
  // NEWER seek had already started. The older callback would see
  // `_isSeeking === true` (set by the newer seek) and wrongly conclude it
  // was still current, so it cleared `_isSeeking` itself — which then made
  // the actual newest seek's own completion callback see `_isSeeking ===
  // false` and think *it* had been superseded, so it silently returned
  // without ever calling _drawFrame/onTimeUpdate or resuming playback.
  // Net effect: playback could permanently fail to resume after scrubbing,
  // looking exactly like "stuck" video. A per-call token makes staleness
  // unambiguous: only the call whose token still matches `_seekToken` when
  // its promises resolve is allowed to finalize anything.
  seekTo(globalTime: number) {
    const myToken = ++this._seekToken;
    const wasPlaying = this._state === "playing";
    // Somebody chose a new moment after the end: Play goes on from there, not from the beginning.
    if (this._state === "ended") this._state = "paused";

    // Stop the RAF loop completely during seek to prevent stale-frame draws
    this._stopRAF();
    for (const vid of this.videoPool.values()) vid.pause();

    this._currentTime = Math.max(0, Math.min(globalTime, this._totalDuration()));
    this.lastRealTime = null;
    this._isSeeking = true;

    // Draw black+whatever is ready immediately so canvas isn't blank
    this._drawFrame();
    this.onTimeUpdate?.(this._currentTime);

    // Seek every video to its correct local position
    const seekPromises: Promise<void>[] = [];

    for (const clip of this.clips) {
      const vid = this.videoPool.get(clip.id);
      if (!vid) continue;
      const inRange = this._currentTime >= (clip.startPosition ?? 0) &&
                      this._currentTime <= (clip.endPosition ?? 0);
      const localTime = inRange
        ? mapOutputElapsedToSourceTime(clip, this._currentTime - (clip.startPosition ?? 0))
        : Math.max(0, clip.startTime ?? 0);

      if (Math.abs(vid.currentTime - localTime) > 0.04) {
        seekPromises.push(new Promise<void>(resolve => {
          const onSeeked = () => { vid.removeEventListener("seeked", onSeeked); resolve(); };
          const onError = () => { vid.removeEventListener("error", onError); resolve(); };
          vid.addEventListener("seeked", onSeeked);
          vid.addEventListener("error", onError);
          vid.currentTime = localTime;
          // Fallback timeout in case seeked never fires (some browsers/codecs)
          setTimeout(resolve, 500);
        }));
      }
    }

    Promise.all(seekPromises).then(() => {
      if (myToken !== this._seekToken) return; // a newer seek started, this one is stale — no-op
      this._isSeeking = false;
      this._drawFrame();
      this.onTimeUpdate?.(this._currentTime);
      const shouldResume = (wasPlaying || this._pendingPlay) && this._state !== "ended";
      this._pendingPlay = false;
      if (shouldResume) {
        this._state = "playing";
        this.lastRealTime = null;
        this._startRAF();
      }
    });
  }

  getCurrentTime() { return this._currentTime; }
  getState() { return this._state; }

  // ── Dispose ───────────────────────────────────────────────────────────
  dispose() {
    this._isSeeking = false;
    this._stopRAF();
    if (this.videoPool) {
      for (const vid of this.videoPool.values()) { try { vid.pause(); vid.src = ""; } catch {} }
      this.videoPool.clear();
    }
    this._state = "idle";
  }

  // ── Audio control ─────────────────────────────────────────────────────
  setClipMuted(clipId: string, muted: boolean) {
    const vid = this.videoPool.get(clipId);
    if (vid) vid.muted = muted;
  }

  setClipAudio(clipId: string, muted: boolean, volume: number) {
    const vid = this.videoPool.get(clipId);
    if (vid) {
      vid.muted = muted;
      vid.volume = Math.max(0, Math.min(1, volume));
    }
  }

  // ── PRIVATE ───────────────────────────────────────────────────────────

  // The app's own notion of the project's length (from context `totalTime`) —
  // covers text/image/blur layers, which this engine never sees directly
  // (it only manages VIDEO decode/sync via `clips`). Without this, a
  // composition with no video clip at all (text/shapes only, like an After
  // Effects comp with no footage) had `_totalDuration()` return 0 from the
  // empty clips array, so `play()` and the RAF loop's "ended" check fired
  // instantly — the timeline could never actually advance/play.
  private _externalTotalDuration = 0;
  setTotalDuration(seconds: number) { this._externalTotalDuration = Math.max(0, seconds || 0); }

  private _totalDuration() {
    const clipsDur = this.clips.length ? Math.max(...this.clips.map(c => c.endPosition)) : 0;
    return Math.max(clipsDur, this._externalTotalDuration);
  }

  private _getActiveClips(): ClipDetails[] {
    return this.clips.filter(c =>
      this._currentTime >= (c.startPosition ?? 0) &&
      this._currentTime <= (c.endPosition ?? 0)
    );
  }

  private _syncAllVideoPositions() {
    for (const clip of this.clips) {
      const vid = this.videoPool.get(clip.id);
      if (!vid) continue;
      if (this._currentTime >= clip.startPosition && this._currentTime <= clip.endPosition) {
        const localTime = mapOutputElapsedToSourceTime(clip, this._currentTime - (clip.startPosition ?? 0));
        if (Math.abs(vid.currentTime - localTime) > 0.1) vid.currentTime = Math.max(0, localTime);
      }
    }
  }

  private _stopRAF() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  /**
   * _startRAF — the main playback loop.
   *
   * Mobile GPU overload / "blinking" fix:
   *   On desktop the browser's native vsync (60 Hz) is fine, but on mobile
   *   GPUs a full 60 fps canvas decode+composite loop can overwhelm the
   *   hardware scaler, causing dropped frames that appear as black flashes.
   *   We gate every draw behind a wall-clock interval derived from the
   *   project fps (e.g. 30 fps → draw at most every 33 ms). If the RAF fires
   *   faster than that interval we skip the draw but still advance time and
   *   sync audio/video elements, so playback timing stays accurate.
   *
   *   Additionally, we skip drawing entirely when the tab is hidden
   *   (document.hidden) because decoding video frames for an invisible canvas
   *   wastes battery on mobile without any user benefit.
   */
  private _startRAF() {
    this._stopRAF(); // ensure no double-loop
    let lastDrawMs = 0;

    const loop = (now: number) => {
      if (this._state !== "playing") return;
      if (this._isSeeking) { this.rafId = requestAnimationFrame(loop); return; }

      // Advance the logical clock using wall-clock delta (clamped to 100 ms
      // to avoid a huge jump after the tab was backgrounded) — but ONLY
      // while nothing is actively buffering. Before this, the clock always
      // advanced on wall-clock time regardless of whether the video could
      // actually supply a frame for that time, so during a stall the
      // seekbar kept sliding forward while the picture stayed frozen —
      // instead of pausing like Premiere/After Effects do while waiting.
      const isBuffering = this.waitingClipIds.size > 0;
      if (this.lastRealTime !== null && !isBuffering) {
        const dt = Math.min((now - this.lastRealTime) / 1000, 0.1);
        this._currentTime += dt;
      }
      this.lastRealTime = now;

      const total = this._totalDuration();
      if (this._currentTime >= total) {
        this._currentTime = total;
        this._state = "ended";
        for (const vid of this.videoPool.values()) vid.pause();
        this._drawFrame();
        this.onTimeUpdate?.(this._currentTime);
        this.onEnded?.();
        return;
      }

      // Keep video elements in sync regardless of whether we draw a frame.
      const activeClips = this._getActiveClips();
      const activeClipIds = new Set(activeClips.map(c => c.id));
      // Pause every pooled video whose clip ISN'T currently active. Without
      // this, a clip's <video> just kept playing in the background forever
      // once it had ever been active — for a multi-clip template, every
      // earlier clip's video was STILL silently decoding by the time you
      // reached the last one, competing for CPU/GPU with the clips actually
      // on screen. This is the real cause of playback getting progressively
      // more stuttery/stuck the further into a multi-clip project you get.
      for (const [id, vid] of this.videoPool) {
        if (!activeClipIds.has(id) && !vid.paused) vid.pause();
      }
      for (const clip of activeClips) {
        const vid = this.videoPool.get(clip.id);
        if (!vid) continue;
        if (hasSpeedRamp(clip)) {
          // A ramped clip's source consumption rate isn't constant, so it
          // can't just be left to play natively (that would immediately
          // drift off the intended curve, and correcting it with the
          // regular 0.15s-drift threshold would fight the natural playback
          // constantly, producing visible stutter). Instead: pause it and
          // set its exact source time from the ramp curve every tick —
          // the same technique the export path uses, just per-frame at
          // preview framerate instead of per-output-frame at export
          // framerate. This is also the fix for ramped clips freezing on
          // their last frame: the OLD naive 1:1 time mapping could seek
          // straight past a ramped clip's actual (often shorter) source
          // range and hold on the final frame for the rest of its
          // on-timeline duration — exactly the "video looks stuck" bug.
          const localTime = mapOutputElapsedToSourceTime(clip, this._currentTime - (clip.startPosition ?? 0));
          if (!vid.paused) vid.pause();
          if (Math.abs(vid.currentTime - localTime) > 1 / 60) {
            vid.currentTime = Math.max(0, localTime);
          }
          continue;
        }
        const localTime = (clip.startTime ?? 0) + (this._currentTime - (clip.startPosition ?? 0));
        if (Math.abs(vid.currentTime - localTime) > 0.15) {
          vid.currentTime = Math.max(0, localTime);
        }
        if (vid.paused) vid.play().catch(() => {});
      }
      for (const [id, vid] of this.videoPool) {
        if (!activeClips.some(c => c.id === id) && !vid.paused) vid.pause();
      }

      // FPS-throttled draw — skip canvas work if the frame is too early or
      // the tab is hidden. This is the key mobile blinking fix.
      const frameIntervalMs = 1000 / (this._targetFps ?? 30);
      const shouldDraw = !document.hidden && (now - lastDrawMs) >= frameIntervalMs - 2; // 2 ms slack
      if (shouldDraw) {
        this._drawFrame();
        this.onTimeUpdate?.(this._currentTime);
        lastDrawMs = now;
      }

      this.rafId = requestAnimationFrame(loop);
    };

    this.rafId = requestAnimationFrame(loop);
  }

  // Target fps for the throttle — set by the caller via setTargetFps().
  private _targetFps: number = 30;
  public setTargetFps(fps: number) { this._targetFps = Math.max(1, fps); }

  // ── Draw all active clips to canvas ───────────────────────────────────
  private _drawFrame() {
    const { width, height } = this.canvas;
    this.ctx.clearRect(0, 0, width, height);
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, width, height);

    const activeClips = this._getActiveClips().sort(
      (a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)
    );

    for (const clip of activeClips) {
      const vid = this.videoPool.get(clip.id);
      if (!vid || vid.readyState < 2) continue;
      const x = clip.x ?? 0;
      const y = clip.y ?? 0;
      const w = (clip.width ?? width) * (clip.scale ?? 1);
      const h = (clip.height ?? height) * (clip.scale ?? 1);
      try { this.ctx.drawImage(vid, x, y, w, h); } catch {}
    }

    this.onFrameReady?.();
  }

  getVideoElement(clipId: string): HTMLVideoElement | undefined {
    return this.videoPool.get(clipId);
  }
}