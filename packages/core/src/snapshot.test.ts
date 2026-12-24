// K07 stage 3: immutable snapshots. `getSnapshot()` hands out the store's own document, frozen,
// with the identity of every node an edit did not touch kept across edits, undo, redo and restore.
// A write through a snapshot throws (tests and development), and none of this changes a byte of
// what the store produces: documents, previews, results, history and saved text are the same as
// from a store that copies and does not freeze.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  cloneDocument,
  deepFreeze,
  parseId,
  toJson,
  validateStrict,
  type Batch,
  type Document,
  type DocumentSnapshot,
  type Operation,
} from "./index";
import { int, pick, randomDocument, randomOperation, rng } from "./k07-fixtures";

let clock = 0;
function tick(): void {
  clock += 1;
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 21, 12, 0, 0, 0) + clock * 1000));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock = 0;
  tick();
});
afterEach(() => {
  vi.useRealTimers();
});

function seedCount(fallback: number): number {
  const raw = process.env.K07_SEEDS;
  return raw ? Math.max(1, Number(raw)) : fallback;
}

function moveBatch(store: DocumentStore, id: string, x: number): Batch {
  return {
    expected_revision: store.getRevision(),
    operations: [
      { kind: "UpdateNode", id: parseId(id), patch: { geometry: { x, y: 1, width: 5, height: 5, rotation: 0 } } },
    ],
  };
}

describe("K07 stage 3 snapshots are immutable", () => {
  it("a write through a snapshot throws, at every depth, and changes nothing", () => {
    const { doc, ids } = randomDocument(11, 3);
    const store = new DocumentStore({ document: doc });
    const before = toJson(store.getSnapshot());
    const snap = store.getSnapshot() as unknown as Document;
    const node = snap.manifest.pages[0]!.nodes[0]!;
    expect(() => {
      node.name = "scribble";
    }).toThrow(TypeError);
    expect(() => {
      node.geometry.x = 99;
    }).toThrow(TypeError);
    expect(() => {
      node.children.push(parseId("x"));
    }).toThrow(TypeError);
    expect(() => {
      snap.manifest.pages[0]!.nodes.length = 0;
    }).toThrow(TypeError);
    expect(() => {
      snap.manifest.pages.push(snap.manifest.pages[0]!);
    }).toThrow(TypeError);
    expect(() => {
      snap.manifest.revision = 77;
    }).toThrow(TypeError);
    expect(() => {
      delete (snap.manifest as { title?: string }).title;
    }).toThrow(TypeError);
    expect(() => {
      snap.tokens.push({} as never);
    }).toThrow(TypeError);
    expect(toJson(store.getSnapshot())).toBe(before);

    // After an edit, undo and redo the snapshot is still frozen, including the nodes the edit copied.
    tick();
    expect(store.applyBatch(moveBatch(store, ids[0]!, 41)).ok).toBe(true);
    for (const take of [() => store.getSnapshot(), () => (store.undo(), store.getSnapshot()), () => (store.redo(), store.getSnapshot())]) {
      tick();
      const current = take() as unknown as Document;
      expect(Object.isFrozen(current)).toBe(true);
      expect(Object.isFrozen(current.manifest)).toBe(true);
      expect(Object.isFrozen(current.manifest.pages[0]!.nodes)).toBe(true);
      expect(() => {
        current.manifest.pages[0]!.nodes[0]!.geometry.y = 5;
      }).toThrow(TypeError);
    }
  });

  it("a store can opt out of freezing, and a copy is always writable", () => {
    const { doc } = randomDocument(12, 1);
    const loose = new DocumentStore({ document: doc, freezeSnapshots: false });
    expect(Object.isFrozen(loose.getSnapshot())).toBe(false);
    const store = new DocumentStore({ document: doc });
    for (const copy of [store.getDocument(), store.cloneDocument(), cloneDocument(store.getSnapshot())]) {
      expect(Object.isFrozen(copy)).toBe(false);
      copy.manifest.pages[0]!.nodes[0]!.name = "mine";
      expect(copy).not.toBe(store.getSnapshot());
    }
    expect(store.getSnapshot().manifest.pages[0]!.nodes[0]!.name).not.toBe("mine");
  });

  it("deepFreeze skips what is already frozen and does not follow into it", () => {
    const inner = Object.freeze({ a: { b: 1 } });
    const outer = { inner, list: [{ c: 2 }] };
    deepFreeze(outer);
    expect(Object.isFrozen(outer)).toBe(true);
    expect(Object.isFrozen(outer.list[0])).toBe(true);
    // Frozen shallowly, so the contract "frozen means frozen all the way down" is the caller's.
    expect(Object.isFrozen(inner.a)).toBe(false);
  });
});

