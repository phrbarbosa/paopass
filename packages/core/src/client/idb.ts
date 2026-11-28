import type { KV } from "./session.ts";

/** Minimal IndexedDB key-value store. CryptoKey objects are stored natively (non-extractable). */
export class IdbKV implements KV {
  private db: Promise<IDBDatabase>;
  constructor(name = "paopass") {
    this.db = new Promise((resolve, reject) => {
      const req = indexedDB.open(name, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
    });
  }
  private async tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const t = db.transaction("kv", mode);
      const r = fn(t.objectStore("kv"));
      t.oncomplete = () => resolve(r.result as T);
      t.onerror = () => reject(t.error ?? new Error("IndexedDB transaction failed"));
    });
  }
  get<T>(key: string) {
    return this.tx<T | undefined>("readonly", (s) => s.get(key));
  }
  async set(key: string, value: unknown) {
    // Deep-copy through structured clone so later in-memory mutation doesn't race the write.
    await this.tx("readwrite", (s) => s.put(value, key));
  }
  async del(key: string) {
    await this.tx("readwrite", (s) => s.delete(key));
  }
}
