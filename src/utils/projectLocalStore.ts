/**
 * Small things about saved projects that stay in this browser (IndexedDB) and never reach the server: what was
 * asked for in the prompt box, and a small picture. Per account and project, and only for the latest projects.
 */
export const MAX_PROJECTS = 20;
const DB = "clipflow-projects", STORES = ["requests", "pictures"] as const;
type Store = (typeof STORES)[number];
type Row = { key: string; owner: string; project: string; at: number; value: unknown };
const keyOf = (owner: string, project: string) => `${owner} ${project}`;

/** Everything but the newest `max` rows. */
export const rowsToDrop = <T extends { at: number }>(rows: T[], max = MAX_PROJECTS): T[] => [...rows].sort((a, b) => b.at - a.at).slice(max);
/** Rows of projects this account no longer has. Fresh ones may belong to a project that was saved a moment ago. */
export const goneRows = <T extends Pick<Row, "owner" | "project" | "at">>(rows: T[], owner: string, projects: string[], now: number): T[] =>
  rows.filter((r) => r.owner === owner && !projects.includes(r.project) && now - r.at > 60 * 60000);

let opened: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (opened ??= new Promise<IDBDatabase>((done, fail) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => { for (const name of STORES) request.result.createObjectStore(name, { keyPath: "key" }); };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); opened = null; }; done(request.result); };
    request.onerror = () => fail(request.error);
  }).catch((e) => { opened = null; throw e; }));
}
async function run<T>(name: Store, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((done, fail) => {
    const transaction = db.transaction(name, mode), request = work(transaction.objectStore(name));
    transaction.oncomplete = () => done(request.result);
    transaction.onerror = transaction.onabort = () => fail(transaction.error);
  });
}
/** All of this is a convenience: a full or blocked storage must never disturb the editor. */
const quietly = async <T,>(work: () => Promise<T>, otherwise: T): Promise<T> => { try { return await work(); } catch (e) { console.warn("[projectLocalStore]", e); return otherwise; } };

const put = (name: Store, owner: string, project: string, value: unknown) => quietly(async () => {
  await run(name, "readwrite", (s) => s.put({ key: keyOf(owner, project), owner, project, at: Date.now(), value }));
  for (const old of rowsToDrop(await run<Row[]>(name, "readonly", (s) => s.getAll()))) await run(name, "readwrite", (s) => s.delete(old.key));
}, undefined);
const get = (name: Store, owner: string, project: string) => quietly(async () => (await run<Row | undefined>(name, "readonly", (s) => s.get(keyOf(owner, project))))?.value, undefined);

/** `text`: what is still in the prompt box. `added`: the line that names the files added for it. */
export type KeptRequests = { entries: unknown; text: string; added: string };
/** Rows from before the words were kept are only the list. */
export const readKept = (value: unknown): KeptRequests => {
  const v = (Array.isArray(value) ? { entries: value } : value ?? {}) as Partial<KeptRequests>;
  return { entries: v.entries, text: typeof v.text === "string" ? v.text.slice(0, 1000) : "", added: typeof v.added === "string" ? v.added.slice(0, 300) : "" };
};
export const saveRequests = (owner: string, project: string, kept: KeptRequests) => put("requests", owner, project, kept);
export const loadRequests = async (owner: string, project: string) => readKept(await get("requests", owner, project));

export const savePicture = (owner: string, project: string, picture: Blob) => put("pictures", owner, project, picture);
export const loadPictures = (owner: string) => quietly(async () => (await run<Row[]>("pictures", "readonly", (s) => s.getAll()))
  .flatMap((r) => (r.owner === owner && r.value instanceof Blob ? [{ project: r.project, picture: r.value }] : [])), []);

/** The project was deleted. Its id is unique, so the account does not matter. */
export const forgetProject = (project: string) => quietly(async () => {
  for (const name of STORES) for (const r of await run<Row[]>(name, "readonly", (s) => s.getAll())) if (r.project === project) await run(name, "readwrite", (s) => s.delete(r.key));
}, undefined);
/** The account's projects as the server lists them: what belongs to others, deleted on another device, goes. */
export const forgetGoneProjects = (owner: string, projects: string[]) => quietly(async () => {
  for (const name of STORES) for (const r of goneRows(await run<Row[]>(name, "readonly", (s) => s.getAll()), owner, projects, Date.now())) await run(name, "readwrite", (s) => s.delete(r.key));
}, undefined);
