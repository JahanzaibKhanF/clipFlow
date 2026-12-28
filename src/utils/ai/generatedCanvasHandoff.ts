import type { GeneratedCanvasDetails } from "../../types/types";

/**
 * Handoff from app/experiments/graphics-agent (Graphics Agent Milestone 1/2 — no
 * shared AppContextProvider with /editor) to the real editor's "Add to timeline"
 * flow (Milestone 3). sessionStorage survives the navigation but not a new tab, which
 * is exactly the lifetime a one-shot "I just clicked Add to timeline" handoff needs.
 */
const HANDOFF_KEY = "clipflow:pending-generated-canvas";

export function writePendingHandoff(layer: GeneratedCanvasDetails): void {
  sessionStorage.setItem(HANDOFF_KEY, JSON.stringify(layer));
}

/** Reads the pending handoff WITHOUT clearing it — call clearPendingHandoff() once the layer is really in the project. */
export function readPendingHandoff(): GeneratedCanvasDetails | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && typeof parsed.id === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPendingHandoff(): void {
  try { sessionStorage.removeItem(HANDOFF_KEY); } catch { /* storage unavailable — nothing was pending */ }
}

/** Largest centred box with the layer's own aspect ratio that fits the composition. */
export function fitToComposition(
  layer: GeneratedCanvasDetails, compositionWidth: number, compositionHeight: number,
): GeneratedCanvasDetails {
  const scale = Math.min(compositionWidth / layer.width, compositionHeight / layer.height);
  if (!Number.isFinite(scale) || scale <= 0) return layer;
  const width = Math.round(layer.width * scale), height = Math.round(layer.height * scale);
  return {
    ...layer, width, height,
    x: Math.round((compositionWidth - width) / 2), y: Math.round((compositionHeight - height) / 2),
  };
}

/**
 * Pulled out of EditorWithSetup so the ORDERING CONTRACT condition 2 requires
 * ("insert the layer only AFTER the editor's saved project has finished restoring,
 * so autosave restore cannot overwrite it") is unit-testable without a React/DOM
 * harness: the real component calls restoreGeneratedCanvases(json) first (as part of
 * hydrating a resumed project, or `[]` for a brand-new one), flips a `restored` state,
 * and only THEN — in a separate, later effect — calls mergeHandoff on top of it. Doing
 * it in the other order is exactly the bug this guards against (see the test file).
 */
export function restoreGeneratedCanvases(json: Record<string, unknown>): GeneratedCanvasDetails[] {
  return Array.isArray(json.generatedCanvases) ? (json.generatedCanvases as GeneratedCanvasDetails[]) : [];
}

export function mergeHandoff(
  current: GeneratedCanvasDetails[],
  pending: GeneratedCanvasDetails | null,
): GeneratedCanvasDetails[] {
  if (!pending) return current;
  if (current.some(g => g.id === pending.id)) return current; // already applied — never duplicate
  return [...current, pending];
}
