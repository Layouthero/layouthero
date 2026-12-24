// Minimal in-memory IndexedDB fake for tests (get/add/put/delete on one store).
// Values go through structuredClone like the real thing (CryptoKey survives it).
type Handler = (() => void) | null;

class FakeRequest<T> {
  result!: T;
  error: DOMException | null = null;
  onsuccess: Handler = null;
  onerror: Handler = null;
  onupgradeneeded: Handler = null;
  settle(run: () => T): void {
    queueMicrotask(() => {
      try {
        this.result = run();
        this.onsuccess?.();
      } catch (e) {
        this.error = e as DOMException;
        this.onerror?.();
      }
    });
  }
}

const databases = new Map<string, Map<string, Map<string, unknown>>>();

function makeDb(name: string) {
  const stores = databases.get(name)!;
  return {
    objectStoreNames: { contains: (n: string) => stores.has(n) },
    createObjectStore: (n: string) => {
      stores.set(n, new Map());
    },
    close: () => {},
    transaction: (storeName: string) => ({
      objectStore: () => {
        const data = stores.get(storeName)!;
        return {
          get: (k: string) => {
            const r = new FakeRequest<unknown>();
            r.settle(() => (data.has(k) ? structuredClone(data.get(k)) : undefined));
            return r;
          },
          add: (v: unknown, k: string) => {
            const r = new FakeRequest<string>();
            r.settle(() => {
              if (data.has(k)) throw new Error("ConstraintError");
              data.set(k, structuredClone(v));
              return k;
            });
            return r;
          },
          put: (v: unknown, k: string) => {
            const r = new FakeRequest<string>();
            r.settle(() => {
              data.set(k, structuredClone(v));
              return k;
            });
            return r;
          },
          delete: (k: string) => {
            const r = new FakeRequest<undefined>();
            r.settle(() => {
              data.delete(k);
              return undefined;
            });
            return r;
          },
        };
      },
    }),
  };
}

export const fakeIndexedDB = {
  open(name: string) {
    const r = new FakeRequest<ReturnType<typeof makeDb>>();
    queueMicrotask(() => {
      const fresh = !databases.has(name);
      if (fresh) databases.set(name, new Map());
      r.result = makeDb(name);
      if (fresh) r.onupgradeneeded?.();
      r.onsuccess?.();
    });
    return r;
  },
};

export function installFakeIndexedDb(): void {
  Object.defineProperty(globalThis, "indexedDB", { value: fakeIndexedDB, writable: true, configurable: true });
}

export function resetFakeIndexedDb(): void {
  databases.clear();
}

/** Read the persisted master key straight from the fake DB (test inspection). */
export function peekStoredKeys(): unknown[] {
  const out: unknown[] = [];
  for (const stores of databases.values()) for (const s of stores.values()) for (const v of s.values()) out.push(v);
  return out;
}
