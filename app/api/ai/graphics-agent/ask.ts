import { createProvider, selection, publicError, ProviderError, type GenerationInput } from '../../../../src/server/ai/providers';

const MAX_TOKENS = 12000;

/**
 * One JSON answer from the model, shared by the plan, code and refine routes. Retries once,
 * only for an empty completion, and only if `maxCalls` allows it. `calls.used` counts every
 * request sent to the provider, failed ones included, so the page can show real usage.
 */
export async function askJson(request: Request, model: string, provider: unknown, input: Pick<GenerationInput, 'messages' | 'schema' | 'requireParameters'>, maxCalls: unknown, calls: { used: number }) {
  // One shared 180s budget covers the first attempt and the retry.
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(180000)]);
  const chosen = selection(model, provider);
  const client = createProvider(chosen.provider, signal);
  try {
    await client.validate(chosen.model);
    const { requireParameters, ...rest } = input;
    const attempt = async () => {
      calls.used++;
      const response = client.generate({
        model: chosen.model, ...rest, maxTokens: MAX_TOKENS, contextSize: 16384,
        // Reasoning is on by default for some free models and can use up the whole output
        // budget before any visible text (docs/ai-audit/phase3-stage1-results.md).
        ...(chosen.provider === 'openrouter' ? { reasoning: { enabled: false }, ...(requireParameters === false ? { requireParameters } : {}) } : {}),
      });
      let raw = '';
      for await (const chunk of response) {
        if (chunk.type === 'delta') raw += chunk.text;
        if (raw.length > 64000) throw new ProviderError('size', 'Response exceeded 64 KB.');
        if (chunk.type === 'finish') return { raw, truncated: chunk.truncated, usage: chunk.usage };
      }
      throw new ProviderError('incomplete', 'Model stream ended without a complete response.');
    };
    let result: Awaited<ReturnType<typeof attempt>>, retried = false;
    try { result = await attempt(); }
    catch (err) {
      if (err instanceof ProviderError && err.code === 'empty' && maxCalls !== 1) { retried = true; result = await attempt(); }
      else throw err;
    }
    if (result.truncated) throw new ProviderError('incomplete', 'The assistant reached its output limit before finishing.', 502);
    let value: unknown;
    // A whole-answer ```json fence is unwrapped; anything else around the JSON is still rejected.
    try { value = JSON.parse(result.raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1')); } catch { throw new ProviderError('invalid_response', 'The assistant did not return valid JSON.', 502); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderError('invalid_response', 'The assistant response was not a JSON object.', 502);
    return { value: value as Record<string, unknown>, retried, usage: result.usage, provider: chosen.provider, model: chosen.model };
  } finally { client.abort(); }
}

/** Error body shared by the three routes. Never keys, headers, request content or image data. */
export function errorResponse(error: unknown, started: number, calls: { used: number }, extra: object = {}) {
  const safe = error instanceof SyntaxError ? new ProviderError('input', 'Invalid request JSON.', 400) : publicError(error);
  return Response.json({
    error: safe.message, code: safe.code, totalMs: performance.now() - started, apiCalls: calls.used,
    ...(process.env.NODE_ENV === 'development' && safe.debugUpstream ? { debugUpstream: safe.debugUpstream } : {}), ...extra,
  }, { status: safe.status });
}
