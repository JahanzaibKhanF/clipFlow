/**
 * What was asked on the start page, until it became a plan or belongs to a saved project. A reload before that shows
 * the start page again, with the same words and files. It belongs to this tab and account and never leaves this browser.
 */
import type { AspectRatio } from "../types/types";
import type { PickedMediaFile } from "./pickMediaFiles";

export type StartDraft = { text: string; shape: AspectRatio; files: PickedMediaFile[] };
type Note = { id: string; owner: string; text: string; shape: AspectRatio; files: number };
const KEY = "clipflow:start-draft", DB = "clipflow-start", STORE = "files", DAY = 24 * 60 * 60000;
/** Larger files are not copied; they have to be added again after a reload. */
export const MAX_FILES_BYTES = 300 * 1024 * 1024;

const read = (): Note | null => { try { const note = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); return note && typeof note.text === "string" && typeof note.id === "string" ? note : null; } catch { return null; } };
const write = (note: Note) => { try { sessionStorage.setItem(KEY, JSON.stringify(note)); } catch { /* a convenience only */ } };

async function files<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((done, fail) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: "id" }); };
    request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error);
  });
  try {
    return await new Promise<T>((done, fail) => {
      const transaction = db.transaction(STORE, mode), request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => done(request.result); transaction.onerror = transaction.onabort = () => fail(transaction.error);
    });
  } finally { db.close(); }
}
const quietly = async <T,>(work: () => Promise<T>, otherwise: T): Promise<T> => { try { return await work(); } catch (e) { console.warn("[startDraft]", e); return otherwise; } };

export async function keepStart(owner: string, draft: StartDraft): Promise<void> {
  await dropStart();
  const id = crypto.randomUUID(), small = draft.files.reduce((sum, f) => sum + f.file.size, 0) <= MAX_FILES_BYTES;
  write({ id, owner, text: draft.text, shape: draft.shape, files: small ? draft.files.length : 0 });
  await quietly(async () => {
    // Left behind by tabs that were closed.
    for (const row of await files<{ id: string; at: number }[]>("readonly", (s) => s.getAll())) if (Date.now() - row.at > DAY) await files("readwrite", (s) => s.delete(row.id));
    if (small && draft.files.length) {
      await files("readwrite", (s) => s.put({ id, at: Date.now(), files: draft.files }));
      if (read()?.id !== id) await files("readwrite", (s) => s.delete(id)); // finished in the meantime
    }
  }, undefined);
}
/** The words were changed in the editor's box. */
export function retypeStart(text: string) { const note = read(); if (note && note.text !== text) write({ ...note, text }); }
export async function loadStart(owner: string): Promise<StartDraft | null> {
  const note = read();
  // Written as a guest and signed in since, in the same tab: still theirs.
  if (!note || (note.owner && note.owner !== owner)) return null;
  const row = note.files ? await quietly(() => files<{ files: PickedMediaFile[] } | undefined>("readonly", (s) => s.get(note.id)), undefined) : undefined;
  return { text: note.text, shape: note.shape, files: row?.files ?? [] };
}
export async function dropStart(): Promise<void> {
  const note = read(); if (!note) return;
  try { sessionStorage.removeItem(KEY); } catch { /* nothing kept */ }
  if (note.files) await quietly(() => files("readwrite", (s) => s.delete(note.id)), undefined);
}
