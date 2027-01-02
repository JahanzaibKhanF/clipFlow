/**
 * The graphics loop: draw a few different versions, look at each, keep the best, then fix it step
 * by step and keep a fix only when it is clearly better. No network, DOM or model code here: every
 * step is passed in, so the rules can be tested with fake replies. Used by app/experiments/graphics-agent.
 */
import { isFreeGemini } from "./geminiFree";
import { onceSeconds } from "./generatedCanvasSandbox";

export type Problem = { part: string; wrong: string; fix: string; /** The whole thing does not look like what it is. */ look?: boolean };
/** `loose`: what the blind check wants repaired. First things that do not look like what they are (`look`), then parts that are detached or in the wrong place. */
export type Blind = { subject: string; sure?: number; motion: string; unclear: string; loose?: Problem[] };
export type Drawing<F> = { name: string; code: string; by: string; frames?: F; error?: string; /** Small parts that were left out because their code has a mistake. */ missing?: string[]; blind?: Blind; notes: string[] };
/** `not reviewed` means the reviewer failed: such a round never counts and never replaces anything. */
export type FixResult = "accepted" | "rejected" | "broken" | "not reviewed" | "not written";
export type FixRound<F> = { n: number; from: string; result: FixResult; /** Repairs loose parts the blind check saw. */ loose?: boolean; /** Brings back a part that was left out. */ missing?: boolean; good: string[]; problems: Problem[]; changes?: string[]; why: string[]; reviewedBy?: string; drawing?: Drawing<F>; notes: string[] };
/** `calls`: provider calls made, failed ones included. `stop`: this model's day is over. `busy`: temporarily limited. `slow`: timed out. */
export type Reply<T> = { ok: true; value: T; calls: number; /** When another model than the one just asked delivered it. */ by?: string } | { ok: false; error: string; calls: number; stop?: boolean; busy?: boolean; slow?: boolean };
/** `name`: which drawing this is for ("first 2", "fix 1"). */
export type WriteInput<F> = { name?: string; take?: number; code?: string; good?: string[]; problems?: Problem[]; runError?: string; frames?: F };
export type LoopSteps<F> = {
  /** `last`: there is no other model after this one. */
  write(input: WriteInput<F>, model: string, last: boolean): Promise<Reply<{ code: string; changes?: string[] }>>;
  render(code: string, name: string): Promise<{ frames: F; missing?: string[] } | { error: string }>;
  /** Must not be given the request. */
  blind(frames: F, model: string): Promise<Reply<Blind>>;
  /** Drawings in shuffled order; answers with positions in that order, best first. */
  rank(frames: F[], model: string): Promise<Reply<{ order: number[]; why: string }>>;
  /** `tried`: problems whose fix was rejected, not to be listed again. */
  review(frames: F, info: { blind?: Blind; tried: Problem[] }, model: string): Promise<Reply<{ good: string[]; problems: Problem[] }>>;
  /** Which of two is better, by position, without knowing which one is new. */
  compare(first: F, second: F, model: string): Promise<Reply<{ better: 0 | 1 | null; clearly: boolean; why: string }>>;
};
export type LoopResult<F> = {
  firsts: Drawing<F>[]; ranking: string[]; rankedBecause: string; rounds: FixRound<F>[];
  first?: Drawing<F>; final?: Drawing<F>; calls: { writer: number; reviewer: number }; stopped?: string;
};
export type LoopOptions<F> = {
  /** In order of preference; the next one is used when one cannot answer. */
  writers: string[]; reviewers: string[]; takes?: number; maxRounds?: number; maxWriterCalls?: number; maxReviewerCalls?: number;
  /** Pauses before asking a busy model again; none means the next model at once. */
  busyWaits?: number[]; /** The same for the last model in the list, when there is nothing left to turn to. */ lastBusyWaits?: number[];
  /** Make the first drawings at the same time. Free per-minute limits are kept by the server. */
  parallel?: boolean; signal?: AbortSignal;
  /** Somebody waits for this one drawing: code that does not run gets a second repair with both errors and then a fresh start with another model. */
  persist?: boolean; /** false: nothing is mended after the first drawing. */ fixLoose?: boolean; /** No new try begins with less time than one usually needs (TRY_MS). */ timeLeft?: () => number;
  /** The best order to ask models in right now. */ order?: (models: string[]) => string[];
  random?: () => number; wait?: (ms: number) => Promise<unknown>; onUpdate?: (soFar: LoopResult<F>) => void;
};
/** In this order; the next one is used when one cannot answer. Free models only. */
export const FREE_WRITERS = ["gemini::gemini-4-hydrogen", "gemini::gemini-3.8-flash", "gemini::gemini-3.6-flash", "gemini::gemini-helium"];
export const FREE_REVIEWERS = ["gemini::gemini-3.5-flash-lite", "openrouter::particle-ai/particle-1:free"];
export const TAKES = 3, MAX_ROUNDS = 3, FIXES_PER_ROUND = 2, BUSY_WAIT_MS = 60000, FRAMES_PER_CYCLE = 8, LOOP_SECONDS = 3, TRY_MS = 90000;

