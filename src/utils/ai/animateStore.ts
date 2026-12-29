/** The last drawings of AI Animate, kept in this browser (IndexedDB), with or without an account. */
import type { AnimateDrawing } from "./animateJob";

const DB = "clipflow-ai-animate", STORE = "drawings", OLD = "clipflow:ai-animate-drawings";
let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (opened ??= new Promise<IDBDatabase>((done, fail) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); opened = null; }; done(request.result); };
    request.onerror = () => fail(request.error);
  }).catch((e) => { opened = null; throw e; }));
}
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((done, fail) => {
    const transaction = db.transaction(STORE, mode), request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => done(request.result);
    transaction.onerror = transaction.onabort = () => fail(transaction.error);
  });
}
const usable = (d: AnimateDrawing) => d && typeof d.id === "string" && typeof d.code === "string" && typeof d.thumb === "string";
const newestFirst = (list: AnimateDrawing[]) => list.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

export async function loadDrawings(): Promise<AnimateDrawing[]> {
  // Up to 2026-12-29 drawings lived in the tab only. Move them over once.
  const old = (JSON.parse(sessionStorage.getItem(OLD) ?? "[]") as AnimateDrawing[]).filter(usable), now = Date.now();
  for (const [i, d] of old.entries()) await run("readwrite", (s) => s.put({ ...d, createdAt: d.createdAt ?? now - i }));
  if (old.length) sessionStorage.removeItem(OLD);
  return newestFirst((await run<AnimateDrawing[]>("readonly", (s) => s.getAll())).filter(usable));
}
export async function saveDrawing(drawing: AnimateDrawing, max: number): Promise<void> {
  await run("readwrite", (s) => s.put(drawing));
  // Counted in the database, not in this tab: another tab may have added some.
  for (const d of newestFirst(await run<AnimateDrawing[]>("readonly", (s) => s.getAll())).slice(max)) await removeDrawing(d.id);
}
export const removeDrawing = (id: string): Promise<void> => run<undefined>("readwrite", (s) => s.delete(id));
