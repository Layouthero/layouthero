// K07 stage 2: the incremental commit path of the command service.
//
// Two stores run in lockstep on the same random documents and the same random batches: the default
// (incremental validation, structural sharing, history without copies) and `validation: "full"`,
// which stages every batch the way the service did before K07 stage 2 (a deep copy of the whole
// document, then `validateStrict` over all of it). Every observable result must be identical:
// ok/error with the same code, message and details, the preview diff, the apply result, the
// document, and the exported undo history, byte for byte. The clock is faked so `updated_at`
// is deterministic.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  documentWireByteLength,
  parseId,
  toJson,
  validateStrict,
  type Batch,
  type Document,
  type Operation,
} from "./index";
import { int, pick, randomDocument, randomOperation, rng } from "./k07-fixtures";
import { baseDoc, buttonTemplate, makeNode } from "./ds-components.fixture";

interface Pair {
  inc: DocumentStore;
  full: DocumentStore;
}

function pair(doc: Document): Pair {
  return {
    inc: new DocumentStore({ document: doc }),
    full: new DocumentStore({ document: doc, validation: "full" }),
  };
}

function snapshot(store: DocumentStore): string {
  return canonicalJson({ doc: store.getDocument(), history: store.exportHistory(), revision: store.getRevision() });
}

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

