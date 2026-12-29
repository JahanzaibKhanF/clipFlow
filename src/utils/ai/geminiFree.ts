/**
 * Gemini models the graphics experiment may use: only ones Google's pricing page marks "Free of
 * charge" for input and output (checked 2026-12-29), with the owner's real free limits. The
 * project has no billing. Anything not listed here is refused, whatever GEMINI_MODELS says.
 */
export const GEMINI_FREE: Record<string, { perDay: number; perMinute: number }> = {
  "gemini-4-hydrogen": { perDay: 20, perMinute: 5 },
  "gemini-3.8-flash": { perDay: 20, perMinute: 5 },
  "gemini-3.6-flash": { perDay: 20, perMinute: 5 },
  "gemini-helium": { perDay: 20, perMinute: 5 },
  "gemini-3.5-flash-lite": { perDay: 500, perMinute: 15 },
};
export const isFreeGemini = (model: string) => Object.prototype.hasOwnProperty.call(GEMINI_FREE, model);
