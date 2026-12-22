// Pure, DOM-free helpers for the live preview loop in page.tsx. Extracted so the
// race-condition fix (M1.1) has a small, directly testable unit: the bug was that
// setPlaying(true) is an async React state update, so a `playingRef.current` mirror
// kept in sync only via a useEffect was still stale (false) the instant the preview
// loop's while-condition was first checked — the loop exited before ever drawing a
// frame to the visible canvas. The fix (in page.tsx) sets the ref synchronously at
// the same moment the loop starts; these two functions are the loop's actual decision
// logic, unchanged by that fix and verifiable without a DOM.
export function loopPhase(nowMs: number, startMs: number, periodSeconds: number): number {
  const elapsed = (nowMs - startMs) / 1000;
  const phase = elapsed % periodSeconds;
  return phase < 0 ? phase + periodSeconds : phase;
}

export function shouldKeepPlaying(playing: boolean, token: number, currentToken: number): boolean {
  return playing && token === currentToken;
}
