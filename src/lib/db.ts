import type { Entry, Recording } from './types.ts';

type Batch = { id?: number; tabId: number; t: number; size: number; entries: Entry[] };
export type Saved = { id: string; savedAt: number; title: string; url: string; recording: Recording };

const MAX_TAB_BYTES = 60_000_000;
const MAX_SAVED = 20;

let opened: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
	return (opened ??= new Promise((resolve, reject) => {
		const request = indexedDB.open('rewind', 1);
		request.onupgradeneeded = () => {
			const batches = request.result.createObjectStore('batches', { keyPath: 'id', autoIncrement: true });
			batches.createIndex('tab', 'tabId');
			request.result.createObjectStore('saved', { keyPath: 'id' });
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => {
			opened = undefined;
			reject(request.error);
		};
	}));
}

/** Runs requests in one transaction, and waits until it is stored */
async function run<T>(store: 'batches' | 'saved', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
	const tx = (await open()).transaction(store, mode);
	const request = work(tx.objectStore(store));
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve(request?.result as T);
		tx.onabort = tx.onerror = () => reject(tx.error);
	});
}

export async function addBatch(tabId: number, entries: Entry[]): Promise<void> {
	const batch: Batch = { tabId, t: Date.now(), size: JSON.stringify(entries).length, entries };
	await run('batches', 'readwrite', s => s.add(batch));
}

export async function readBatches(tabId: number): Promise<Entry[]> {
	const batches: Batch[] = await run('batches', 'readonly', s => s.index('tab').getAll(tabId));
	return batches.flatMap(b => b.entries);
}

/** Drops what is older than `before`, and the oldest of a page that is very large */
export async function prune(before: number): Promise<void> {
	const sizes = new Map<number, number>();
	await run('batches', 'readwrite', s => {
		// Newest first
		const cursor = s.openCursor(null, 'prev');
		cursor.onsuccess = () => {
			const at = cursor.result;
			if (!at) return;
			const { tabId, t, size } = at.value as Batch;
			const total = (sizes.get(tabId) ?? 0) + size;
			sizes.set(tabId, total);
			if (t < before || (total > MAX_TAB_BYTES && total !== size)) at.delete();
			at.continue();
		};
	});
}

export async function forgetTab(tabId: number): Promise<void> {
	await run('batches', 'readwrite', s => {
		const cursor = s.index('tab').openCursor(tabId);
		cursor.onsuccess = () => {
			cursor.result?.delete();
			cursor.result?.continue();
		};
	});
}

export async function forgetAllTabs(): Promise<void> {
	await run('batches', 'readwrite', s => void s.clear());
}

export async function save(recording: Recording): Promise<string> {
	const id = crypto.randomUUID();
	const saved: Saved = { id, savedAt: recording.savedAt, title: recording.title, url: recording.url, recording };
	await run('saved', 'readwrite', s => s.add(saved));
	for (const old of (await listSaved()).slice(MAX_SAVED)) await removeSaved(old.id);
	return id;
}

export async function listSaved(): Promise<Saved[]> {
	const all: Saved[] = await run('saved', 'readonly', s => s.getAll());
	return all.sort((a, b) => b.savedAt - a.savedAt);
}

export const getSaved = (id: string): Promise<Saved | undefined> => run('saved', 'readonly', s => s.get(id));
export const removeSaved = (id: string): Promise<unknown> => run('saved', 'readwrite', s => s.delete(id));