describe("K07 stage 3 snapshots keep the identity of what an edit did not touch", () => {
  it("a property edit shares every other node, page, token and component", () => {
    const { doc, ids } = randomDocument(21, 1);
    const store = new DocumentStore({ document: doc });
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);
    const target = ids[2]!;
    tick();
    expect(store.applyBatch(moveBatch(store, target, 17)).ok).toBe(true);
    const second = store.getSnapshot();
    expect(second).not.toBe(first);
    let shared = 0;
    for (const [pi, page] of second.manifest.pages.entries()) {
      for (const [ni, node] of page.nodes.entries()) {
        const old = first.manifest.pages[pi]!.nodes[ni]!;
        if (node.id.value === target) {
          expect(node).not.toBe(old);
          expect(node.geometry.x).toBe(17);
        } else {
          expect(node).toBe(old);
          shared += 1;
        }
      }
    }
    expect(shared).toBe(first.manifest.pages.reduce((n, p) => n + p.nodes.length, 0) - 1);
    expect(second.tokens).toBe(first.tokens);
    expect(second.components).toBe(first.components);
    expect(validateStrict(second as Document).ok).toBe(true);
  });

  it("undo, redo and restore keep the nodes the history entries hold", () => {
    const { doc, ids } = randomDocument(22, 1);
    const store = new DocumentStore({ document: doc });
    const r1 = store.getSnapshot();
    tick();
    expect(store.applyBatch(moveBatch(store, ids[0]!, 31)).ok).toBe(true);
    const r2 = store.getSnapshot();
    tick();
    expect(store.undo().ok).toBe(true);
    const r3 = store.getSnapshot();
    expect(r3.manifest.revision).toBe(3);
    expect(r3).not.toBe(r1);
    // Same content as revision 1, and the very same node objects.
    expect(r3.manifest.pages.map((p) => p.nodes)).toEqual(r1.manifest.pages.map((p) => p.nodes));
    r3.manifest.pages.forEach((page, pi) =>
      page.nodes.forEach((node, ni) => expect(node).toBe(r1.manifest.pages[pi]!.nodes[ni])),
    );
    tick();
    expect(store.redo().ok).toBe(true);
    const r4 = store.getSnapshot();
    r4.manifest.pages.forEach((page, pi) =>
      page.nodes.forEach((node, ni) => expect(node).toBe(r2.manifest.pages[pi]!.nodes[ni])),
    );
    tick();
    expect(store.restore({ expected_revision: store.getRevision(), target_revision: 3 }).ok).toBe(true);
    store.getSnapshot().manifest.pages.forEach((page, pi) =>
      page.nodes.forEach((node, ni) => expect(node).toBe(r1.manifest.pages[pi]!.nodes[ni])),
    );
  });

  it("an edit that takes the full path (delete, move) still yields a frozen, valid snapshot", () => {
    const { doc, ids } = randomDocument(23, 1);
    const store = new DocumentStore({ document: doc });
    tick();
    const result = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "DeleteNode", id: parseId(ids.at(-1)!) }],
    });
    expect(result.ok).toBe(true);
    expect(Object.isFrozen(store.getSnapshot().manifest.pages[0]!.nodes)).toBe(true);
    expect(validateStrict(store.getSnapshot() as Document).ok).toBe(true);
  });
});

describe("K07 stage 3 snapshots change nothing the store produces", () => {
  it("random edits, undo, redo and restore: a freezing store matches a copying, non-freezing one byte for byte", () => {
    let applied = 0;
    for (let seed = 0; seed < seedCount(60); seed += 1) {
      const r = rng(seed * 104729 + 3);
      const { doc, ids } = randomDocument(seed, pick(r, [1, 9, 99]));
      const snap = new DocumentStore({ document: doc });
      const ref = new DocumentStore({ document: doc, validation: "full", freezeSnapshots: false });
      const same = (): void => {
        expect(canonicalJson(snap.getSnapshot())).toBe(canonicalJson(ref.getDocument()));
        expect(toJson(snap.getSnapshot())).toBe(toJson(ref.getDocument()));
        expect(canonicalJson(snap.exportHistory())).toBe(canonicalJson(ref.exportHistory()));
        expect(snap.getRevision()).toBe(ref.getRevision());
      };
      for (let step = 0; step < 16; step += 1) {
        tick();
        const roll = r();
        if (roll < 0.15) {
          expect(snap.undo()).toEqual(ref.undo());
        } else if (roll < 0.28) {
          expect(snap.redo()).toEqual(ref.redo());
        } else if (roll < 0.34) {
          const target = int(r, 1, snap.getRevision());
          const opts = { expected_revision: snap.getRevision(), target_revision: target };
          expect(snap.restore(opts)).toEqual(ref.restore(opts));
        } else {
          const operations: Operation[] = [];
          for (let k = int(r, 1, 3); k > 0; k -= 1) operations.push(randomOperation(r, ids, snap.getDocument()));
          const batch: Batch = { expected_revision: snap.getRevision(), operations };
          expect(snap.previewBatch(batch)).toEqual(ref.previewBatch(batch));
          const a = snap.applyBatch(batch);
          expect(a).toEqual(ref.applyBatch(batch));
          if (a.ok) applied += 1;
        }
        same();
      }
      // A copy taken now must not move when the store keeps going.
      const frozenCopy = cloneDocument(snap.getSnapshot());
      const copyText = toJson(frozenCopy);
      tick();
      snap.applyBatch({ expected_revision: snap.getRevision(), operations: [randomOperation(r, ids, frozenCopy)] });
      expect(toJson(frozenCopy)).toBe(copyText);
    }
    expect(applied).toBeGreaterThan(100);
  }, 120_000);

  it("a snapshot taken earlier never changes while the store keeps editing", () => {
    for (let seed = 500; seed < 500 + seedCount(40); seed += 1) {
      const r = rng(seed);
      const { doc, ids } = randomDocument(seed, 1);
      const store = new DocumentStore({ document: doc });
      const taken: Array<{ snap: DocumentSnapshot; text: string }> = [];
      for (let step = 0; step < 12; step += 1) {
        tick();
        const roll = r();
        if (roll < 0.2) store.undo();
        else if (roll < 0.3) store.redo();
        else store.applyBatch({ expected_revision: store.getRevision(), operations: [randomOperation(r, ids, store.getDocument())] });
        const snap = store.getSnapshot();
        taken.push({ snap, text: toJson(snap) });
        for (const old of taken) expect(toJson(old.snap)).toBe(old.text);
      }
    }
  }, 120_000);
});
