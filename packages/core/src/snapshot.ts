// Immutable document snapshots (K07 stage 3).
//
// `DocumentStore.getSnapshot()` hands out the store's own current document instead of a deep
// copy, so a consumer sees the same object for every node an edit did not touch (history already
// keeps documents that share untouched nodes). The price is a contract: a snapshot is never
// written to. The type is deeply readonly, and `deepFreeze` makes the runtime enforce it.
import type { Document } from "./index";

/** `T` with every property, array element and map entry read-only, recursively. */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends ReadonlyArray<infer U>
    ? ReadonlyArray<DeepReadonly<U>>
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** The store's current document, shared and immutable. Use {@link cloneDocument} for a mutable copy. */
export type DocumentSnapshot = DeepReadonly<Document>;

/** A deep, mutable copy of a document (or of a snapshot of one). No object is shared with the source. */
export function cloneDocument(document: DocumentSnapshot | Document): Document {
  return cloneJsonTree(document) as Document;
}

function cloneJsonTree<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => cloneJsonTree(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = cloneJsonTree((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

/**
 * The same object, typed as a plain `Document`, for a boundary whose signature still says
 * `Document` although the callee only reads (a React prop, a renderer or exporter parameter).
 * It is not a copy: never write through the result. In tests and development the object is
 * frozen, so a write throws; that, not the type, is what catches it at such a boundary.
 */
export function snapshotView(snapshot: DocumentSnapshot): Document {
  return snapshot as Document;
}

/**
 * Freezes `value` and everything below it. A frozen object is taken to be frozen all the way down
 * and is not visited again, so freezing a document that shares most of its nodes with an already
 * frozen one costs only the objects that are new. Only ever freeze through this function, or that
 * assumption does not hold.
 */
export function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value as DeepReadonly<T>;
  }
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
  } else {
    for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value) as DeepReadonly<T>;
}

// Declared here because the browser build of the renderer type-checks this file without Node types.
// A bundler replaces `process.env.NODE_ENV` by its value in a production build.
declare const process: { env: { NODE_ENV?: string } };

/**
 * True unless `NODE_ENV` is `production`: tests, the dev server and hosts with no `process` at all
 * freeze snapshots; a production bundle does not.
 */
export function freezeSnapshotsByDefault(): boolean {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return true;
  }
}
