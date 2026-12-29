/**
 * The write -> render -> look -> fix loop, without any network, DOM or model code: every step is
 * passed in, so the rules (round limit, call limit, never losing a better round) can be tested
 * with fake replies. Used by app/experiments/graphics-agent.
 */
export type Problem = { part: string; wrong: string; fix: string };
export type Blind = { subject: string; motion: string; unclear: string };
export type LoopRound<F> = {
  n: number; code: string; frames?: F; error?: string; blind?: Blind; problems?: Problem[]; notes: string[];
};
/** Each step reports how many provider calls it made, failed ones included. `stop`: the daily quota is gone. `busy`: temporarily rate-limited. */
export type Reply<T> = { ok: true; value: T; calls: number } | { ok: false; error: string; calls: number; stop?: boolean; busy?: boolean };
export type LoopSteps<F> = {
  write(input: { code?: string; problems?: Problem[]; runError?: string }): Promise<Reply<string>>;
  render(code: string): Promise<{ frames: F } | { error: string }>;
  /** Must not be given the request. */
  blind(frames: F): Promise<Reply<Blind>>;
  review(frames: F, blind?: Blind): Promise<Reply<Problem[]>>;
  /** Gets the rounds in shuffled order and answers with a position in that order. */
  compare(frames: F[]): Promise<Reply<{ best: number; why: string }>>;
  onRound?(rounds: LoopRound<F>[], calls: number): void;
};
export type LoopResult<F> = { rounds: LoopRound<F>[]; best: number | null; chosenBy: string; why?: string; order?: number[]; calls: number; stopped?: string };
export const MAX_ROUNDS = 3, MAX_LOOP_CALLS = 13, MAX_PROBLEMS = 5, BUSY_WAIT_MS = 30000;

/** Free models only: OpenRouter ids ending in ":free", never its auto-router aliases. */
export const isFreeModel = (name: unknown): name is string => typeof name === "string" && /^openrouter::(?!openrouter\/)[^\s]+:free$/.test(name);

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
export function readProblems(v: unknown): Problem[] | null {
  if (!Array.isArray(v)) return null;
  const list = v.map((p) => ({ part: text(p?.part, 80), wrong: text(p?.wrong, 300), fix: text(p?.fix, 300) })).filter((p) => p.wrong && p.fix);
  return v.length && !list.length ? null : list.slice(0, MAX_PROBLEMS);
}
export function readBlind(v: Record<string, unknown>): Blind | null {
  const subject = text(v.subject, 300);
  return subject ? { subject, motion: text(v.motion, 300), unclear: text(v.unclear, 400) } : null;
}

export async function runGraphicsLoop<F>(steps: LoopSteps<F>, opts: { maxRounds?: number; maxCalls?: number; random?: () => number; wait?: (ms: number) => Promise<unknown> } = {}): Promise<LoopResult<F>> {
  const maxRounds = Math.min(opts.maxRounds ?? MAX_ROUNDS, MAX_ROUNDS), maxCalls = opts.maxCalls ?? MAX_LOOP_CALLS, random = opts.random ?? Math.random;
  const wait = opts.wait ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const rounds: LoopRound<F>[] = [];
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
    const code = await ask("write", () => steps.write(last ? { code: last.code, ...(last.error ? { runError: last.error } : { problems: last.problems }) } : {}), (s) => notes.push(s), 1);
    if (!code) { stopped ??= `Round ${n} was not written. ${notes.join(" ")}`; break; }
    const round: LoopRound<F> = { n, code, notes }; rounds.push(round);
    const shown = await steps.render(code);
    if ("error" in shown) round.error = shown.error;
    else {
      const frames = shown.frames; round.frames = frames;
      steps.onRound?.([...rounds], calls);
      round.blind = (await ask("blind check", () => steps.blind(frames), (s) => notes.push(s), 1)) ?? undefined;
      round.problems = (await ask("review", () => steps.review(frames, round.blind), (s) => notes.push(s), 1)) ?? undefined;
      if (!round.problems) stopped ??= `Round ${n} was not reviewed, so there was nothing to fix.`;
    }
    steps.onRound?.([...rounds], calls);
    if (round.problems && !round.problems.length) break;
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