/** Free only: OpenRouter ids ending in ":free" (never its auto-router) and Gemini models on the free list. */
export const isFreeModel = (name: unknown): name is string => typeof name === "string"
  && (/^openrouter::(?!openrouter\/)[^\s]+:free$/.test(name) || (name.startsWith("gemini::") && isFreeGemini(name.slice(8))));

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export function readProblems(v: unknown): Problem[] | null {
  if (!Array.isArray(v)) return null;
  const list = v.map((p) => ({ part: text(p?.part, 80), wrong: text(p?.wrong, 300), fix: text(p?.fix, 300) })).filter((p) => p.wrong && p.fix);
  return v.length && !list.length ? null : list.slice(0, 12);
}
export const readGood = (v: unknown) => (Array.isArray(v) ? v.map((g) => text(g, 200)).filter(Boolean).slice(0, 6) : []);
export function readBlind(v: Record<string, unknown>): Blind | null {
  const subject = text(v.subject, 300), loose = [...(readProblems(v.unlike) ?? []).map((p) => ({ ...p, look: true })), ...(readProblems(v.loose) ?? [])].slice(0, FIXES_PER_ROUND);
  return subject ? { subject, ...(typeof v.sure === "number" && v.sure >= 0 && v.sure <= 100 ? { sure: Math.round(v.sure) } : {}), motion: text(v.motion, 300), unclear: text(v.unclear, 400), ...(loose.length ? { loose } : {}) } : null;
}
/** Letters, best first, to positions. Every drawing must appear exactly once. */
export function readRanking(v: unknown, count: number): number[] | null {
  if (!Array.isArray(v) || v.length !== count) return null;
  const order = v.map((l) => ["A", "B", "C", "D"].indexOf(String(l).trim().toUpperCase()));
  return order.every((i) => i >= 0 && i < count) && new Set(order).size === count ? order : null;
}
/** The writer's "CHANGED 1: ..." lines, in order; an empty string where it said nothing. */
export function readChanges(before: string, count: number): string[] {
  const said = [...before.matchAll(/^\W*CHANGED\s*#?(\d+)\W*[:.)-]\W*(.+)$/gim)];
  return Array.from({ length: count }, (_, i) => text(said.find((m) => Number(m[1]) === i + 1)?.[2], 400));
}
/** Times of the frames to look at: evenly over one repeat of the movement (the writer's "// cycle: S"), around mid-loop. A movement that plays once is seen from its first to its last moment. */
export function cycleTimes(code: string): number[] {
  const once = onceSeconds(code); if (once) return Array.from({ length: FRAMES_PER_CYCLE }, (_, i) => (i * once) / (FRAMES_PER_CYCLE - 1));
  const said = Number(/\/\/\s*cycle:\s*(\d*\.?\d+)/i.exec(code)?.[1]), cycle = said >= 0.2 && said <= LOOP_SECONDS ? said : LOOP_SECONDS;
  return Array.from({ length: FRAMES_PER_CYCLE }, (_, i) => (LOOP_SECONDS - cycle) / 2 + (i * cycle) / FRAMES_PER_CYCLE);
}

export async function runGraphicsLoop<F>(steps: LoopSteps<F>, opts: LoopOptions<F>): Promise<LoopResult<F>> {
  const takes = Math.min(opts.takes ?? TAKES, TAKES), maxRounds = Math.min(opts.maxRounds ?? MAX_ROUNDS, MAX_ROUNDS), random = opts.random ?? Math.random;
  const wait = opts.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const models = { writer: opts.writers, reviewer: opts.reviewers }, max = { writer: opts.maxWriterCalls ?? 10, reviewer: opts.maxReviewerCalls ?? 40 };
  const out: LoopResult<F> = { firsts: [], ranking: [], rankedBecause: "", rounds: [], calls: { writer: 0, reviewer: 0 } };
  const update = () => opts.onUpdate?.({ ...out, firsts: [...out.firsts], rounds: [...out.rounds] });
  const finished = new Set<string>(), busyWaits = opts.busyWaits ?? [BUSY_WAIT_MS, BUSY_WAIT_MS * 2], open = { writer: 0, reviewer: 0 };

  /** Tries a model again when that can help (longer pauses when it is busy), then the next model. */
  async function ask<T>(kind: "writer" | "reviewer", what: string, notes: string[], step: (model: string, last: boolean) => Promise<Reply<T>>, without?: Set<string>): Promise<{ value: T; by: string } | null> {
    const others = models[kind].filter((m) => !without?.has(m)), list = opts.order?.(others.length ? others : models[kind]) ?? (others.length ? others : models[kind]);
    for (const [i, model] of list.entries()) {
      const last = !list.slice(i + 1).some((m) => !finished.has(m)), waits = last ? opts.lastBusyWaits ?? busyWaits : busyWaits;
      for (let attempt = 0; attempt < 3 && !finished.has(model); attempt++) {
        if (opts.signal?.aborted) return null;
        if (out.calls[kind] + open[kind] >= max[kind]) { notes.push(`${what}: ${kind} call limit reached`); return null; }
        open[kind]++; const r = await step(model, last).finally(() => { open[kind]--; }); out.calls[kind] += r.calls;
        if (r.ok) return { value: r.value, by: r.by ?? model };
        notes.push(`${what} by ${model}: ${r.error}`);
        if (r.stop) finished.add(model);
        if (r.slow || (!r.busy && attempt === 1)) break;
        if (r.busy && !r.stop) { if (attempt >= waits.length) break; await wait(waits[attempt]); }
      }
    }
    return null;
  }
  const time = () => !opts.signal?.aborted && (opts.timeLeft?.() ?? Infinity) >= TRY_MS;
  /** Writes and renders; code that does not run gets one repair with its error (not with `once`), and more with `persist`. */
  async function make(name: string, notes: string[], input: WriteInput<F>, once = false): Promise<{ drawing: Drawing<F>; changes?: string[] } | null> {
    const wrote = await ask("writer", `write ${name}`, notes, (m, last) => steps.write({ ...input, name }, m, last));
    if (!wrote) return null;
    const drawing: Drawing<F> = { name, code: wrote.value.code, by: wrote.by, notes };
    let shown = await steps.render(drawing.code, name), changes = wrote.value.changes; const errors: string[] = [], failed = new Set([wrote.by]);
    const use = async (next: { value: { code: string }; by: string }) => { drawing.code = next.value.code; drawing.by = next.by; failed.add(next.by); shown = await steps.render(drawing.code, name); };
    while ("error" in shown && !once) {
      notes.push(`${name} did not run: ${shown.error}`); errors.push(shown.error);
      if (errors.length > (opts.persist ? 2 : 1) || (errors.length > 1 && !time())) break;
      const error = errors.length === 1 ? errors[0] : `${errors[0].slice(0, 420)}\nAfter a first repair there was this error: ${errors[1].slice(0, 420)}\nBoth must be gone.`;
      const repaired = await ask("writer", `repair ${name}`, notes, (m, last) => steps.write({ name, code: drawing.code, runError: error }, m, last));
      if (!repaired) break; await use(repaired);
    }
    // Repairs did not help: another model starts again from the words.
    if ("error" in shown && !once && opts.persist && time()) {
      const fresh = await ask("writer", `write ${name} again`, notes, (m, last) => steps.write({ ...input, name }, m, last), failed);
      if (fresh) { await use(fresh); changes = fresh.value.changes; }
    }
    if ("error" in shown) { drawing.error = shown.error; if (once) notes.push(`${name} did not run: ${shown.error}`); } else { drawing.frames = shown.frames; drawing.missing = shown.missing; }
    return { drawing, changes };
  }
  const look = async (d: Drawing<F>) => { d.blind = (await ask("reviewer", `blind check ${d.name}`, d.notes, (m) => steps.blind(d.frames!, m)))?.value; };

  const draw = async (take: number) => {
    const notes: string[] = [], made = await make(`first ${take}`, notes, { take });
    if (!made) { out.stopped = notes.join(" "); return false; }
    out.firsts.push(made.drawing); update();
    if (made.drawing.frames) { await look(made.drawing); update(); }
    return true;
  };
  if (opts.parallel) {
    await Promise.all(Array.from({ length: takes }, (_, i) => draw(i + 1)));
    out.firsts.sort((a, b) => a.name.localeCompare(b.name));
  } else for (let take = 1; take <= takes; take++) if (!await draw(take)) break;
  const drawn = out.firsts.filter((d) => d.frames);
  if (!drawn.length) { out.stopped ??= "No first drawing ran."; return out; }
  out.stopped = undefined;
  out.first = out.final = drawn[0]; out.ranking = [drawn[0].name]; out.rankedBecause = "only one drawing ran";
  if (drawn.length > 1) {
    const shuffled = drawn.map((d) => ({ d, k: random() })).sort((a, b) => a.k - b.k).map((x) => x.d), notes: string[] = [];
    const ranked = await ask("reviewer", "rank", notes, (m) => steps.rank(shuffled.map((d) => d.frames!), m));
    if (!ranked) { out.ranking = []; out.rankedBecause = `not ranked, so the first drawing is kept. ${notes.join(" ")}`; out.stopped = "The drawings were not ranked."; update(); return out; }
    out.ranking = ranked.value.order.map((i) => shuffled[i].name); out.rankedBecause = ranked.value.why;
    out.first = out.final = shuffled[ranked.value.order[0]];
  }
  update();

  let current = out.first!; const tried: Problem[] = [];
  // Loose parts are repaired once, also when no other fixes are wanted.
  const missing: Problem[] = current.missing?.length ? [{ part: "a part whose code has a mistake and was left out", wrong: current.missing.slice(0, 2).map((m) => m.slice(0, 145)).join(" | "), fix: "Write this part so that it runs and can be seen; change nothing else." }] : [];
  const loose = opts.fixLoose === false ? [] : [...missing, ...(current.blind?.loose ?? [])].slice(0, FIXES_PER_ROUND);
  for (let n = 1; n <= Math.max(maxRounds, loose.length ? 1 : 0); n++) {
    const round: FixRound<F> = { n, from: current.name, result: "not reviewed", good: [], problems: [], why: [], notes: [] };
    if (n === 1 && loose.length) { round.loose = true; if (missing.length) round.missing = true; round.problems = loose; }
    else {
      const seen = await ask("reviewer", "review", round.notes, (m) => steps.review(current.frames!, { blind: current.blind, tried }, m));
      if (!seen) { out.rounds.push(round); out.stopped = `Fix ${n}: the reviewer did not answer.`; break; }
      round.reviewedBy = seen.by; round.good = seen.value.good; round.problems = seen.value.problems.slice(0, FIXES_PER_ROUND);
      if (!round.problems.length) break;
    }
    out.rounds.push(round);
    const made = await make(`fix ${n}`, round.notes, { code: current.code, good: round.good, problems: round.problems, frames: current.frames }, round.loose);
    if (!made) { round.result = "not written"; out.stopped = `Fix ${n} was not written.`; break; }
    round.drawing = made.drawing; round.changes = made.changes; update();
    if (!made.drawing.frames) { round.result = "broken"; round.why = [made.drawing.error!]; tried.push(...round.problems); update(); continue; }
    // Asked twice with the order swapped, so a habit of preferring one side cannot decide.
    let better = true;
    for (const newFirst of random() < 0.5 ? [true, false] : [false, true]) {
      const pair = newFirst ? [made.drawing, current] : [current, made.drawing];
      const vote = await ask("reviewer", "compare", round.notes, (m) => steps.compare(pair[0].frames!, pair[1].frames!, m));
      if (!vote) { better = false; round.why = []; out.stopped = `Fix ${n} was not compared, so it was not used.`; break; }
      const forNew = vote.value.better !== null && pair[vote.value.better] === made.drawing;
      round.why.push(`${vote.value.better === null ? "same" : forNew ? "new" : "old"}${vote.value.clearly ? ", clearly" : ""}: ${vote.value.why}`);
      if (!forNew || !vote.value.clearly) { better = false; break; }
    }
    if (out.stopped) break;
    round.result = better ? "accepted" : "rejected";
    if (better) { await look(made.drawing); current = out.final = made.drawing; } else tried.push(...round.problems);
    update();
  }
  update();
  return out;
}
