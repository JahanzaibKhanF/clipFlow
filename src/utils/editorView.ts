/** Which editor opens: "simple" (one prompt box) or "advanced" (every panel and the timeline). */
export type EditorView = "simple" | "advanced";
const KEY = "clipflow:view";

/** The AI routes answer only in development and only on this computer (see `localOnly` in the routes). */
export const aiAvailable = () => process.env.NODE_ENV === "development" && typeof window !== "undefined"
  && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

/** The last choice; Simple view needs the AI, so without it the full editor opens. */
export function readView(): EditorView {
  if (!aiAvailable()) return "advanced";
  try { return localStorage.getItem(KEY) === "advanced" ? "advanced" : "simple"; } catch { return "simple"; }
}
export function saveView(view: EditorView) {
  try { localStorage.setItem(KEY, view); } catch { /* remembered until the page closes */ }
}
