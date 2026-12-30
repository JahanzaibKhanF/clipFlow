import type { EditorDocument } from "./editorPlan";
import type { GeneratedCanvasDetails } from "../../types/types";

/**
 * The AI Director only ever produces an EditorDocument — it has no concept of a
 * generated-canvas layer (Graphics Agent Milestone 3) and must never be able to
 * clear one just by applying an otherwise-unrelated plan. Pulled out of
 * useAppContext.tsx's applyAiDocument so this exact merge contract is unit-testable
 * without a React/DOM harness: whatever the AI plan says, the CURRENT
 * generatedCanvases value always wins, never the plan's (absent) one.
 */
export function mergeAiDocument(
  next: EditorDocument,
  currentGeneratedCanvases: GeneratedCanvasDetails[],
): EditorDocument & { generatedCanvases: GeneratedCanvasDetails[] } {
  return { ...next, generatedCanvases: currentGeneratedCanvases };
}

/**
 * The Director stacks new layers in front of everything it knows, but it does not know generated canvases: a new
 * title could end up behind a drawing. New layers that it put in front of all others move in front of the drawings
 * too; the order among them stays, and layers it placed further back on purpose stay there.
 */
export function raiseNewLayers(before: EditorDocument, next: EditorDocument, generated: { zIndex?: number }[]): EditorDocument {
  if (!generated.length) return next;
  const lists = ["texts", "images", "blurs", "shapes", "brushes"] as const, z = (l: { zIndex?: number }) => l.zIndex ?? 0;
  const old = new Set(lists.flatMap((k) => before[k].map((l) => l.id))), front = Math.min(0, ...[...lists.flatMap((k) => before[k] as { zIndex?: number }[]), ...before.clips].map(z));
  const isNew = (l: { id: string; zIndex?: number }) => !old.has(l.id) && z(l) < front, fresh = lists.flatMap((k) => (next[k] as { id: string; zIndex?: number }[]).filter(isNew));
  const by = fresh.length ? Math.max(...fresh.map(z)) - Math.min(...generated.map(z)) + 1 : 0;
  if (by <= 0) return next;
  const raise = <T extends { id: string; zIndex?: number }>(list: T[]) => list.map((l) => (isNew(l) ? { ...l, zIndex: z(l) - by } : l));
  return { ...next, texts: raise(next.texts), images: raise(next.images), blurs: raise(next.blurs), shapes: raise(next.shapes), brushes: raise(next.brushes) };
}
