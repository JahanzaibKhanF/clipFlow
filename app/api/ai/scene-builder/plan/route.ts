import { createProvider, selection, publicError, ProviderError } from '../../../../../src/server/ai/providers';
import { SCENE_SCHEMA, validateScenePlan } from '../../../../../src/utils/ai/scene/plan';
import { localOnly } from '../../graphics-agent/shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Dev-only, like the other experiments. One model call that returns a PLAN (no drawing, no code),
// and at most one correction call when that plan is missing or unusable. General guidance only.
const SYSTEM = `You plan short animated scenes made of ready-made emoji-style pictures. Return ONLY one compact JSON object, no prose and no markdown:
{"duration":6,"background":{"color":"#hex","color2":"#hex","groundColor":"#hex","groundHeight":0.25},"actors":[{"query":"","alternatives":["",""],"x":0.5,"y":0.5,"size":0.3,"depth":5,"facing":"auto","onGround":true,"start":0,"end":6,"motions":[{"type":"travel","start":0,"end":6,"from":{"x":-0.2,"y":0.7},"to":{"x":1.2,"y":0.7}}]}],"texts":[{"content":"","x":0.5,"y":0.15,"size":0.12,"color":"#hex","start":0,"end":6,"entrance":"fade"}]}

Coordinates are fractions of the frame, measured to the CENTRE of the picture: x 0 is left, 1 is right; y 0 is top, 1 is bottom. Times are seconds from the start of the scene; duration is 3 to 15.
background: color is the top (or whole) colour, color2 an optional bottom colour for a gradient. Give groundColor and groundHeight only when the scene has a floor, land or road.
actors: 3 to 8. The FIRST is the main subject and the largest that moves. Each is ONE single picture that an emoji set would have. query is its plain, specific everyday name of one or two words, without actions or colours; alternatives are 2 or 3 other names or close stand-ins. Add still actors that set the place. size is the longest side as a fraction of the shorter frame side: main subject 0.3 to 0.5, others 0.08 to 0.35. Higher depth is nearer and drawn in front. onGround is true for anything that stands, sits or rolls on the ground. Spread still actors out so they do not cover each other or the main subject.
motions (combine them freely): travel (from, to; use x or y below 0 or above 1 only to enter or leave the frame; use several in a row for a longer path), bounce (amount = height, count = number of bounces), hop (small jumps; amount, count), hover (gentle floating; amount, count), spin (count = turns), sway (amount = degrees, count), pulse (amount, count), fade (mode in or out), slide-in (side), pop-in. Give the main subject motion that fills the whole scene; something that walks or runs travels and hops about 2 low hops (amount 0.02 to 0.05) per second. Still things may sway or hover a little.
texts: 0 to 3, only when the request asks for words, a title or a greeting; otherwise []. entrance is none, fade, slide-in or pop-in.`;

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const started = performance.now(); let calls = 0;
  let client: ReturnType<typeof createProvider> | undefined;
  try {
    const body = await request.text();
    if (body.length > 4000) throw new ProviderError('input', 'Request too large.', 413);
    const { prompt, model } = JSON.parse(body);
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1000 || typeof model !== 'string' || model.length > 200) throw new ProviderError('input', 'Enter a prompt and select an available model.', 400);
    const chosen = selection(model);
    if (chosen.provider !== 'ollama' && !(chosen.provider === 'openrouter' && chosen.model.endsWith(':free'))) throw new ProviderError('model', 'The scene builder only uses free or local models.', 400);
    client = createProvider(chosen.provider, AbortSignal.any([request.signal, AbortSignal.timeout(180000)]));
    await client.validate(chosen.model);

    const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }];
    const ask = async () => {
      calls++; let raw = '';
      for await (const chunk of client!.generate({ model: chosen.model, messages, schema: SCENE_SCHEMA, maxTokens: 5000, contextSize: 12288, ...(chosen.provider === 'openrouter' ? { reasoning: { enabled: false } } : {}) })) {
        if (chunk.type === 'delta') raw += chunk.text;
        if (raw.length > 32000) throw new ProviderError('size', 'The plan was too long.');
        if (chunk.type === 'finish') return { raw, usage: chunk.usage, truncated: chunk.truncated };
      }
      throw new ProviderError('incomplete', 'The model stopped before finishing.');
    };
    const use = (r: Awaited<ReturnType<typeof ask>>) => {
      if (r.truncated) throw new Error('The answer was cut off. Use fewer actors and motions.');
      const json = r.raw.slice(r.raw.indexOf('{'), r.raw.lastIndexOf('}') + 1);
      let value: unknown; try { value = JSON.parse(json); } catch { throw new Error('The answer was not valid JSON.'); }
      return validateScenePlan(value);
    };
    let answer: Awaited<ReturnType<typeof ask>> | undefined, result: ReturnType<typeof validateScenePlan>;
    try { answer = await ask(); result = use(answer); }
    catch (err) {
      // A refused or failed connection is not something a second request can correct.
      if (err instanceof ProviderError && err.code !== 'empty') throw err;
      messages.push({ role: 'assistant', content: answer?.raw.slice(0, 6000) || '(no answer)' }, { role: 'user', content: `That plan could not be used: ${(err as Error).message} Send the complete corrected JSON object only.` });
      try { answer = await ask(); result = use(answer); }
      catch (again) { throw again instanceof ProviderError ? again : new ProviderError('invalid_response', `The model did not return a usable plan. ${(again as Error).message}`); }
    }
    return Response.json({ ...result, apiCalls: calls, model: chosen.model, usage: answer.usage, totalMs: performance.now() - started }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
    return Response.json({ error: safe.message, code: safe.code, apiCalls: calls, ...(safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}) }, { status: safe.status });
  } finally { client?.abort(); }
}
