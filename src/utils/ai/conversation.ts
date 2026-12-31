import { assertSimpleOutcome } from "./simpleCommands";
import { sameEditorDocument, type EditorDocument, type EditorPlan } from "./editorPlan";
import type { DirectorInput } from "./editorProtocol";

export type ConversationTurn = { prompt: string; refs: { id: string; layer: string }[]; /** Its number in the undo history. */ change?: number };
export const CONVERSATION_LIMIT = 6;
const collections = { video: "clips", image: "images", text: "texts", audio: "audio", shape: "shapes", brush: "brushes", blur: "blurs" } as const;
const withoutLiterals = (s: string) => s.replace(/"[^"\n]*"|'[^'\n]*'|“[^”\n]*”/g, " ");

/** Store committed or confirmed-already-satisfied targets, never draft IDs or prior geometry. */
export function rememberEdit(history: ConversationTurn[], prompt: string, before: EditorDocument, after: EditorDocument, confirmedRefs: ConversationTurn["refs"] = []): ConversationTurn[] {
  const refs: ConversationTurn["refs"] = [];
  for (const [layer, field] of Object.entries(collections)) {
    for (const row of after[field as typeof collections[keyof typeof collections]]) {
      const old = before[field as typeof collections[keyof typeof collections]].find(item => item.id === row.id);
      if (!old || !sameEditorDocument(old, row)) refs.push({ id: row.id, layer });
    }
  }
  // An already-satisfied request still establishes a conversational subject.
  // Validate against current state; this records no document edit or undo entry.
  if (!refs.length) for (const ref of confirmedRefs) {
    const field = collections[ref.layer as keyof typeof collections];
    if (field && after[field].some(row => row.id === ref.id) && !refs.some(r => r.id === ref.id && r.layer === ref.layer)) refs.push(ref);
  }
  // Linked audio changes are part of the video edit, not a second conversational subject.
  const primary = refs.filter(ref => ref.layer !== "audio" || !after.audio.some(a => a.id === ref.id && refs.some(r => r.layer === "video" && r.id === a.clipId)));
  return [...history.slice(-(CONVERSATION_LIMIT - 1)), { prompt: prompt.slice(0, 500), refs: primary.slice(0, 32) }];
}

/** General provider context is independent of phrasing. Retain only three recent
 * turns, bounded text and stable references; never send historical property values.
 * Missing IDs remain marked missing so a model cannot silently pick an older target.
 * No rewriting or synthetic selection is applied to the provider's original input. */
export function providerConversation(input: DirectorInput, history: ConversationTurn[]): DirectorInput {
  const current = Object.entries(input.scene).flatMap(([layer, rows]) => rows.map(row => ({layer, id: String(row.id)})));
  return { ...input, contextPolicy: "complete", conversation: history.slice(-3).map(turn => ({
    prompt: turn.prompt.slice(0,300), refs: turn.refs.slice(0,12).map(ref => ({ ...ref,
      available: current.some(row => row.id === ref.id && row.layer === ref.layer),
    })),
  })) };
}

/** No model call: resolve only explicit anaphora; independent requests stay untouched.
 * Current scene validates every historical ID. Missing/ambiguous subjects ask instead
 * of falling back to a different older subject, even after undo or deletion. */
