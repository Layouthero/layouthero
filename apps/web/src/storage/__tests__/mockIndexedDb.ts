import type { BroadcastChannelFactory, BroadcastChannelLike } from "../types.ts";

interface StoreDefinition {
  name: string;
  keyPath: string;
  indexes: Map<string, { keyPath: string; unique: boolean }>;
}

interface BackingDatabase {
  name: string;
  version: number;
  stores: Map<string, StoreDefinition>;
  data: Map<string, Map<string, unknown>>;
  openConnections: Set<MockIDBDatabase>;
}

function makeDomError(name: string, message: string): DOMException {
  return new DOMException(message, name);
}

export interface MockFaultContext {
  dbName: string;
  storeName: string;
  operation: "put" | "delete";
  key: string;
}

export type MockFaultInjector = (context: MockFaultContext) => DOMException | Error | null;

/**
 * Marks a stand-in for an object the real database can keep with its methods (a `FileSystemFileHandle`).
 * `structuredClone` would strip a stand-in's methods, so a record that holds one keeps the same object.
 */
export const HOST_OBJECT = Symbol.for("layouthero.mock.hostObject");

const isHostObject = (value: unknown): boolean => typeof value === "object" && value !== null && HOST_OBJECT in value;

function cloneValue<T>(value: T): T {
  if (typeof value !== "object" || value === null || !Object.values(value).some(isHostObject)) return structuredClone(value);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, isHostObject(item) ? item : structuredClone(item)])) as T;
}

