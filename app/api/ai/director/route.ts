import { DIRECTOR_TIMEOUT_MS, DIRECTOR_MAX_CALLS, DIRECTOR_TIMEOUT_MESSAGE } from "../../../../src/utils/ai/directorLimits";
import { createProvider, selection, configuredCloudModels, publicError, type ProviderId } from "../../../../src/server/ai/providers";
import { noteDailyLimit, takeFreeSlot } from "../../../../src/server/ai/geminiQuota";
import { prepareDirectorRequest, responseSchemaForScene, editorMessages, inspectCapabilities, type DirectorInput, type PlanCorrection } from "../../../../src/utils/ai/editorProtocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function localOnly(request: Request) {
  if (process.env.NODE_ENV !== "development") return new Response("Local AI is available in development only.", { status: 404 });
  const url = new URL(request.url), origin = request.headers.get("origin");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || (origin && origin !== url.origin)) return new Response("Open the editor on localhost to use local AI.", { status: 403 });
}
export async function GET(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  const cloud = configuredCloudModels();
  const provider = createProvider('ollama', AbortSignal.any([request.signal, AbortSignal.timeout(10000)]));
  try {
    return Response.json({ models: [...await provider.list(), ...cloud] }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    if (cloud.length) return Response.json({models:cloud,warning:"Ollama is unavailable; configured cloud models are listed."}, {headers:{"Cache-Control":"no-store"}});
    return new Response("Couldn’t reach Ollama. Install it from ollama.com, then open it or run ollama serve and refresh the list.", { status: 503 });
  } finally { provider.abort(); }
}

export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  let model = "";
  let providerId: ProviderId = "ollama";
  let format: object;
  let messages: ReturnType<typeof editorMessages>;
  let sceneInput: DirectorInput;
  let isCorrection = false, isBackup = false;
  let budgetMs = DIRECTOR_TIMEOUT_MS;
  let constructionMs = 0;
  let routing: ReturnType<typeof prepareDirectorRequest>["metrics"];
  const requestStarted = performance.now();
  try {
    const raw = await request.text();
    if (raw.length > 100000) return new Response("The scene is too large.", { status: 413 });
    const body = JSON.parse(raw) as { input: DirectorInput; correction?: PlanCorrection; model?: string; provider?: unknown; timeoutMs?: number; /** A free model that stands in for a busy one. */ backup?: boolean };
    if (typeof body.model !== "string" || !body.model || body.model.length > 200) throw new Error("Choose a model.");
    const selected = selection(body.model, body.provider);
    model = selected.model; providerId = selected.provider;
    sceneInput = body.input;
    isCorrection = !!body.correction; isBackup = body.backup === true && providerId === "openrouter";
    if (typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs)) budgetMs = Math.max(1, Math.min(DIRECTOR_TIMEOUT_MS, body.timeoutMs));
    const constructionStart = performance.now();
    const prepared = prepareDirectorRequest(body.input, body.correction);
    messages = prepared.messages;
    format = prepared.format;
    routing = prepared.metrics;
    if (prepared.route.mode === "clarify") {
      const result = { mode: "edit", version: 1, summary: prepared.route.clarification, operations: [] };
      return new Response(JSON.stringify({ type: "metrics", stage: "routing", ...routing, inferenceCalls: 0 }) + "\n" + JSON.stringify({ type: "result", text: JSON.stringify(result) }) + "\n", { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
    }
    constructionMs = performance.now() - constructionStart;
  } catch { return new Response("The editing request is invalid.", { status: 400 }); }

  const abort = new AbortController();
  const provider = createProvider(providerId, abort.signal);
  const stop = () => { abort.abort(); provider.abort(); };
  request.signal.addEventListener("abort", stop, { once: true });
  if (request.signal.aborted) stop();
  let timer = setTimeout(stop, Math.min(10000, budgetMs));
  try {
    await provider.validate(model);
  } catch(error) {
    request.signal.removeEventListener("abort", stop); stop();
    const safe = publicError(error);
    return new Response(safe.message, {status:safe.status});
  } finally { clearTimeout(timer); }
  if (abort.signal.aborted) { request.signal.removeEventListener("abort", stop); return new Response("Request stopped.", { status: 408 }); }

  const encoder = new TextEncoder();
  let finishStream: (() => void) | undefined;
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const finish = () => {
        if (closed) return;
        closed = true; clearTimeout(timer);
        request.signal.removeEventListener("abort", stop);
        abort.signal.removeEventListener("abort", finish);
        try { controller.close(); } catch { /* Reader already cancelled. */ }
      };
      finishStream = finish;
      const emit = (event: object) => { if (!closed && !abort.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n")); };
      abort.signal.addEventListener("abort", finish, { once: true });
      timer = setTimeout(() => {
        emit({ type: "error", message: DIRECTOR_TIMEOUT_MESSAGE });
        finish(); stop();
      }, Math.max(1, budgetMs - (performance.now() - requestStarted)));
      emit({ type: "metrics", stage: "prepared", provider: providerId, model, ...routing, constructionMs,
        preflightMs: performance.now() - requestStarted - constructionMs,
        promptChars: messages.reduce((sum, m) => sum + m.content.length, 0), schemaChars: JSON.stringify(format).length });
      try {
        for (let turn = 0; turn < (isCorrection ? 1 : DIRECTOR_MAX_CALLS); turn++) {
          emit({ type: "status", label: turn ? "Generating edits after tool lookup (call 2 of 2)…" : isCorrection ? "Correcting invalid edit data (final call)…" : "Your assistant is loading or reading the request…" });
          const started = performance.now();
          let firstContentMs: number | undefined;
          await takeFreeSlot(providerId, model, abort.signal); // Gemini: free models only, inside the free limits
          const response = provider.generate({ model, messages, schema: format, maxTokens: 4096, contextSize: 8192,
            // Free models that think need a limit, or they use the whole answer for it.
            ...(isBackup ? { maxTokens: 8000, reasoning: { max_tokens: 2000 }, requireParameters: false } : {}) });
          let text = "";
          for await (const chunk of response) {
            if (chunk.type === "finish") {
              emit({ type: "metrics", stage: "inference", provider: providerId, model, firstContentMs, correction: isCorrection, call: turn + 1,
                promptChars: messages.reduce((sum, m) => sum + m.content.length, 0), schemaChars: JSON.stringify(format).length, ...chunk.usage });
              if (chunk.truncated) {
                emit({ type: "error", message: "The assistant reached its output limit before finishing. Your scene was not changed. Try fewer edits." });
                return;
              }
              continue;
            }
            const delta = chunk.text;
            if (!delta) continue;
            if (firstContentMs === undefined) {
              firstContentMs = performance.now() - started;
              emit({ type: "metrics", stage: "firstContent", firstContentMs, call: turn + 1 });
            }
            text += delta;
            if (text.length > 100000) throw new Error("The generated edit was too large. Try fewer changes at once.");
            emit({ type: "delta", text: delta });
          }
          let capabilities: string | null;
          try { capabilities = inspectCapabilities(text); }
          catch {
            // Invalid model JSON is a candidate for the client's bounded repair,
            // not a transport error. Never apply it or surface parser internals.
            emit({ type: "result", text });
            return;
          }
          if (capabilities) {
            if (turn === 1 || isCorrection) throw new Error("The assistant could not finish choosing its tools. Try again.");
            messages = editorMessages(sceneInput);
            messages.push({ role: "assistant", content: text }, { role: "user", content: `Tool field schemas: ${capabilities}. Return the complete edit for the original request.` });
            format = responseSchemaForScene(sceneInput, false, Object.keys(JSON.parse(capabilities)));
            emit({ type: "metrics", stage: "routingFallback", routeMode: "fallback", routeReason: "Model requested capability inspection; full original scene restored.", promptChars: messages.reduce((n,m) => n+m.content.length, 0), schemaChars: JSON.stringify(format).length });
            emit({ type: "reset" });
            continue;
          }
          emit({ type: "result", text });
          return;
        }
      } catch (error) {
        noteDailyLimit(providerId, model, publicError(error));
        if (!abort.signal.aborted) emit({ type: "error", message: publicError(error).message + " Your scene was not changed." });
      } finally {
        finish(); stop();
      }
    },
    cancel() { finishStream?.(); stop(); },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