describe("K07 stage 2 incremental commit path matches the full path", () => {
  it("random documents and random batches: results, documents, history and undo/redo are identical", () => {
    let applied = 0;
    let incremental = 0;
    let rejected = 0;
    for (let seed = 0; seed < seedCount(60); seed += 1) {
      const r = rng(seed * 7919 + 1);
      // Revisions around a digit rollover exercise the wire size bookkeeping.
      const { doc, ids } = randomDocument(seed, pick(r, [1, 8, 9, 98, 99, 999]));
      const { inc, full } = pair(doc);
      for (let step = 0; step < 14; step += 1) {
        tick();
        const roll = r();
        if (roll < 0.15 && inc.getRevision() > 0) {
          const a = inc.undo();
          const b = full.undo();
          expect(a).toEqual(b);
        } else if (roll < 0.25) {
          const a = inc.redo();
          const b = full.redo();
          expect(a).toEqual(b);
        } else {
          const operations: Operation[] = [];
          const n = int(r, 1, 3);
          for (let k = 0; k < n; k += 1) {
            // Often reuse the previous id so one batch edits a node twice.
            operations.push(randomOperation(r, ids, inc.getDocument()));
          }
          const batch: Batch = { expected_revision: inc.getRevision(), operations };
          const pa = inc.previewBatch(batch);
          const pb = full.previewBatch(batch);
          expect(pa).toEqual(pb);
          const a = inc.applyBatch(batch);
          const b = full.applyBatch(batch);
          expect(a).toEqual(b);
          if (a.ok) {
            applied += 1;
            if ((inc as unknown as { wireBytes: unknown }).wireBytes !== null) incremental += 1;
          } else {
            rejected += 1;
          }
        }
        expect(snapshot(inc)).toBe(snapshot(full));
        const current = inc.getDocument();
        expect(validateStrict(current).ok).toBe(true);
        const internals = inc as unknown as { currentDoc: Document; wireBytes: { doc: Document; bytes: number } | null };
        // A cache that belongs to the current document must equal a fresh measurement.
        if (internals.wireBytes?.doc === internals.currentDoc) {
          expect(internals.wireBytes.bytes).toBe(documentWireByteLength(internals.currentDoc));
        }
      }
      // Unwind and replay: every step lands on the same bytes in both stores.
      for (;;) {
        tick();
        const a = inc.undo();
        const b = full.undo();
        expect(a).toEqual(b);
        expect(snapshot(inc)).toBe(snapshot(full));
        if (!a.ok) break;
      }
      for (;;) {
        tick();
        const a = inc.redo();
        const b = full.redo();
        expect(a).toEqual(b);
        expect(snapshot(inc)).toBe(snapshot(full));
        if (!a.ok) break;
      }
    }
    if (process.env.K07_STATS) console.log(`K07 sweep: applied ${applied}, incremental ${incremental}, rejected ${rejected}`);
    // The sweep must actually exercise both the fast path and the rejections.
    expect(applied).toBeGreaterThan(100);
    expect(incremental).toBeGreaterThan(applied / 3);
    expect(rejected).toBeGreaterThan(20);
  }, 120_000);

  it("preview diff of a rect edit next to component instances is the full diff (K07 stage 4)", () => {
    const inst = makeNode("inst-btn-1", "instance", null, { component_ref: parseId("comp-btn") });
    const rect = makeNode("rect-a", "rect", null, { name: "A" });
    const rect2 = makeNode("rect-b", "rect", null, { name: "B" });
    const doc = baseDoc([buttonTemplate()], [inst, rect, rect2]);
    const { inc, full } = pair(doc);
    const geometry = (x: number) => ({ x, y: 1, width: 5, height: 5, rotation: 0 });
    const batches = (rev: number): Batch[] => [
      // one node, two nodes in reverse document order, a no-op value, an edit of the instance (full path)
      { expected_revision: rev, operations: [{ kind: "UpdateNode", id: parseId("rect-a"), patch: { geometry: geometry(7) } }] },
      {
        expected_revision: rev,
        operations: [
          { kind: "UpdateNode", id: parseId("rect-b"), patch: { name: "B2" } },
          { kind: "UpdateNode", id: parseId("rect-a"), patch: { name: "A2" } },
        ],
      },
      { expected_revision: rev, operations: [{ kind: "UpdateNode", id: parseId("rect-a"), patch: { name: "A" } }] },
      { expected_revision: rev, operations: [{ kind: "UpdateNode", id: parseId("inst-btn-1"), patch: { name: "I2" } }] },
    ];
    for (let round = 0; round < 3; round += 1) {
      for (const batch of batches(inc.getRevision())) {
        const a = inc.previewBatch(batch);
        const b = full.previewBatch(batch);
        expect(a).toEqual(b);
        if (round === 0 && a.ok && batch.operations.length === 2) expect(a.value.diff.modified_ids.map((id) => id.value)).toEqual(["rect-a", "rect-b"]);
      }
      tick();
      const edit = batches(inc.getRevision())[round % 2]!;
      expect(inc.applyBatch(edit)).toEqual(full.applyBatch(edit));
      expect(snapshot(inc)).toBe(snapshot(full));
    }
  });

  it("undo then redo of random edits is byte-identical to the documents before and after", () => {
    for (let seed = 1000; seed < 1000 + seedCount(80); seed += 1) {
      const r = rng(seed);
      const { doc, ids } = randomDocument(seed, 5);
      const store = new DocumentStore({ document: doc });
      const normalize = (d: Document): string => {
        const copy = JSON.parse(JSON.stringify(d)) as Document;
        copy.manifest.revision = 0;
        copy.manifest.updated_at = "";
        return canonicalJson(copy);
      };
      const states = [normalize(store.getDocument())];
      for (let step = 0; step < 10; step += 1) {
        tick();
        const result = store.applyBatch({
          expected_revision: store.getRevision(),
          operations: [randomOperation(r, ids, store.getDocument())],
        });
        if (result.ok) states.push(normalize(store.getDocument()));
      }
      for (let i = states.length - 2; i >= 0; i -= 1) {
        tick();
        expect(store.undo().ok).toBe(true);
        expect(normalize(store.getDocument())).toBe(states[i]);
      }
      expect(store.undo().ok).toBe(false);
      for (let i = 1; i < states.length; i += 1) {
        tick();
        expect(store.redo().ok).toBe(true);
        expect(normalize(store.getDocument())).toBe(states[i]);
      }
    }
  }, 120_000);

  it("a caller cannot change history or the document through what it was handed", () => {
    const { doc, ids } = randomDocument(4242, 3);
    const store = new DocumentStore({ document: doc });
    const before = toJson(store.getDocument());
    const edit = (x: number): Batch => ({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId(ids[0]!), patch: { geometry: { x, y: 1, width: 5, height: 5, rotation: 0 } } }],
    });
    tick();
    expect(store.applyBatch(edit(11)).ok).toBe(true);
    tick();
    expect(store.applyBatch(edit(12)).ok).toBe(true);
    const mid = toJson(store.getDocument());
    // Scribble over everything the store hands out.
    const handedDoc = store.getDocument();
    handedDoc.manifest.pages[0]!.nodes[0]!.name = "scribble";
    handedDoc.manifest.pages[0]!.nodes.length = 0;
    const handedHistory = store.exportHistory();
    handedHistory.past[0]!.document.manifest.pages.length = 0;
    handedHistory.past.length = 0;
    expect(toJson(store.getDocument())).toBe(mid);
    tick();
    expect(store.undo().ok).toBe(true);
    tick();
    expect(store.undo().ok).toBe(true);
    const normalize = (text: string) => text.replace(/"revision":\d+/, "").replace(/"updated_at":"[^"]*"/, "");
    expect(normalize(toJson(store.getDocument()))).toBe(normalize(before));
  });

  it("a document just under the size limit still gets the same verdict as the full path", () => {
    const { doc, ids } = randomDocument(77, 1);
    const { inc, full } = pair(doc);
    const huge = "x".repeat(60 * 1024 * 1024);
    tick();
    const batch: Batch = {
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId(ids[0]!), patch: { name: huge } }],
    };
    const a = inc.applyBatch(batch);
    const b = full.applyBatch(batch);
    expect(a.ok).toBe(false);
    expect(a).toEqual(b);
  });
});
