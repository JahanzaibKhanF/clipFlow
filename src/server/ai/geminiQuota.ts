import 'server-only';
import { GEMINI_FREE, isFreeGemini } from '../../utils/ai/geminiFree';
import { ProviderError } from './providers';

/**
 * Keeps the graphics experiment inside the free limits: refuses a call past the daily limit and
 * waits for a per-minute slot. A call is written down BEFORE it is made, so failed ones count too.
 * The ledger is one small file (no keys, no prompts), so a server restart does not forget calls.
 */
type Ledger = { day: string; count: Record<string, number>; recent: Record<string, number[]> };
const MINUTE = 61000;
// Google resets daily quotas at midnight Pacific time.
const pacificDay = (now: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
const fs = () => process.getBuiltinModule('node:fs');
const file = () => process.env.GEMINI_QUOTA_FILE || process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:os').tmpdir(), 'clipflow-gemini-quota.json');
function read(now: number): Ledger {
  try { const saved = JSON.parse(fs().readFileSync(file(), 'utf8')) as Ledger; if (saved.day === pacificDay(now)) return saved; } catch { /* first call */ }
  return { day: pacificDay(now), count: {}, recent: {} };
}
const write = (ledger: Ledger) => fs().writeFileSync(file(), JSON.stringify(ledger));

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => {
  const timer = setTimeout(done, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); fail(new DOMException('Stopped', 'AbortError')); }, { once: true });
});

export async function takeFreeSlot(provider: string, model: string, signal: AbortSignal, clock = { now: Date.now, sleep }): Promise<void> {
  if (provider !== 'gemini') return;
  if (!isFreeGemini(model)) throw new ProviderError('model', 'Only Gemini models on the free list may be used here.', 400);
  const { perDay, perMinute } = GEMINI_FREE[model];
  while (true) {
    const now = clock.now(), ledger = read(now), recent = (ledger.recent[model] ?? []).filter((t) => now - t < MINUTE);
    if ((ledger.count[model] ?? 0) >= perDay) throw new ProviderError('rate_limit', `Daily free limit of ${perDay} calls for ${model} reached.`, 429);
    if (recent.length < perMinute) {
      ledger.count[model] = (ledger.count[model] ?? 0) + 1; ledger.recent[model] = [...recent, now];
      write(ledger); return;
    }
    await clock.sleep(MINUTE - (now - recent[0]), signal);
  }
}
/** Google said the day is over for this model (calls were made elsewhere): believe it. */
export function noteDailyLimit(provider: string, model: string, error: ProviderError) {
  if (provider !== 'gemini' || !isFreeGemini(model) || !/daily/i.test(error.debugUpstream?.reason ?? '')) return;
  const ledger = read(Date.now()); ledger.count[model] = GEMINI_FREE[model].perDay; write(ledger);
}
