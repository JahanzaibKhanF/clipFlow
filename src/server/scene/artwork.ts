import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gemoji } from "gemoji";
import { checkArtworkSvg } from "../../utils/ai/scene/svg";
import { facingOf, type Facing } from "./artworkFacing";

/** Noto Emoji pictures (Apache-2.0) found by gemoji names and emojilib keywords (both MIT); see THIRD_PARTY.md.
 *  Read from disk on first use, never imported: the 25 MB set must not reach any bundle. */
export type Artwork = { name: string; title: string; svg: string; facing: Facing };
export type Match = { name: string; score: number };
/** `names` say what the picture is; `tags` and `keys` are only things it is associated with. */
type Entry = { name: string; category?: string; names: string[][]; tags: string[][]; keys: string[][] };
type Library = { entries: Entry[]; bodies: Record<string, { body: string }> };

/** Below this a match is a guess, and a wrong picture is worse than none. */
export const MIN_SCORE = 0.5;
const SKIP = new Set("a an the of in on at with and some small big little large".split(" "));

const singular = (w: string) => (w.length < 4 || /(ss|us|is)$/.test(w) ? w : w.replace(/ies$/, "y").replace(/(s|x|z|ch|sh)es$/, "$1").replace(/s$/, ""));
export const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(singular);
const query = (text: string) => words(text).filter((w) => !SKIP.has(w));
const same = (a: string[], b: string[]) => a.length === b.length && a.every((w, i) => w === b[i]);

let library: Promise<Library> | undefined;
async function load(): Promise<Library> {
  const root = path.join(process.cwd(), "node_modules"), noto = path.join(root, "@iconify-json/noto");
  const [icons, chars, meta, keywords] = (await Promise.all([
    path.join(noto, "icons.json"), path.join(noto, "chars.json"), path.join(noto, "metadata.json"), path.join(root, "emojilib/dist/emoji-en-US.json"),
  ].map((f) => readFile(f, "utf8")))).map((t) => JSON.parse(t));
  const code = (id: string) => id.split("-").filter((c) => c !== "fe0f").join("-");
  const toCode = (emoji: string) => code([...emoji].map((c) => c.codePointAt(0)!.toString(16)).join("-"));
  const named = new Map(gemoji.map((g) => [toCode(g.emoji), g]));
  const byCode = new Map(Object.entries(chars as Record<string, string>).map(([id, name]) => [code(id), name]));
  const category = new Map(Object.entries(meta.categories as Record<string, string[]>).flatMap(([c, names]) => names.map((n) => [n, c] as const)));
  const seen = new Set<string>(), entries: Entry[] = [];
  for (const [emoji, keys] of Object.entries(keywords as Record<string, string[]>)) {
    const name = byCode.get(toCode(emoji)), info = named.get(toCode(emoji));
    const icon = name && icons.icons[name];
    if (!name || !icon || icon.hidden || icon.body.length > 60000 || seen.has(name)) continue;
    seen.add(name);
    entries.push({ name, category: category.get(name),
      names: [name, keys[0], info?.description ?? "", ...(info?.names ?? [])].map(words).filter((k) => k.length),
      tags: (info?.tags ?? []).map(words), keys: keys.slice(1).map(words).filter((k) => k.length),
    });
  }
  return { entries, bodies: icons.icons };
}
const ready = () => (library ??= load().catch((e) => { library = undefined; throw e; }));

function scorePhrase(q: string[], e: Entry): number {
  const named = e.names.findIndex((n) => same(q, n));
  if (named >= 0) return named < 3 ? 1 : 0.97;
  // A palm tree is a tree, but a tree house is not: only the end of a name says what it is.
  const main = e.names[0];
  if (q.length < main.length && same(q, main.slice(-q.length))) return 0.9;
  if (e.tags.some((k) => same(q, k))) return 0.75;
  const at = e.keys.findIndex((k) => same(q, k));
  // Later keywords are looser associations; past the first few they are guesses.
  if (at >= 0 && at < 7) return at < 3 ? 0.7 : 0.6;
  return q.every((w) => main.includes(w)) ? 0.55 : 0;
}
function score(q: string[], e: Entry): number {
  const whole = scorePhrase(q, e);
  // "red sports car": the last word names the thing, the others only describe it.
  return q.length < 2 ? whole : Math.max(whole, 0.75 * scorePhrase(q.slice(-1), e));
}

/** The best single match decides; agreement between the alternatives settles near-ties. */
const combined = (s: number[]) => { const best = Math.max(0, ...s); return best < MIN_SCORE ? 0 : Math.min(1, best + 0.05 * (s.filter((v) => v >= MIN_SCORE).reduce((a, v) => a + v, 0) - best)); };

/** Best pictures for a short query, best first. An empty list means no good match. */
export async function searchArtwork(text: string, alternatives: string[] = [], limit = 6): Promise<Match[]> {
  const { entries } = await ready();
  const queries = [text, ...alternatives.slice(0, 3)].map((t, i) => ({ q: query(t.slice(0, 80)), weight: i ? 0.9 : 1 })).filter(({ q }) => q.length);
  return entries.map((e) => ({ name: e.name, score: combined(queries.map(({ q, weight }) => weight * score(q, e))) }))
    .filter((m) => m.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, limit).map((m) => ({ ...m, score: Math.round(m.score * 100) / 100 }));
}

export async function getArtwork(name: string): Promise<Artwork | null> {
  const { entries, bodies } = await ready(), entry = entries.find((e) => e.name === name);
  if (!entry) return null;
  const svg = checkArtworkSvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128" width="512" height="512">${bodies[name].body}</svg>`);
  return { name, title: name.replace(/-/g, " "), svg, facing: facingOf(name, entry.category) };
}
