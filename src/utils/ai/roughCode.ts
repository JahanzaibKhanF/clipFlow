/**
 * A drawing that is still being written, cut and closed so that it can already run in the sandbox.
 * Only for the rough live preview: the result is never kept, added or exported. No code runs here.
 */
import { isThreeCode } from "./generatedCanvasSandbox";

const KNOWN = new Set(("if for while switch catch function return typeof void new throw delete in of do else await yield super import "
  + "Math Number String Boolean Array Object Map Set Date JSON Float32Array Float64Array Uint8Array Uint8ClampedArray Path2D DOMMatrix OffscreenCanvas isNaN isFinite parseInt parseFloat Symbol Error Promise RegExp "
  + "phase fillEllipse roundedLimb smoothPath draw").split(" "));

/** The part of the reply inside its last code block, finished or not. */
export function codeSoFar(reply: string): string {
  const open = [...reply.matchAll(/```[a-zA-Z]*[ \t]*\n/g)].filter((m) => reply.slice(m.index! + m[0].length).trim()).map((m) => m.index! + m[0].length);
  for (const from of open.reverse()) {
    const inside = reply.slice(from), end = inside.indexOf("\n```");
    if (/\b(function|const|let|var)\b|\/\/\s*cycle/.test(inside)) return end >= 0 ? inside.slice(0, end) : inside;
  }
  return "";
}

/** The code up to its last complete statement, with every open block closed; null while there is none. */
export function closeCode(code: string): string | null {
  const stack: string[] = [], n = code.length;
  let cut = 0, depth = 0, last = "";
  for (let i = 0; i < n; i++) {
    const c = code[i], top = stack[stack.length - 1];
    if (top === "`") { // inside a template string
      if (c === "\\") i++;
      else if (c === "`") stack.pop();
      else if (c === "$" && code[i + 1] === "{") { stack.push("${"); i++; }
      continue;
    }
    if (c === "/" && code[i + 1] === "/") { const end = code.indexOf("\n", i); if (end < 0) break; i = end; continue; }
    if (c === "/" && code[i + 1] === "*") { const end = code.indexOf("*/", i + 2); if (end < 0) break; i = end + 1; continue; }
    if (c === "'" || c === '"' || (c === "/" && (!last || "(,=:[!&|?{};".includes(last)))) {
      let j = i + 1, set = false;
      while (j < n && (code[j] !== c || set)) { if (code[j] === "\\") j++; else if (c === "/" && code[j] === "[") set = true; else if (c === "/" && code[j] === "]") set = false; j++; }
      if (j >= n) break;
      i = j; last = c; continue;
    }
    if (c === "`") stack.push("`");
    else if (c === "{" || c === "(" || c === "[") stack.push(c);
    else if (c === "}" || c === ")" || c === "]") stack.pop();
    if (/\s/.test(c)) continue;
    last = c;
    if ((c === ";" || c === "}") && stack.every((s) => s === "{")) { cut = i + 1; depth = stack.length; }
  }
  return cut ? code.slice(0, cut) + "}".repeat(depth) : null;
}

/**
 * Something the sandbox can load: parts that are called but not written yet do nothing, and an
 * error in the middle of a frame keeps what was painted before it. Null while draw() has not begun, and for
 * 3D, where half a scene says nothing and every try would build it anew.
 */
export function roughCode(reply: string): string | null {
  const code = closeCode(codeSoFar(reply));
  if (!code || isThreeCode(code) || !/\bfunction\s+draw\s*\(|\bdraw\s*=/.test(code)) return null;
  const plain = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ""), missing = new Set<string>();
  for (const [, before, name] of plain.matchAll(/([.\w$]?)\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    if (before || KNOWN.has(name) || new RegExp(`\\bfunction\\s+${name.replace(/\$/g, "\\$")}\\b|\\b${name.replace(/\$/g, "\\$")}\\s*(?:=[^=]|:|,|\\)|\\}|\\])`).test(plain)) continue;
    missing.add(name);
  }
  // restore() more often than needed: a half-written frame may have saved and never restored.
  return `const draw = (() => {\n${[...missing].map((name) => `var ${name} = function () {};`).join("\n")}\n${code}\n;const all = draw; return function (ctx, t, w, h) { try { all(ctx, t, w, h); } catch (e) {} for (let i = 0; i < 40; i++) ctx.restore(); }; })();`;
}
