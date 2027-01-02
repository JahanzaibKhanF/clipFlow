/**
 * The hidden library of the 3D sandbox, page side: which files a drawing uses, and fetching them. The worker has no
 * network, so the page hands the files in. Only names of the generated list can be loaded, whatever the code says.
 */
import { LIBRARY_FILES, type LibraryItem } from "./libraryList";
import { CAMERA_WORKER } from "./cameraWorker";
import { FILM_WORKER } from "./filmWorker";
import { GREEN_WORDS, LIBRARY_WORKER, LIGHT_WORDS, OTHER_NAMES } from "./libraryWorker";
import { usesLibrary } from "./generatedCanvasSandbox";

export { usesLibrary };

/** The library names in the code's texts. "tree" and `tree_${i}` stand for all names that begin so. */
export function libraryNames(code: string): string[] {
  if (!usesLibrary(code)) return [];
  const all = Object.keys(LIBRARY_FILES), found = new Set<string>();
  for (const m of code.matchAll(/(["'`])([A-Za-z][\w ]{2,24})(?=\1|\$\{)/g)) {
    const said = m[2].toLowerCase().trim().replace(/\s+/g, "_"), text = OTHER_NAMES[said] ?? said;
    if (LIBRARY_FILES[text]) found.add(text); else for (const n of all) if (n.startsWith(text)) found.add(n);
  }
  for (const m of code.matchAll(/\bLIB\s*\.\s*(\w+)/g)) { const n = m[1].toLowerCase(), known = LIBRARY_FILES[n] ? n : OTHER_NAMES[n]; if (known) found.add(known); } // LIB.name()
  if (new RegExp(`material\\s*\\(\\s*["'\`](${GREEN_WORDS.replace(/_\?/g, "[ _-]?")})`, "i").test(code)) { found.add("grass"); found.add("foliage"); } // the green surface, and real leaves for bodies that wear it
  if (found.has("leaves") && /(Sphere|hedron|Capsule|Cone|Cylinder|Box|Lathe)Geometry/.test(code)) found.add("foliage");
  for (const n in LIGHT_WORDS) if (new RegExp(`(["'\`])[\\w ]*(${LIGHT_WORDS[n]})[\\w ]*\\1`, "i").test(code)) found.add(n); // another word for a light
  // Some models wear a material of the library.
  for (const n of [...found]) for (const other of LIBRARY_FILES[n].needs ?? []) found.add(other);
  if (all.some((n) => n.startsWith("rock_") && found.has(n))) found.add("rock");
  // Light is always there, also for LIB.environment(scene) without a name.
  if (/\benvironment|\bLIB\s*\.\s*(env|light|sky)/i.test(code) && ![...found].some((n) => LIBRARY_FILES[n].kind === "environment")) found.add("day");
  return all.filter((n) => found.has(n));
}

const STORE = "clipflow-library-v1", opened = new Map<string, Promise<ArrayBuffer | undefined>>();
/** One file: from this page's memory, the browser's store, or the server. The name has a hash, so a stored file is never old. */
function file(name: string): Promise<ArrayBuffer | undefined> {
  let p = opened.get(name);
  if (!p) {
    p = read(`/library/${LIBRARY_FILES[name].file}`).catch(() => undefined);
    opened.set(name, p);
    void p.then((data) => { if (!data) opened.delete(name); }); // the next drawing may try again
  }
  return p;
}
async function read(url: string): Promise<ArrayBuffer> {
  const store = await globalThis.caches?.open(STORE).catch(() => undefined);
  const unzip = (r: Response) => new Response(r.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const kept = await store?.match(url).catch(() => undefined);
  if (kept) { try { return await unzip(kept); } catch { await store!.delete(url).catch(() => {}); } }
  let answer = await fetch(url).catch(() => undefined);
  if (!answer?.ok) answer = await fetch(url); // once more: a short network problem should not cost the good look
  if (!answer.ok) throw new Error("not found");
  const copy = answer.clone(), data = await unzip(answer);
  await store?.put(url, copy).catch(() => {}); // full or forbidden storage: then it is only slower
  return data;
}

export type LibraryInput = { source: string; /** What happens to the finished picture: filmWorker.ts. */ film: string; /** The star of the picture and a soft camera: cameraWorker.ts. */ camera: string; items: Record<string, { info: LibraryItem; data?: ArrayBuffer }> };
/** What the worker needs for this code, or undefined when it does not use the library. Missing files stay empty. */
export async function libraryFor(code: string): Promise<LibraryInput | undefined> {
  if (!usesLibrary(code)) return undefined;
  const names = libraryNames(code), data = await Promise.all(names.map(file));
  return { source: LIBRARY_WORKER, film: FILM_WORKER, camera: CAMERA_WORKER, items: Object.fromEntries(names.map((n, i) => [n, { info: LIBRARY_FILES[n], data: data[i] }])) };
}
