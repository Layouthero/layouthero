// Prototype links: commands, validation, wire/archive round trip, undo, old-document compatibility.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  createPrototypeLinkBatch,
  decodeArchiveBytes,
  deletePrototypeLinkBatch,
  fromJson,
  packArchive,
  parseDocumentJson,
  parseId,
  prototypeDiagnostics,
  setPrototypeStartFrameBatch,
  toJson,
  unpackArchiveBytes,
  validateStrict,
  type Document,
  type Node,
  type PrototypeTrigger,
} from "./index";

function makeNode(id: string, kind: Node["kind"], parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId),
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

/** Frames fa (child btn) and fb; a loose rect `loose` for the non-frame cases. */
function makeDoc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-proto"),
      project_id: parseId("proj-proto"),
      title: "Proto",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            makeNode("fa", "frame", null, ["btn"]),
            makeNode("btn", "rect", "fa"),
            makeNode("fb", "frame", null),
            makeNode("loose", "rect", null),
          ],
          ordered_root_ids: [parseId("fa"), parseId("fb"), parseId("loose")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const PAGE = parseId("page-1");

/** Canonical bytes with the bookkeeping fields (revision, updated_at) pinned. */
function contentBytes(document: Document): string {
  const copy = structuredClone(document);
  copy.manifest.revision = 1;
  copy.manifest.updated_at = "2026-12-21T00:00:00Z";
  return toJson(copy);
}

function link(
  document: Document,
  id: string,
  trigger: PrototypeTrigger,
  target: string,
  delayMs?: number,
  source = "btn",
) {
  return createPrototypeLinkBatch(document, PAGE, {
    id: parseId(id),
    sourceNodeId: parseId(source),
    trigger,
    targetFrameId: parseId(target),
    ...(delayMs !== undefined ? { delayMs } : {}),
  });
}

function storeWithLinks(): DocumentStore {
  const store = new DocumentStore({ document: makeDoc() });
  expect(store.applyBatch(setPrototypeStartFrameBatch(store.getDocument(), PAGE, parseId("fa"))).ok).toBe(true);
  expect(store.applyBatch(link(store.getDocument(), "lnk-1", "click", "fb")).ok).toBe(true);
  expect(store.applyBatch(link(store.getDocument(), "lnk-2", "after_delay", "fb", 1500)).ok).toBe(true);
  return store;
}

describe("prototype commands", () => {
  it("creates links and a start frame, each as one undo step", () => {
    const store = storeWithLinks();
    const page = store.getDocument().manifest.pages[0]!;
    expect(page.prototype?.start_frame_id?.value).toBe("fa");
    expect(page.prototype?.links.map((l) => [l.id.value, l.trigger, l.delay_ms])).toEqual([
      ["lnk-1", "click", undefined],
      ["lnk-2", "after_delay", 1500],
    ]);
    expect(validateStrict(store.getDocument()).ok).toBe(true);

    let rev = store.getDocument().manifest.revision;
    expect(store.undo({ expected_revision: rev }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.prototype?.links.map((l) => l.id.value)).toEqual(["lnk-1"]);
    rev = store.getDocument().manifest.revision;
    expect(store.undo({ expected_revision: rev }).ok).toBe(true);
    rev = store.getDocument().manifest.revision;
    expect(store.undo({ expected_revision: rev }).ok).toBe(true);
    // Everything undone: the key is gone, not an empty block.
    expect(store.getDocument().manifest.pages[0]!.prototype).toBeUndefined();
    expect(contentBytes(store.getDocument())).toBe(toJson(makeDoc()));
    rev = store.getDocument().manifest.revision;
    expect(store.redo({ expected_revision: rev }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.prototype?.start_frame_id?.value).toBe("fa");
  });

  it("deletes a link and drops the empty block again", () => {
    const store = new DocumentStore({ document: makeDoc() });
    expect(store.applyBatch(link(store.getDocument(), "lnk-1", "hover", "fb")).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.prototype?.links).toHaveLength(1);
    expect(store.applyBatch(deletePrototypeLinkBatch(store.getDocument(), PAGE, parseId("lnk-1"))).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.prototype).toBeUndefined();
    expect(contentBytes(store.getDocument())).toBe(toJson(makeDoc()));
  });

  it("rejects missing target, non-frame target, missing source, bad trigger and bad delay", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const doc = () => store.getDocument();
    const bad = [
      link(doc(), "x1", "click", "nope"),
      link(doc(), "x2", "click", "loose"),
      link(doc(), "x3", "click", "fb", undefined, "ghost"),
      link(doc(), "x4", "swipe" as PrototypeTrigger, "fb"),
      link(doc(), "x5", "after_delay", "fb"),
      link(doc(), "x6", "after_delay", "fb", 99),
      link(doc(), "x7", "after_delay", "fb", 60_001),
      link(doc(), "x8", "after_delay", "fb", 1.5),
    ];
    for (const batch of bad) {
      const before = toJson(doc());
      const res = store.applyBatch(batch);
      expect(res.ok, JSON.stringify(batch.operations[0])).toBe(false);
      expect(toJson(doc())).toBe(before);
    }
    // click must not carry a delay (builder drops it, so push the raw op)
    const raw = link(doc(), "x9", "click", "fb");
    (raw.operations[0] as { delay_ms?: number }).delay_ms = 500;
    expect(store.applyBatch(raw).ok).toBe(false);
    // start frame must be an existing frame
    expect(store.applyBatch(setPrototypeStartFrameBatch(doc(), PAGE, parseId("loose"))).ok).toBe(false);
    expect(store.applyBatch(setPrototypeStartFrameBatch(doc(), PAGE, parseId("nope"))).ok).toBe(false);
  });

  it("rejects a duplicate link id", () => {
    const store = storeWithLinks();
    expect(store.applyBatch(link(store.getDocument(), "lnk-1", "hover", "fa")).ok).toBe(false);
    expect(store.applyBatch(link(store.getDocument(), "btn", "hover", "fa")).ok).toBe(false);
  });
});

describe("dangling links", () => {
  it("deleting the target frame keeps the link and reports it", () => {
    const store = storeWithLinks();
    const del = store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "DeleteNode", id: parseId("fb") }],
    });
    expect(del.ok).toBe(true);
    const page = store.getDocument().manifest.pages[0]!;
    expect(page.prototype?.links).toHaveLength(2);
    expect(prototypeDiagnostics(page).map((d) => [d.code, d.linkId])).toEqual([
      ["dangling_target", "lnk-1"],
      ["dangling_target", "lnk-2"],
    ]);
    // The document still validates, serializes and reloads with the links intact.
    expect(validateStrict(store.getDocument()).ok).toBe(true);
    const again = fromJson(toJson(store.getDocument()));
    expect(again.manifest.pages[0]!.prototype?.links).toHaveLength(2);
    // Undo restores the frame and clears the diagnostics.
    expect(store.undo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(prototypeDiagnostics(store.getDocument().manifest.pages[0]!)).toEqual([]);
  });

  it("deleting the start frame and the source layer is reported, not dropped", () => {
    const store = storeWithLinks();
    for (const id of ["fa"]) {
      expect(
        store.applyBatch({
          expected_revision: store.getDocument().manifest.revision,
          operations: [{ kind: "DeleteNode", id: parseId(id) }],
        }).ok,
      ).toBe(true);
    }
    const codes = prototypeDiagnostics(store.getDocument().manifest.pages[0]!).map((d) => d.code);
    expect(codes).toContain("dangling_start_frame");
    expect(codes.filter((c) => c === "dangling_source")).toHaveLength(2);
  });

  it("reports no start frame and an unsupported trigger without throwing", () => {
    const doc = makeDoc();
    expect(prototypeDiagnostics(doc.manifest.pages[0]!).map((d) => d.code)).toEqual(["no_start_frame"]);
    doc.manifest.pages[0]!.prototype = {
      start_frame_id: parseId("fa"),
      links: [
        {
          id: parseId("l1"),
          source_node_id: parseId("btn"),
          trigger: "swipe" as PrototypeTrigger,
          target_frame_id: parseId("fb"),
        },
      ],
    };
    expect(prototypeDiagnostics(doc.manifest.pages[0]!).map((d) => d.code)).toEqual(["invalid_trigger"]);
  });
});

