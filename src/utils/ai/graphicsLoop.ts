/**
 * The write -> render -> look -> fix loop, without any network, DOM or model code: every step is
 * passed in, so the rules (round limit, call limit, never losing a better round) can be tested
 * with fake replies. Used by app/experiments/graphics-agent.
 */
/** `again`: the writer was already asked to fix this and it is still visible. */
export type Problem = { part: string; wrong: string; fix: string; again?: boolean };
/** The reviewer's answer about one problem the writer was asked to fix. */
export type Check = { fixed: boolean; seen: string };
export type Blind = { subject: string; sure?: number; motion: string; unclear: string };
export type LoopRound<F> = {
  n: number; code: string; frames?: F; error?: string; blind?: Blind; problems?: Problem[]; notes: string[];
  /** What the writer was asked to fix for this round, what it says it changed, and what the reviewer then saw. */
  asked?: Problem[]; changes?: string[]; checks?: Check[];
};
/** Each step reports how many provider calls it made, failed ones included. `stop`: the daily quota is gone. `busy`: temporarily rate-limited. */
export type Reply<T> = { ok: true; value: T; calls: number } | { ok: false; error: string; calls: number; stop?: boolean; busy?: boolean };
export type LoopSteps<F> = {
  write(input: { code?: string; problems?: Problem[]; runError?: string }): Promise<Reply<{ code: string; changes?: string[] }>>;
  render(code: string): Promise<{ frames: F } | { error: string }>;
  /** Must not be given the request. Leave out to save calls. */
  blind?(frames: F): Promise<Reply<Blind>>;
  /** `asked`: what the writer had to fix; `checks` answers in the same order. */
  review(frames: F, blind: Blind | undefined, asked: Problem[]): Promise<Reply<{ problems: Problem[]; checks?: Check[] }>>;
  /** Gets the rounds in shuffled order and answers with a position in that order. */
  compare(frames: F[]): Promise<Reply<{ best: number; why: string }>>;
  onRound?(rounds: LoopRound<F>[], calls: number): void;
};
export type LoopResult<F> = { rounds: LoopRound<F>[]; best: number | null; chosenBy: string; why?: string; order?: number[]; calls: number; stopped?: string };
export const MAX_ROUNDS = 3, MAX_LOOP_CALLS = 13, MAX_PROBLEMS = 5, BUSY_WAIT_MS = 120000, FIXES_PER_ROUND = 2;

/** Free models only: OpenRouter ids ending in ":free", never its auto-router aliases. */
export const isFreeModel = (name: unknown): name is string => typeof name === "string" && /^openrouter::(?!openrouter\/)[^\s]+:free$/.test(name);

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export function readProblems(v: unknown): Problem[] | null {
  if (!Array.isArray(v)) return null;
  const list = v.map((p) => ({ part: text(p?.part, 80), wrong: text(p?.wrong, 300), fix: text(p?.fix, 300), ...(p?.again === true ? { again: true } : {}) })).filter((p) => p.wrong && p.fix);
  return v.length && !list.length ? null : list.slice(0, MAX_PROBLEMS);
}
export function readBlind(v: Record<string, unknown>): Blind | null {
  const subject = text(v.subject, 300);
  return subject ? { subject, ...(typeof v.sure === "number" && v.sure >= 0 && v.sure <= 100 ? { sure: Math.round(v.sure) } : {}), motion: text(v.motion, 300), unclear: text(v.unclear, 400) } : null;
}

