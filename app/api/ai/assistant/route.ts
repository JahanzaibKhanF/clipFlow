import { configuredCloudModels, createProvider, publicError, ProviderError, selection } from '../../../../src/server/ai/providers';
import { noteDailyLimit, takeFreeSlot } from '../../../../src/server/ai/geminiQuota';
import { MAX_PLAN_LAYERS, MAX_SAID, PLANNER, PLAN_TIMEOUT_MS, PLANNER_RULES, PLAN_SCHEMA, planMessage, readPlan, withStyle, type PlanRequest } from '../../../../src/utils/ai/assistantPlan';
import { backupModels } from '../../../../src/utils/ai/busyRetry';
import { freeOnly, localOnly, parseJsonObject } from '../graphics-agent/shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const short = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : ''), number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

// Dev-only, localhost-guarded. Turns what the user wrote into a checked plan; it changes nothing itself.
// One call to one free model per request: the small one, or a free backup when the page says that one is busy.
export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  let apiCalls = 0, client: ReturnType<typeof createProvider> | undefined;
  let chosen = selection(PLANNER);
  try {
    const raw = await request.text();
    if (raw.length > 40000) throw new ProviderError('input', 'Request too large.', 413);
    const body = JSON.parse(raw) as Partial<PlanRequest>, said = typeof body.said === 'string' ? body.said.trim() : '';
    if (!said || said.length > MAX_SAID || !Array.isArray(body.layers) || body.layers.length > MAX_PLAN_LAYERS || !Array.isArray(body.history)) throw new ProviderError('input', 'Invalid request.', 400);
    const layers = body.layers.map((l) => ({ ref: short(l?.ref, 20), kind: l?.kind, name: short(l?.name, 80), start: number(l?.start), end: number(l?.end), ...(l?.selected ? { selected: true } : {}) }));
    const history = body.history.slice(-6).map((h) => ({ said: short(h?.said, 300), layers: Array.isArray(h?.layers) ? h.layers.slice(0, 8).map((r) => short(r, 20)) : [], ...(Array.isArray(h?.notDone) && h.notDone.length ? { notDone: h.notDone.slice(0, 4).map((w) => short(w, 60)) } : {}), ...(h?.asked ? { asked: short(h.asked, 240) } : {}) }));
    if (body.backup) {
      const name = backupModels(configuredCloudModels().map((m) => m.name))[body.backup - 1];
      if (!name) throw new ProviderError('no_backup', 'There is no other free model.', 503);
      chosen = selection(name);
    }
    freeOnly(chosen.provider, chosen.model, true);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(Math.min(PLAN_TIMEOUT_MS, Math.max(1, number(body.timeoutMs) || PLAN_TIMEOUT_MS)))]);
    client = createProvider(chosen.provider, signal); await client.validate(chosen.model);
    await takeFreeSlot(chosen.provider, chosen.model, signal); apiCalls++;
    let text = '', finished = false;
    for await (const chunk of client.generate({ model: chosen.model, messages: [{ role: 'system', content: PLANNER_RULES }, { role: 'user', content: planMessage({ said, layers, history, playhead: number(body.playhead), total: number(body.total) }) }], schema: PLAN_SCHEMA, maxTokens: 8000, ...(body.backup ? { reasoning: { max_tokens: 2000 }, requireParameters: false } : { reasoning: { effort: 'medium' as const } }) })) {
      if (chunk.type === 'delta') text += chunk.text; else finished = !chunk.truncated;
      if (text.length > 16000) throw new ProviderError('size', 'The plan was too long.');
    }
    const plan = withStyle(parseJsonObject(text), said);
    if (!finished || !readPlan(plan, layers.map((l) => ({ ...l, id: l.ref })))) throw new ProviderError('invalid_response', 'The plan was not usable.', 502);
    return Response.json({ plan, apiCalls }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    noteDailyLimit(chosen.provider, chosen.model, safe);
    return Response.json({ error: safe.message, code: safe.code, apiCalls, ...(safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}) }, { status: safe.status });
  } finally { client?.abort(); }
}
