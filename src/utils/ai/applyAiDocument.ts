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
