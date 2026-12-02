import type { CachedBoard } from "./sync";

/**
 * Each board as this browser last saw it, in IndexedDB: opened again, it's
 * there at once, and the board's own copy replaces it a moment later when it
 * arrives (what changed meanwhile moves into place; nothing waits for it).
 */
const DB = "tinyfloor-boards";
const STORE = "boards";

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      // Private browsing in some browsers: no cache, the board just waits for its copy.
      resolve(null);
    }
  });
  return opening;
}

export async function readBoard(key: string): Promise<CachedBoard | null> {
  const store = await db();
  if (!store) return null;
  return new Promise((resolve) => {
    const request = store.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve((request.result as CachedBoard | undefined) ?? null);
    request.onerror = () => resolve(null);
  });
}

export async function writeBoard(key: string, board: CachedBoard): Promise<void> {
  const store = await db();
  if (!store) return;
  const transaction = store.transaction(STORE, "readwrite");
  transaction.objectStore(STORE).put(board, key);
}
