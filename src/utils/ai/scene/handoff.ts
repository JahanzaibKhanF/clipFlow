import type { EditorDocument } from "../editorPlan";
import type { BuiltScene, SceneArt } from "./build";
import { validateScenePlan, type ScenePlan } from "./plan";

// The one-shot handoff of generatedCanvasHandoff.ts, for a whole scene from
// app/experiments/scene-builder. It carries the
// plan and the raw pictures, not finished layers, so the scene is laid out for the size of
// the project it lands in.
const SCENE_KEY = "clipflow:pending-scene";
export type PendingScene = { id: string; plan: ScenePlan; art: (SceneArt | null)[] };
export function writePendingScene(scene: PendingScene): void {
  sessionStorage.setItem(SCENE_KEY, JSON.stringify(scene));
}
export function readPendingScene(): PendingScene | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SCENE_KEY) ?? "null");
    return s && typeof s.id === "string" && Array.isArray(s.art) ? { id: s.id, art: s.art, plan: validateScenePlan(s.plan).plan } : null;
  } catch {
    return null;
  }
}
export function clearPendingScene(): void {
  try { sessionStorage.removeItem(SCENE_KEY); } catch { /* storage unavailable — nothing was pending */ }
}
/** The project with the scene in front of whatever it already has: one document, so one undo step. */
export function addSceneToDocument(doc: EditorDocument, scene: Pick<BuiltScene, "images" | "shapes" | "texts" | "duration">): EditorDocument {
  return {
    ...doc, images: [...doc.images, ...scene.images], shapes: [...doc.shapes, ...scene.shapes], texts: [...doc.texts, ...scene.texts],
    totalTime: Math.max(doc.totalTime, scene.duration),
  };
}