export function resolveConversation(input: DirectorInput, history: ConversationTurn[]): { input: DirectorInput; reason: string; clarification?: string } {
  const words = withoutLiterals(input.prompt);
  const reference = /^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:(?:now|also)\s+)?(?:make|change|move|animate|rotate|resize|scale|delete|remove|mute|unmute|trim|split|fade)\s+(?:(?:the\s+)?(?:last|previous)\s+(?:text|title|video|clip|image|layer)|that\s+(?:text|title|video|clip|image|layer)|it\b|its\b|them\b|their\b)/i;
  if (!reference.test(words)) return { input, reason: "Independent request; history omitted." };
  const rows = Object.entries(input.scene).flatMap(([layer, rows]) => rows.map(row => ({ id: String(row.id), layer })));
  const typed = words.match(/\b(?:last|previous|that)\s+(text|title|video|clip|image|layer)\b/i)?.[1]?.toLowerCase();
  const type = typed === "title" ? "text" : typed === "clip" ? "video" : typed === "layer" ? undefined : typed;
  const recent = history.slice(-CONVERSATION_LIMIT).reverse().find(turn => !type || turn.refs.some(r => r.layer === type));
  const refs = recent ? recent.refs.filter(r => !type || r.layer === type) : rows.filter(r => input.selectedIds.includes(r.id) && (!type || r.layer === type));
  const plural = /\b(them|their)\b/i.test(words);
  if (!refs.length || refs.some(ref => !rows.some(row => row.id === ref.id && row.layer === ref.layer))) return { input, reason: "Missing conversational target.", clarification: "The previous layer is no longer available. Select a current layer and refer to it explicitly." };
  if ((!plural && refs.length !== 1) || new Set(refs.map(r => r.layer)).size !== 1) return { input, reason: "Ambiguous conversational target.", clarification: "Which layer do you mean? Select it and name its layer type in your request." };
  const layer = refs[0].layer;
  const rewritten = input.prompt.replace(/\b(?:the\s+)?(?:last|previous|that)\s+(?:text|title|video|clip|image|layer)\b|\b(?:it|its|them|their)\b/i, `selected ${layer}`);
  return { input: { ...input, prompt: rewritten, selectedIds: [...new Set([...input.selectedIds.filter(id => !rows.some(r => r.id === id && r.layer === layer)), ...refs.map(r => r.id)])], references: refs }, reason: "Follow-up rewritten with current stable layer references." };
}

/** Conservative, observable postconditions, not a general natural-language judge.
 * Check final native state, so an already satisfied request need not add a fake op. */
export function assertRequestedOutcomes(input: DirectorInput, plan: EditorPlan, before: EditorDocument, after: EditorDocument): void {
  const words = withoutLiterals(input.prompt).toLowerCase();
  if (/\b(not|don't|except|unless|instead)\b/.test(words)) { assertSimpleOutcome(input, before, after); return; }
  const mute = /\b(unmute|mute)\b/.exec(words);
  if (mute && new Set(words.match(/\b(?:unmute|mute)\b/g)).size === 1) {
    const mentionedVideo = /\b(video|clip)\b/.test(words);
    const candidates = mentionedVideo ? before.clips : before.audio;
    const selected = candidates.filter(row => input.selectedIds.includes(row.id));
    const targets = selected.length ? selected : candidates.length === 1 ? candidates : [];
    if (targets.length === 1) {
      const wanted = mute[1] === "mute";
      const id = targets[0].id;
      const satisfied = mentionedVideo
        ? after.clips.some(c => c.id === id && c.muted === wanted) && after.audio.filter(a => a.clipId === id).every(a => a.muted === wanted)
        : after.audio.some(a => a.id === id && a.muted === wanted);
      if (!satisfied) throw new Error(`Incomplete edit: the requested ${mute[1]} was not included. Nothing was applied. Please try again.`);
    }
  }
  // "Add a box behind the title" asks for a box: a text that only says where something goes is not itself asked for.
  const wanted = words.replace(/\b(?:behind|beneath|under|underneath|below|above|over|around|beside|near|next to|in front of|on top of)\s+(?:(?:the|my|our|your|this|that|its|existing|selected|current|first|last)\s+)+(?:text|title)\b/g, " ");
  if (!input.beside && /\b(add|create|insert|write)\b/.test(wanted) && /\b(text|title)\b/.test(wanted) && !plan.operations.some(op => op.layer === "text" && ["add", "update"].includes(op.action))) throw new Error("Incomplete edit: the requested text was not included. Nothing was applied.");
  for (const ref of input.references ?? []) {
    if (!plan.operations.some(op => op.targetId === ref.id)) throw new Error("Incomplete edit: the referenced layer was not edited. Nothing was applied.");
  }
  assertSimpleOutcome(input, before, after);
}