/** One entry per problem that was asked; no clear answer counts as not fixed. */
export function readChecks(v: unknown, count: number): Check[] {
  const list = Array.isArray(v) ? v : [];
  return Array.from({ length: count }, (_, i) => {
    const c = list.find((x) => Number(x?.n) === i + 1);
    return { fixed: c?.fixed === true, seen: text(c?.seen, 300) };
  });
}
/** The writer's "CHANGED 1: ..." lines, in order; an empty string where it said nothing. */
export function readChanges(before: string, count: number): string[] {
  const said = [...before.matchAll(/^\W*CHANGED\s*#?(\d+)\W*[:.)-]\W*(.+)$/gim)];
  return Array.from({ length: count }, (_, i) => text(said.find((m) => Number(m[1]) === i + 1)?.[2], 400));
}
/** The next round's work: ignored fixes first, then the most important new problems. */
export function nextFixes(asked: Problem[], checks: Check[], problems: Problem[]): Problem[] {
  const ignored = asked.flatMap((p, i) => (checks[i]?.fixed ? [] : [{ ...p, wrong: checks[i]?.seen || p.wrong, again: true }]));
  return [...ignored, ...problems].slice(0, FIXES_PER_ROUND);
}

export async function runGraphicsLoop<F>(steps: LoopSteps<F>, opts: { maxRounds?: number; maxCalls?: number; random?: () => number; wait?: (ms: number) => Promise<unknown> } = {}): Promise<LoopResult<F>> {
  const maxRounds = Math.min(opts.maxRounds ?? MAX_ROUNDS, MAX_ROUNDS), maxCalls = opts.maxCalls ?? MAX_LOOP_CALLS, random = opts.random ?? Math.random;
  const wait = opts.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const rounds: LoopRound<F>[] = [];
  let pending: Problem[] = [];
  let calls = 0, stopped: string | undefined, quotaGone = false;
  /** One retry per step, unless the provider says the quota is gone. `keep` calls stay in reserve. */
  async function ask<T>(what: string, step: () => Promise<Reply<T>>, note: (s: string) => void, keep: number): Promise<T | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (quotaGone) return null;
      if (calls + 1 + keep > maxCalls) { note(`${what}: skipped, call limit reached`); return null; }
      const r = await step(); calls += r.calls;
      if (r.ok) return r.value;
      note(`${what}: ${r.error}`);
      if (r.stop) { quotaGone = true; stopped = r.error; }
      // An immediate retry would only fail again and burn a call.
      else if (r.busy && attempt === 0) await wait(BUSY_WAIT_MS);
    }
    return null;
  }

  for (let n = 1; n <= maxRounds && !stopped; n++) {
    const last = rounds[rounds.length - 1], notes: string[] = [];
    const asked = pending;
    const written = await ask("write", () => steps.write(last ? { code: last.code, ...(last.error ? { runError: last.error } : {}), ...(asked.length ? { problems: asked } : {}) } : {}), (s) => notes.push(s), 1);
    if (!written) { stopped ??= `Round ${n} was not written. ${notes.join(" ")}`; break; }
    const round: LoopRound<F> = { n, code: written.code, notes, ...(asked.length ? { asked, changes: written.changes } : {}) }; rounds.push(round);
    const shown = await steps.render(written.code);
    if ("error" in shown) round.error = shown.error;
    else {
      const frames = shown.frames; round.frames = frames;
      steps.onRound?.([...rounds], calls);
      if (steps.blind) round.blind = (await ask("blind check", () => steps.blind!(frames), (s) => notes.push(s), 1)) ?? undefined;
      const seen = await ask("review", () => steps.review(frames, round.blind, asked), (s) => notes.push(s), 1);
      if (seen) {
        round.problems = seen.problems;
        if (asked.length) round.checks = asked.map((_, i) => seen.checks?.[i] ?? { fixed: false, seen: "" });
        pending = nextFixes(asked, round.checks ?? [], seen.problems);
      } else stopped ??= `Round ${n} was not reviewed, so there was nothing to fix.`;
    }
    steps.onRound?.([...rounds], calls);
    if (round.problems && !pending.length) break;
  }

  // Later is not better: the reviewer picks, without knowing which round is which.
  const drawn = rounds.filter((r) => r.frames !== undefined);
  if (drawn.length < 2) return { rounds, best: drawn[0]?.n ?? null, chosenBy: drawn.length ? "only round that ran" : "no round ran", calls, stopped };
  const order = drawn.map((r) => ({ r, k: random() })).sort((a, b) => a.k - b.k).map((x) => x.r), notes: string[] = [];
  const pick = await ask("compare", () => steps.compare(order.map((r) => r.frames!)), (s) => notes.push(s), 0);
  const winner = pick && order[pick.best];
  return winner
    ? { rounds, best: winner.n, chosenBy: "reviewer, order hidden", why: pick.why, order: order.map((r) => r.n), calls, stopped }
    : { rounds, best: drawn[0].n, chosenBy: `not compared, so the earliest round is kept. ${notes.join(" ")}`.trim(), order: order.map((r) => r.n), calls, stopped };
}