describe("round trip", () => {
  it("serializes and reloads equal; load rejects a bad trigger, a non-frame target and a duplicate id", () => {
    const doc = storeWithLinks().getDocument();
    const json = toJson(doc);
    expect(json).toContain('"prototype":{"links":[');
    expect(fromJson(json).manifest.pages[0]!.prototype).toEqual(doc.manifest.pages[0]!.prototype);
    expect(toJson(fromJson(json))).toBe(json);

    const mutate = (fn: (p: Record<string, any>) => void): string => {
      const wire = JSON.parse(json);
      fn(wire.manifest.pages[0].prototype);
      return JSON.stringify(wire);
    };
    expect(parseDocumentJson(mutate((p) => (p.links[0].trigger = "swipe"))).ok).toBe(false);
    expect(parseDocumentJson(mutate((p) => (p.links[0].target_frame_id = "loose"))).ok).toBe(false);
    expect(parseDocumentJson(mutate((p) => (p.links[1].id = "lnk-1"))).ok).toBe(false);
    expect(parseDocumentJson(mutate((p) => (p.links[1].delay_ms = 10))).ok).toBe(false);
    expect(parseDocumentJson(mutate((p) => (p.links[0].delay_ms = 500))).ok).toBe(false);
    // dangling target still loads
    expect(parseDocumentJson(mutate((p) => (p.links[0].target_frame_id = "gone"))).ok).toBe(true);
  });

  it("round-trips through a .lhproj archive and declares the prototype.1 feature", async () => {
    const doc = storeWithLinks().getDocument();
    const wire = JSON.parse(toJson(doc));
    const packed = await packArchive({ document: wire, assets: {}, manifest: { assets: {} } });
    expect(packed.errors).toEqual([]);
    expect(packed.archive?.manifest.required_features).toContain("prototype.1");
    const unpacked = await unpackArchiveBytes(packed.bytes!);
    expect(unpacked.errors).toEqual([]);
    expect(JSON.stringify(unpacked.archive?.document)).toBe(JSON.stringify(wire));
    expect(fromJson(JSON.stringify(unpacked.archive?.document)).manifest.pages[0]!.prototype).toEqual(
      doc.manifest.pages[0]!.prototype,
    );
  });

  it("property: any command sequence round-trips and fully undoes", () => {
    let seed = 12345;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let run = 0; run < 25; run++) {
      const store = new DocumentStore({ document: makeDoc() });
      let applied = 0;
      for (let step = 0; step < 8; step++) {
        const doc = store.getDocument();
        const links = doc.manifest.pages[0]!.prototype?.links ?? [];
        const pick = rnd(4);
        let batch;
        if (pick === 0 && links.length > 0) {
          batch = deletePrototypeLinkBatch(doc, PAGE, links[rnd(links.length)]!.id);
        } else if (pick === 1) {
          batch = setPrototypeStartFrameBatch(doc, PAGE, rnd(3) === 0 ? null : parseId(rnd(2) ? "fa" : "fb"));
        } else {
          const trigger = (["click", "hover", "after_delay"] as const)[rnd(3)]!;
          batch = link(doc, `lnk-${run}-${step}`, trigger, rnd(2) ? "fa" : "fb", trigger === "after_delay" ? 100 + rnd(5000) : undefined);
        }
        if (store.applyBatch(batch).ok) applied++;
        const json = toJson(store.getDocument());
        expect(toJson(fromJson(json))).toBe(json);
        expect(validateStrict(fromJson(json)).ok).toBe(true);
      }
      for (let i = 0; i < applied; i++) {
        expect(store.undo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
      }
      expect(contentBytes(store.getDocument())).toBe(toJson(makeDoc()));
    }
  });
});

describe("backward compatibility", () => {
  it("keeps the format version and gates the data behind the prototype.1 feature", () => {
    expect(FORMAT_VERSION).toBe(1);
    expect(SUPPORTED_FORMAT_FEATURES).toContain("prototype.1");
    expect(computeRequiredFeatures(JSON.parse(toJson(makeDoc())))).not.toContain("prototype.1");
    expect(computeRequiredFeatures(JSON.parse(toJson(storeWithLinks().getDocument())))).toContain("prototype.1");
  });

  it("a document without prototype data serializes with no prototype key", () => {
    expect(toJson(makeDoc())).not.toContain("prototype");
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
      expect(original, name).not.toContain("prototype");
      const resaved = toJson(fromJson(original));
      expect(resaved, name).not.toContain("prototype");
      // Digest taken from the pre-prototype build (345873f3): saving without prototype data
      // writes exactly the same bytes.
      expect(createHash("sha256").update(resaved).digest("hex"), name).toBe(
        "3e5ee49d56d87d6e0407ce6f13cec78299a1ff315b1c1fa45a9febf8b99cec99",
      );
      expect(unpacked.archive?.manifest.required_features ?? [], name).not.toContain("prototype.1");
    }
  });
});
