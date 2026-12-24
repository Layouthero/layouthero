const indexes = new WeakMap<readonly object[], ReadonlyMap<string, unknown>>();

/** The items by id. Made once for a list and kept as long as the list; only for lists that are not changed in place. */
export function byId<T extends { id: string | { value: string } }>(items: readonly T[]): ReadonlyMap<string, T> {
  let index = indexes.get(items) as Map<string, T> | undefined;
  if (!index) {
    index = new Map();
    for (const item of items) {
      const id = typeof item.id === "string" ? item.id : item.id.value;
      // As `find` does: the first one counts.
      if (!index.has(id)) index.set(id, item);
    }
    indexes.set(items, index);
  }
  return index;
}
