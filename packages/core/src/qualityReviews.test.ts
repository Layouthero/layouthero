// document.quality_reviews[]: persisted manual-review marks (owner-approved format change 2026-12-21).
// Optional, gated by the required feature "document.quality-reviews", written only through commands.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  computeRequiredFeatures,
  createOwnerActor,
  createViewerActor,
  decodeArchiveBytes,
  fromJson,
  listUnsupportedFeatures,
  packArchive,
  parseDocumentJson,
  parseId,
  toJson,
  unpackArchiveBytes,
  type Document,
  type Node,
} from "./index";

function node(id: string): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(): Document {
  const nodes = [node("a"), node("b")];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-qr"),
      project_id: parseId("proj-qr"),
      title: "QR",
      created_at: "2026-12-21T00:00:00.000Z",
      updated_at: "2026-12-21T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const actor = createOwnerActor("local-owner");
const mark = (store: DocumentStore, node_id: string, fingerprint = "fp-1", rule = "CONTRAST_MANUAL_REVIEW") =>
  store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [{ kind: "SetQualityReview", rule, node_id: parseId(node_id), fingerprint, actor: "local-owner", at: "2026-12-21T10:00:00.000Z" }],
    actor,
  });

describe("quality_reviews commands", () => {
  it("SetQualityReview stores the mark, bumps the revision once, undoes and redoes", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const content = (doc: Document) => {
      const wire = JSON.parse(toJson(doc));
      delete wire.manifest.revision; // every command, undo included, advances these two
      delete wire.manifest.updated_at;
      return wire;
    };
    const before = content(store.getDocument());
    expect(mark(store, "a").ok).toBe(true);
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().quality_reviews).toEqual([
      { rule: "CONTRAST_MANUAL_REVIEW", node_id: parseId("a"), fingerprint: "fp-1", actor: "local-owner", at: "2026-12-21T10:00:00.000Z" },
    ]);
    expect(store.undo().ok).toBe(true);
    expect("quality_reviews" in store.getDocument()).toBe(false);
    expect(content(store.getDocument())).toEqual(before);
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().quality_reviews).toHaveLength(1);
  });

  it("re-marking the same rule and node replaces the entry (new fingerprint), others stay", () => {
    const store = new DocumentStore({ document: makeDoc() });
    mark(store, "a", "fp-1");
    mark(store, "b", "fp-b");
    mark(store, "a", "fp-2");
    const reviews = store.getDocument().quality_reviews!;
    expect(reviews.map((r) => `${r.node_id.value}:${r.fingerprint}`)).toEqual(["b:fp-b", "a:fp-2"]);
  });

  it("ClearQualityReview removes the mark and drops the field when empty; unknown mark is an error", () => {
    const store = new DocumentStore({ document: makeDoc() });
    mark(store, "a");
    const cleared = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "ClearQualityReview", rule: "CONTRAST_MANUAL_REVIEW", node_id: parseId("a") }],
      actor,
    });
    expect(cleared.ok).toBe(true);
    expect("quality_reviews" in store.getDocument()).toBe(false);
    const again = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "ClearQualityReview", rule: "CONTRAST_MANUAL_REVIEW", node_id: parseId("a") }],
      actor,
    });
    expect(again.ok).toBe(false);
  });

  it("rejects a missing node, empty fields, and a viewer actor", () => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(mark(store, "ghost").ok).toBe(false);
    expect(mark(store, "a", "").ok).toBe(false);
    const viewer = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "SetQualityReview", rule: "R", node_id: parseId("a"), fingerprint: "f", actor: "v", at: "2026-12-21T10:00:00.000Z" }],
      actor: createViewerActor("viewer"),
    });
    expect(viewer.ok).toBe(false);
    expect("quality_reviews" in store.getDocument()).toBe(false);
  });

  it("marks of deleted layers are dropped when the next mark is written", () => {
    const store = new DocumentStore({ document: makeDoc() });
    mark(store, "a");
    expect(
      store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteNode", id: parseId("a") }], actor }).ok,
    ).toBe(true);
    mark(store, "b");
    expect(store.getDocument().quality_reviews!.map((r) => r.node_id.value)).toEqual(["b"]);
  });
});

