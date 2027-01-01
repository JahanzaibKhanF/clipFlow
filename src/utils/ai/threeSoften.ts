/**
 * The second try for 3D code that stopped with an error: every statement is guarded by itself, so one small mistake
 * costs one small part and not the whole scene. This text runs inside the closed 3D worker, and only after the code
 * has failed as it was written. The saved code never changes; preview, export and a reopened project all come to the
 * same picture, because the same code always fails at the same places.
 * The code is read with acorn (MIT, public/vendor), handed in as text like Three.js.
 */
export const ACORN_URL = "/vendor/acorn-8.15.0.js";

/** More different places than this is not a small mistake. */
export const MOST_SKIPPED = 12;

let source: Promise<string> | null = null;
/** The parser's text, or undefined when it cannot be fetched: then the first error simply stands. */
export const softenSource = (): Promise<string | undefined> => {
  source ??= fetch(ACORN_URL).then((r) => (r.ok ? r.text() : ""));
  return source.then((text) => (text.includes("acorn") ? text : Promise.reject(new Error("no parser")))).catch(() => { source = null; return undefined; });
};

export const SOFTEN_WORKER = String.raw`
function soften(acorn, code) {
  const tree = acorn.parse(code, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }), edits = [], places = [];
  const edit = (from, to, text) => edits.push({ from, to, text, n: edits.length });
  const end = (s, from, to) => { places.push({ line: code.slice(0, s.start).split('\n').length, text: code.slice(s.start, s.end).replace(/\s+/g, ' ').slice(0, 110) }); edit(from, to, '}catch(e$){skip$(' + (places.length - 1) + ',e$)}'); };
  const names = (p) => (!p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'ObjectPattern' ? p.properties.flatMap((x) => names(x.value || x.argument)) : p.type === 'ArrayPattern' ? p.elements.flatMap(names) : p.type === 'AssignmentPattern' ? names(p.left) : p.type === 'RestElement' ? names(p.argument) : []);
  const inside = (n) => { for (const k in n) { const v = n[k]; if (v && typeof v === 'object') (Array.isArray(v) ? v : [v]).forEach((x) => { if (x && typeof x.type === 'string') walk(x, n, k); }); } };
  function walk(n, parent, key) {
    const list = Array.isArray(parent && parent[key]) && (parent.type === 'Program' || parent.type === 'BlockStatement' || parent.type === 'SwitchCase' && key === 'consequent'), body = list || key === 'consequent' && parent.type === 'IfStatement' || key === 'alternate' && parent.type === 'IfStatement' || key === 'body' && /^(For|While|DoWhile)/.test(parent.type);
    if (n.type === 'VariableDeclaration' && list && n.declarations.some((d) => d.init)) {
      const all = n.declarations, first = all[0]; edit(n.start, first.start, (n.kind === 'var' ? 'var ' : 'let ') + all.flatMap((d) => names(d.id)).join(',') + ';try{');
      all.forEach((d, i) => {
        if (i) { end(all[i - 1], all[i - 1].end, d.start); edit(d.start, d.start, 'try{'); }
        if (!d.init) edit(d.start, d.end, 'void 0'); else { const wide = d.id.type !== 'Identifier'; if (wide) edit(d.start, d.start, ';('); inside(d); if (wide) edit(d.end, d.end, ')'); }
      });
      end(all[all.length - 1], all[all.length - 1].end, n.end); return;
    }
    const guard = body && !n.directive && (/^(Expression|If|For|While|DoWhile|Switch|Return)/.test(n.type) && /Statement$/.test(n.type));
    if (guard) edit(n.start, n.start, 'try{'); inside(n); if (guard) end(n, n.end, n.end);
  }
  walk(tree, null, '');
  // Edits at one place keep the order in which they were made: outer beginnings first, inner ends first.
  edits.sort((a, b) => a.from - b.from || a.n - b.n); let out = '', at = 0;
  for (const e of edits) { out += code.slice(at, e.from) + e.text; at = Math.max(at, e.to); }
  return { code: out + code.slice(at), places };
}`;