function byteSizeOfRecord(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

class MockIDBRequest<T = unknown> {
  result!: T;
  error: DOMException | null = null;
  onsuccess: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null = null;
  onblocked: ((ev: Event) => void) | null = null;
  readyState: IDBRequestReadyState = "pending";
  source: unknown = null;
  transaction: IDBTransaction | null = null;
}

class MockIDBIndex {
  private readonly store: MockIDBObjectStore;
  private readonly indexName: string;

  constructor(store: MockIDBObjectStore, indexName: string) {
    this.store = store;
    this.indexName = indexName;
  }

  getAll(query?: unknown): IDBRequest<unknown[]> {
    return this.store.getAllFromIndex(this.indexName, query);
  }

  /** Primary keys of the records the index query matches (what a real `IDBIndex.getAllKeys` returns). */
  getAllKeys(query?: unknown): IDBRequest<IDBValidKey[]> {
    return this.store.getAllKeysFromIndex(this.indexName, query);
  }
}

class MockIDBObjectStore {
  private readonly tx: MockIDBTransaction;
  private readonly storeName: string;

  constructor(tx: MockIDBTransaction, storeName: string) {
    this.tx = tx;
    this.storeName = storeName;
  }

  get name(): string {
    return this.storeName;
  }

  createIndex(name: string, keyPath: string, options?: IDBIndexParameters): IDBIndex {
    const def = this.tx.getStoreDef(this.storeName);
    def.indexes.set(name, { keyPath, unique: Boolean(options?.unique) });
    return new MockIDBIndex(this, name) as unknown as IDBIndex;
  }

  index(name: string): IDBIndex {
    const def = this.tx.getStoreDef(this.storeName);
    if (!def.indexes.has(name)) {
      throw makeDomError("NotFoundError", `Index "${name}" not found`);
    }
    return new MockIDBIndex(this, name) as unknown as IDBIndex;
  }

  get(key: IDBValidKey): IDBRequest<unknown> {
    return this.tx.enqueueRequest(() => {
      const map = this.tx.getWorkingMap(this.storeName);
      const val = map.get(String(key));
      return val === undefined ? undefined : cloneValue(val);
    });
  }

  getAll(): IDBRequest<unknown[]> {
    return this.tx.enqueueRequest(() => {
      const map = this.tx.getWorkingMap(this.storeName);
      return Array.from(map.values(), (v) => cloneValue(v));
    });
  }

  getAllKeysFromIndex(indexName: string, query?: unknown): IDBRequest<IDBValidKey[]> {
    return this.tx.enqueueRequest<IDBValidKey[]>(() => {
      const idx = this.tx.getStoreDef(this.storeName).indexes.get(indexName);
      if (!idx) {
        throw makeDomError("NotFoundError", `Index "${indexName}" not found`);
      }
      const keyFilter =
        typeof query === "object" && query !== null && "lower" in query
          ? (query as { lower: unknown }).lower
          : query;
      const keys: IDBValidKey[] = [];
      for (const [key, item] of this.tx.getWorkingMap(this.storeName).entries()) {
        if (query === undefined || query === null) {
          keys.push(key);
        } else if (item && typeof item === "object" && (item as Record<string, unknown>)[idx.keyPath] === keyFilter) {
          keys.push(key);
        }
      }
      return keys;
    });
  }

  getAllFromIndex(indexName: string, query?: unknown): IDBRequest<unknown[]> {
    return this.tx.enqueueRequest(() => {
      const def = this.tx.getStoreDef(this.storeName);
      const idx = def.indexes.get(indexName);
      if (!idx) {
        throw makeDomError("NotFoundError", `Index "${indexName}" not found`);
      }
      const map = this.tx.getWorkingMap(this.storeName);
      const all = Array.from(map.values(), (v) => cloneValue(v));
      if (query === undefined || query === null) {
        return all;
      }
      const keyFilter =
        typeof query === "object" && query !== null && "lower" in query
          ? (query as { lower: unknown }).lower
          : query;
      return all.filter((item) => {
        if (!item || typeof item !== "object") return false;
        return (item as Record<string, unknown>)[idx.keyPath] === keyFilter;
      });
    });
  }

  put(value: unknown): IDBRequest<IDBValidKey> {
    this.tx.assertWritable();
    return this.tx.enqueueRequest<IDBValidKey>(() => {
      const def = this.tx.getStoreDef(this.storeName);
      const cloned = cloneValue(value);
      const key = String((cloned as Record<string, unknown>)[def.keyPath]);
      this.tx.injectFault("put", this.storeName, key);
      this.tx.checkQuota(this.storeName, key, cloned);
      const map = this.tx.getWorkingMap(this.storeName);
      map.set(key, cloned);
      return key;
    });
  }

  delete(key: IDBValidKey): IDBRequest<undefined> {
    this.tx.assertWritable();
    return this.tx.enqueueRequest(() => {
      this.tx.injectFault("delete", this.storeName, String(key));
      const map = this.tx.getWorkingMap(this.storeName);
      map.delete(String(key));
      return undefined;
    });
  }
}

class MockIDBTransaction {
  readonly mode: IDBTransactionMode;
  readonly db: MockIDBDatabase;
  error: DOMException | null = null;
  oncomplete: ((ev: Event) => void) | null = null;
  onabort: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  private readonly factory: MockIndexedDbEnvironment;
  private readonly backing: BackingDatabase;
  private readonly storeNamesList: string[];
  private readonly workingData = new Map<string, Map<string, unknown>>();
  private state: "active" | "committing" | "aborted" | "completed" = "active";
  private pendingOps = 0;
  private commitToken = 0;

  constructor(
    factory: MockIndexedDbEnvironment,
    backing: BackingDatabase,
    db: MockIDBDatabase,
    storeNames: string[],
    mode: IDBTransactionMode
  ) {
    this.factory = factory;
    this.backing = backing;
    this.db = db;
    this.storeNamesList = storeNames;
    this.mode = mode;

    for (const name of storeNames) {
      const liveMap = backing.data.get(name) ?? new Map<string, unknown>();
      const copy = new Map<string, unknown>();
      for (const [k, v] of liveMap.entries()) {
        copy.set(k, cloneValue(v));
      }
      this.workingData.set(name, copy);
    }
  }

  getStoreDef(name: string): StoreDefinition {
    const def = this.backing.stores.get(name);
    if (!def) {
      throw makeDomError("NotFoundError", `Object store "${name}" not found`);
    }
    return def;
  }

  getWorkingMap(name: string): Map<string, unknown> {
    const map = this.workingData.get(name);
    if (!map) {
      throw makeDomError("NotFoundError", `Store "${name}" not in transaction scope`);
    }
    return map;
  }

  assertWritable(): void {
    if (this.mode === "readonly") {
      throw makeDomError("ReadOnlyError", "Transaction is readonly");
    }
    if (this.state !== "active") {
      throw makeDomError("TransactionInactiveError", "Transaction is no longer active");
    }
  }

  injectFault(operation: "put" | "delete", storeName: string, key: string): void {
    const fault = this.factory.faultInjector?.({
      dbName: this.backing.name,
      storeName,
      operation,
      key,
    });
    if (fault) {
      throw fault instanceof DOMException
        ? fault
        : makeDomError("UnknownError", fault.message);
    }
  }

  checkQuota(storeName: string, key: string, nextValue: unknown): void {
    if (this.factory.failNextPutWithQuota) {
      this.factory.failNextPutWithQuota = false;
      throw makeDomError("QuotaExceededError", "Simulated storage quota exceeded");
    }
    if (this.factory.maxBytes === null) {
      return;
    }
    let total = 0;
    for (const [sName, map] of this.workingData.entries()) {
      for (const [k, v] of map.entries()) {
        if (sName === storeName && k === key) continue;
        total += byteSizeOfRecord(v);
      }
    }
    total += byteSizeOfRecord(nextValue);
    if (total > this.factory.maxBytes) {
      throw makeDomError(
        "QuotaExceededError",
        `Simulated quota exceeded (${total} > ${this.factory.maxBytes})`
      );
    }
  }

  objectStore(name: string): IDBObjectStore {
    if (!this.storeNamesList.includes(name)) {
      throw makeDomError("NotFoundError", `Store "${name}" is not in transaction scope`);
    }
    return new MockIDBObjectStore(this, name) as unknown as IDBObjectStore;
  }

  enqueueRequest<T>(op: () => T): IDBRequest<T> {
    if (this.state !== "active") {
      throw makeDomError("TransactionInactiveError", "Transaction is not active");
    }
    const req = new MockIDBRequest<T>();
    req.transaction = this as unknown as IDBTransaction;
    this.pendingOps += 1;
    const token = ++this.commitToken;

    queueMicrotask(() => {
      if (this.state === "aborted") {
        this.pendingOps -= 1;
        return;
      }
      try {
        const result = op();
        req.result = result;
        req.readyState = "done";
        req.onsuccess?.(new Event("success"));
      } catch (err) {
        const domErr =
          err instanceof DOMException
            ? err
            : makeDomError("UnknownError", err instanceof Error ? err.message : String(err));
        req.error = domErr;
        req.readyState = "done";
        this.error = domErr;
        req.onerror?.(new Event("error"));
        this.onerror?.(new Event("error"));
        this.abortInternal(domErr);
      } finally {
        this.pendingOps -= 1;
        queueMicrotask(() => {
          queueMicrotask(() => {
            queueMicrotask(() => {
              queueMicrotask(() => {
                this.maybeCommit(token);
              });
            });
          });
        });
      }
    });

    return req as unknown as IDBRequest<T>;
  }

  private maybeCommit(token: number): void {
    if (this.state !== "active") return;
    if (token !== this.commitToken || this.pendingOps > 0) return;

    if (this.mode === "readwrite" && this.factory.failNextCommitWith) {
      const failure = this.factory.failNextCommitWith;
      this.factory.failNextCommitWith = null;
      const err =
        failure === "QuotaExceededError"
          ? makeDomError("QuotaExceededError", "Simulated QuotaExceededError on commit")
          : makeDomError("AbortError", "Simulated AbortError on commit");
      this.error = err;
      this.onerror?.(new Event("error"));
      this.abortInternal(err);
      return;
    }

    this.state = "completed";
    if (this.mode === "readwrite") {
      for (const [storeName, map] of this.workingData.entries()) {
        this.backing.data.set(storeName, map);
      }
    }
    this.oncomplete?.(new Event("complete"));
    this.factory.releaseTxLock(this.backing.name, this.mode);
  }

  abort(): void {
    if (this.state === "completed" || this.state === "aborted") {
      return;
    }
    this.abortInternal(makeDomError("AbortError", "Transaction aborted"));
  }

  private abortInternal(err: DOMException): void {
    if (this.state === "aborted" || this.state === "completed") return;
    this.state = "aborted";
    if (!this.error) {
      this.error = err;
    }
    queueMicrotask(() => {
      this.onabort?.(new Event("abort"));
      this.factory.releaseTxLock(this.backing.name, this.mode);
    });
  }
}

class MockIDBDatabase {
  readonly name: string;
  readonly version: number;
  onversionchange: ((ev: IDBVersionChangeEvent) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;

  private readonly factory: MockIndexedDbEnvironment;
  private readonly backing: BackingDatabase;
  private isClosed = false;

  constructor(factory: MockIndexedDbEnvironment, backing: BackingDatabase) {
    this.factory = factory;
    this.backing = backing;
    this.name = backing.name;
    this.version = backing.version;
  }

  get objectStoreNames(): DOMStringList {
    const names = Array.from(this.backing.stores.keys());
    return {
      length: names.length,
      contains: (name: string) => names.includes(name),
      item: (index: number) => names[index] ?? null,
      [Symbol.iterator]: () => names[Symbol.iterator](),
    } as unknown as DOMStringList;
  }

  createObjectStore(name: string, options?: IDBObjectStoreParameters): IDBObjectStore {
    const keyPath = typeof options?.keyPath === "string" ? options.keyPath : "id";
    if (!this.backing.stores.has(name)) {
      this.backing.stores.set(name, {
        name,
        keyPath,
        indexes: new Map(),
      });
      this.backing.data.set(name, new Map());
    }
    const tx = new MockIDBTransaction(
      this.factory,
      this.backing,
      this,
      [name],
      "versionchange"
    );
    return new MockIDBObjectStore(tx, name) as unknown as IDBObjectStore;
  }

  transaction(
    storeNames: string | string[],
    mode: IDBTransactionMode = "readonly"
  ): IDBTransaction {
    if (this.isClosed) {
      throw makeDomError("InvalidStateError", "Database connection is closing");
    }
    const list = Array.isArray(storeNames) ? storeNames : [storeNames];
    for (const s of list) {
      if (!this.backing.stores.has(s)) {
        throw makeDomError("NotFoundError", `Object store "${s}" not found`);
      }
    }
    return this.factory.createSerializedTransaction(
      this.backing,
      this,
      list,
      mode
    ) as unknown as IDBTransaction;
  }

  close(): void {
    this.isClosed = true;
    this.backing.openConnections.delete(this);
  }
}

export class MockIndexedDbEnvironment {
  private readonly databases = new Map<string, BackingDatabase>();
  private readonly writeLocks = new Map<string, boolean>();
  private readonly waitingQueue = new Map<string, Array<() => void>>();

  maxBytes: number | null = null;
  failNextPutWithQuota = false;
  failNextCommitWith: "QuotaExceededError" | "AbortError" | null = null;
  faultInjector: MockFaultInjector | null = null;

  readonly factory: IDBFactory;

  constructor() {
    this.factory = {
      open: (name: string, version?: number) => this.open(name, version ?? (this.databases.get(name)?.version || 1)),
      deleteDatabase: (name: string) => this.deleteDatabase(name),
    } as unknown as IDBFactory;
  }

  private open(name: string, version: number): IDBOpenDBRequest {
    const req = new MockIDBRequest<IDBDatabase>();

    queueMicrotask(() => {
      let backing = this.databases.get(name);
      const isNew = !backing;
      if (!backing) {
        backing = {
          name,
          version: 0,
          stores: new Map(),
          data: new Map(),
          openConnections: new Set(),
        };
        this.databases.set(name, backing);
      }

      if (version < backing.version) {
        req.error = new DOMException(`The requested version (${version}) is less than the existing version (${backing.version}).`, "VersionError");
        req.readyState = "done";
        req.onerror?.(new Event("error"));
        return;
      }
      const needsUpgrade = isNew || version > backing.version;
      if (needsUpgrade && backing.openConnections.size > 0) {
        for (const conn of Array.from(backing.openConnections)) {
          conn.onversionchange?.(new Event("versionchange") as IDBVersionChangeEvent);
        }
      }

      const db = new MockIDBDatabase(this, backing);
      backing.openConnections.add(db);
      req.result = db as unknown as IDBDatabase;

      if (needsUpgrade) {
        backing.version = version;
        req.onupgradeneeded?.(new Event("upgradeneeded") as IDBVersionChangeEvent);
      }

      req.readyState = "done";
      req.onsuccess?.(new Event("success"));
    });

    return req as unknown as IDBOpenDBRequest;
  }

  private deleteDatabase(name: string): IDBOpenDBRequest {
    const req = new MockIDBRequest<undefined>();
    queueMicrotask(() => {
      this.databases.delete(name);
      req.result = undefined;
      req.readyState = "done";
      req.onsuccess?.(new Event("success"));
    });
    return req as unknown as IDBOpenDBRequest;
  }

  createSerializedTransaction(
    backing: BackingDatabase,
    db: MockIDBDatabase,
    storeNames: string[],
    mode: IDBTransactionMode
  ): MockIDBTransaction {
    // For readwrite transactions, acquire exclusive lock per database so concurrent tabs serialize properly.
    if (mode === "readwrite") {
      if (this.writeLocks.get(backing.name)) {
        const tx = new MockIDBTransaction(this, backing, db, storeNames, mode);
        // Delay first op execution by queuing behind active writer.
        const origEnqueue = tx.enqueueRequest.bind(tx);
        let acquired = false;
        const gatePromise = new Promise<void>((resolve) => {
          const queue = this.waitingQueue.get(backing.name) ?? [];
          queue.push(() => {
            this.writeLocks.set(backing.name, true);
            acquired = true;
            resolve();
          });
          this.waitingQueue.set(backing.name, queue);
        });
        // Refresh working snapshot once lock is acquired before first op!
        let refreshed = false;
        tx.enqueueRequest = <T>(op: () => T): IDBRequest<T> => {
          const req = new MockIDBRequest<T>();
          req.transaction = tx as unknown as IDBTransaction;
          void gatePromise.then(() => {
            if (!acquired) return;
            if (!refreshed) {
              refreshed = true;
              for (const sName of storeNames) {
                const live = backing.data.get(sName) ?? new Map<string, unknown>();
                const target = tx.getWorkingMap(sName);
                target.clear();
                for (const [k, v] of live.entries()) {
                  target.set(k, cloneValue(v));
                }
              }
            }
            const inner = origEnqueue(op);
            inner.onsuccess = (ev) => {
              req.result = inner.result;
              req.readyState = "done";
              req.onsuccess?.(ev);
            };
            inner.onerror = (ev) => {
              req.error = inner.error;
              req.readyState = "done";
              req.onerror?.(ev);
            };
          });
          return req as unknown as IDBRequest<T>;
        };
        return tx;
      }
      this.writeLocks.set(backing.name, true);
    }

    return new MockIDBTransaction(this, backing, db, storeNames, mode);
  }

  releaseTxLock(dbName: string, mode: IDBTransactionMode): void {
    if (mode !== "readwrite") return;
    this.writeLocks.set(dbName, false);
    const queue = this.waitingQueue.get(dbName);
    const next = queue?.shift();
    if (next) {
      next();
    }
  }

  corruptRawRecord(dbName: string, storeName: string, key: string, value: unknown): void {
    const db = this.databases.get(dbName);
    const map = db?.data.get(storeName);
    if (map) {
      map.set(key, cloneValue(value));
    }
  }

  readRawRecord(dbName: string, storeName: string, key: string): unknown {
    const db = this.databases.get(dbName);
    const map = db?.data.get(storeName);
    return map && map.has(key) ? cloneValue(map.get(key)) : undefined;
  }

  deleteRawStoreRecord(dbName: string, storeName: string, key: string): void {
    const db = this.databases.get(dbName);
    db?.data.get(storeName)?.delete(key);
  }

  readRawStoreKeys(dbName: string, storeName: string): string[] {
    const db = this.databases.get(dbName);
    const map = db?.data.get(storeName);
    return map ? Array.from(map.keys()) : [];
  }
}

export function createMockBroadcastChannelBus(): BroadcastChannelFactory {
  const channels = new Map<string, Set<BroadcastChannelLike>>();

  return (name: string): BroadcastChannelLike => {
    let set = channels.get(name);
    if (!set) {
      set = new Set();
      channels.set(name, set);
    }
    const self: BroadcastChannelLike = {
      onmessage: null,
      postMessage(message: unknown) {
        const cloned = cloneValue(message);
        queueMicrotask(() => {
          for (const peer of set!) {
            if (peer !== self) {
              peer.onmessage?.({ data: cloned });
            }
          }
        });
      },
      close() {
        set!.delete(self);
      },
    };
    set.add(self);
    return self;
  };
}