describe("quality_reviews format", () => {
  it("round-trips through toJson/fromJson and declares document.quality-reviews", () => {
    const store = new DocumentStore({ document: makeDoc() });
    mark(store, "a");
    const doc = store.getDocument();
    const text = toJson(doc);
    expect(text).toContain("quality_reviews");
    expect(fromJson(text).quality_reviews).toEqual(doc.quality_reviews);
    expect(toJson(fromJson(text))).toBe(text);
    expect(computeRequiredFeatures(JSON.parse(text))).toContain("document.quality-reviews");
    expect(computeRequiredFeatures(makeDoc())).not.toContain("document.quality-reviews");
  });

  it("a document without marks serializes with no quality_reviews key and the old bytes", () => {
    const doc = makeDoc();
    expect(toJson(doc)).not.toContain("quality_reviews");
    expect(toJson(fromJson(toJson(doc)))).toBe(toJson(doc));
  });

  it("old fixture archives load unchanged and re-save to the same document bytes", async () => {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__");
    const names = readdirSync(dir).filter((n) => /doc-v1\.lhproj$/.test(n) && !n.includes("future"));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const bytes = new Uint8Array(readFileSync(path.join(dir, name)));
      const unpacked = await unpackArchiveBytes(bytes);
      expect(unpacked.errors, name).toEqual([]);
      const entry = decodeArchiveBytes(bytes).entries.find((e) => e.name === "document.json")!;
      const original = new TextDecoder().decode(entry.data);
      expect(original, name).not.toContain("quality_reviews");
      const loaded = fromJson(original);
      expect("quality_reviews" in loaded, name).toBe(false);
      const resaved = toJson(loaded);
      expect(resaved, name).not.toContain("quality_reviews");
      // Same digest the prototype.1 compatibility test pins: saving a file without the new field
      // writes exactly the bytes the build before it wrote.
      expect(createHash("sha256").update(resaved).digest("hex"), name).toBe(
        "3e5ee49d56d87d6e0407ce6f13cec78299a1ff315b1c1fa45a9febf8b99cec99",
      );
      expect(unpacked.archive?.manifest.required_features ?? [], name).not.toContain("document.quality-reviews");
    }
  });

  it("validates shape on load; a mark for a missing layer still loads (never a load error)", () => {
    const store = new DocumentStore({ document: makeDoc() });
    mark(store, "a");
    const wire = JSON.parse(toJson(store.getDocument()));
    const load = (mutate: (r: Array<Record<string, unknown>>) => void) => {
      const copy = JSON.parse(JSON.stringify(wire));
      mutate(copy.quality_reviews);
      return parseDocumentJson(JSON.stringify(copy));
    };
    expect(load(() => undefined).ok).toBe(true);
    expect(load((r) => (r[0]!.fingerprint = "")).ok).toBe(false);
    expect(load((r) => delete r[0]!.actor).ok).toBe(false);
    expect(load((r) => (r[0]!.node_id = 5)).ok).toBe(false);
    expect(load((r) => r.push({ ...r[0]! })).ok).toBe(false);
    expect(load((r) => (r[0]!.node_id = "gone-layer")).ok).toBe(true);
    const notArray = JSON.parse(JSON.stringify(wire));
    notArray.quality_reviews = "x";
    expect(parseDocumentJson(JSON.stringify(notArray)).ok).toBe(false);
  });

  it("archive: feature is declared only with marks, survives a round trip; an older build would refuse it", async () => {
    const store = new DocumentStore({ document: makeDoc() });
    const plain = await packArchive({ document: JSON.parse(toJson(store.getDocument())), assets: {}, manifest: { assets: {} } });
    expect(plain.errors).toEqual([]);
    expect(plain.archive?.manifest.required_features).not.toContain("document.quality-reviews");

    mark(store, "a");
    const wire = JSON.parse(toJson(store.getDocument()));
    const packed = await packArchive({ document: wire, assets: {}, manifest: { assets: {} } });
    expect(packed.errors).toEqual([]);
    expect(packed.archive?.manifest.required_features).toContain("document.quality-reviews");
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(fromJson(JSON.stringify(unpacked.archive?.document)).quality_reviews).toEqual(store.getDocument().quality_reviews);
    expect(listUnsupportedFeatures(["document.quality-reviews"])).toEqual([]);
    expect(listUnsupportedFeatures(["document.quality-reviews", "document.quality-reviews-v2"])).toEqual(["document.quality-reviews-v2"]);
  });
});
