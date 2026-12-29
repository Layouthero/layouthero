// V5-F08: guides of a page and of a frame, and the row and square grids of a frame.
import { withoutPrivateLayers } from "./withoutPrivateLayers";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  MAX_GUIDES,
  computeRequiredFeatures,
  parseDocumentJson,
  parseId,
  toJson,
  type Document,
  type FrameLayoutGrid,
  type Guide,
  type Node,
  type Operation,
} from "./index";

const PAGE = parseId("page-1");
const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const RED = { r: 255, g: 0, b: 0, a: 255 };

function node(id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

function store(): DocumentStore {
  const made = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-guides"), project_id: parseId("proj-guides"), title: "guides",
        created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
        pages: [{ id: PAGE, name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  apply(made, [node("frame", "frame"), node("other", "frame"), node("box", "rect")].map((item): Operation => ({ kind: "CreateNode", node: item, page_id: PAGE })));
  return made;
}

function apply(on: DocumentStore, operations: Operation[]): void {
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  if (!result.ok) throw new Error(result.error.message);
}

/** The message of a refused batch; the document must not change. */
function refused(on: DocumentStore, operations: Operation[]): string {
  const before = toJson(on.getDocument());
  const result = on.applyBatch({ expected_revision: on.getRevision(), operations });
  expect(result.ok).toBe(false);
  expect(toJson(on.getDocument())).toBe(before);
  return result.ok ? "" : result.error.message;
}

const guide = (id: string, extra: Partial<Guide> = {}): Guide => ({ id: parseId(id), axis: "x", position: 40, ...extra });
const add = (made: Guide, frame?: string): Operation => ({ kind: "AddGuide", page_id: PAGE, ...(frame ? { node_id: parseId(frame) } : {}), guide: made });
const change = (id: string, patch: Partial<Extract<Operation, { kind: "UpdateGuide" }>>, frame?: string): Operation => ({
  kind: "UpdateGuide", page_id: PAGE, ...(frame ? { node_id: parseId(frame) } : {}), id: parseId(id), ...patch,
});
const remove = (id: string, frame?: string): Operation => ({ kind: "RemoveGuide", page_id: PAGE, ...(frame ? { node_id: parseId(frame) } : {}), id: parseId(id) });

const page = (document: Document) => document.manifest.pages[0]!;
const layer = (document: Document, id: string) => page(document).nodes.find((item) => item.id.value === id)!;
const wire = (on: DocumentStore) => JSON.parse(toJson(on.getDocument())) as { manifest: { pages: { guides?: unknown; nodes: { id: string; guides?: unknown }[] }[] } };

describe("guides", () => {
  it("are added to a page or to a frame and written with their own keys only", () => {
    const made = store();
    apply(made, [
      add({ ...guide("g1", { locked: true, color: RED }), note: "not a key" } as Guide),
      add(guide("g1", { axis: "y", position: -12.5 }), "frame"),
    ]);
    const written = wire(made).manifest.pages[0]!;
    expect(written.guides).toEqual([{ id: "g1", axis: "x", position: 40, locked: true, color: RED }]);
    expect(written.nodes.find((item) => item.id === "frame")!.guides).toEqual([{ id: "g1", axis: "y", position: -12.5 }]);
    const read = parseDocumentJson(toJson(made.getDocument()));
    expect(read.ok ? toJson(read.value) : read.error.message).toBe(toJson(made.getDocument()));
  });

  it("are moved, locked and coloured, also when locked", () => {
    const made = store();
    apply(made, [add(guide("g1", { locked: true }))]);
    apply(made, [change("g1", { position: 100, axis: "y", color: RED })]);
    expect(page(made.getDocument()).guides).toEqual([guide("g1", { axis: "y", position: 100, locked: true, color: RED })]);
    apply(made, [change("g1", { locked: false, color: null })]);
    expect(page(made.getDocument()).guides).toEqual([guide("g1", { axis: "y", position: 100 })]);
  });

  it("are given to a frame and back to the page with the position in the new owner", () => {
    const made = store();
    apply(made, [add(guide("g1"))]);
    apply(made, [change("g1", { to: parseId("frame"), position: 8 })]);
    expect(page(made.getDocument()).guides).toBeUndefined();
    expect(layer(made.getDocument(), "frame").guides).toEqual([guide("g1", { position: 8 })]);
    apply(made, [change("g1", { to: null, position: 48 }, "frame")]);
    expect(layer(made.getDocument(), "frame").guides).toBeUndefined();
    expect(page(made.getDocument()).guides).toEqual([guide("g1", { position: 48 })]);
  });

  it("are removed, and go with their frame", () => {
    const made = store();
    apply(made, [add(guide("g1")), add(guide("g2"), "frame")]);
    apply(made, [remove("g1")]);
    expect(wire(made).manifest.pages[0]).not.toHaveProperty("guides");
    apply(made, [{ kind: "DeleteNode", id: parseId("frame") }]);
    expect(toJson(made.getDocument())).not.toContain('"guides":');
  });

  it("belong to the frame that changed, or to the page, in the preview of a batch", () => {
    const made = store();
    const preview = (operations: Operation[]) => {
      const result = made.previewBatch({ expected_revision: made.getRevision(), operations });
      if (!result.ok) throw new Error(result.error.message);
      return result.value.diff.modified_ids.map((id) => id.value);
    };
    expect(preview([add(guide("g1"))])).toEqual(["page-1"]);
    expect(preview([add(guide("g1"), "frame")])).toEqual(["frame"]);
  });

  it(`are at most ${MAX_GUIDES} for one owner`, () => {
    const made = store();
    const many = Array.from({ length: MAX_GUIDES }, (_, index) => add(guide(`g${index}`, { position: index })));
    apply(made, many);
    expect(refused(made, [add(guide("one-more"))])).toMatch(/200/);
    apply(made, [add(guide("g0"), "frame")]);
  });

  it("are refused when a value, the owner or the id is wrong", () => {
    const made = store();
    apply(made, [add(guide("g1")), add(guide("g1"), "frame")]);
    for (const [name, operation] of [
      ["the same id twice for one owner", add(guide("g1"))],
      ["a position that is no number", add(guide("g2", { position: Number.NaN }))],
      ["a position past the limit", add(guide("g2", { position: 2e9 }))],
      ["another axis", add(guide("g2", { axis: "z" as "x" }))],
      ["a see-through color", add(guide("g2", { color: { ...RED, a: 128 } }))],
      ["a guide of a rectangle", add(guide("g2"), "box")],
      ["a frame that is not there", add(guide("g2"), "gone")],
      ["no guide", { kind: "AddGuide", page_id: PAGE } as Operation],
      ["an unknown guide", change("gone", { position: 1 })],
      ["an unknown guide to remove", remove("gone")],
      ["to an owner that has the id", change("g1", { to: parseId("frame") })],
      ["to a rectangle", change("g1", { to: parseId("box") })],
    ] as const) {
      expect(refused(made, [operation]), name).not.toBe("");
    }
    apply(made, [{ kind: "UpdateNode", id: parseId("frame"), patch: { locked: true } }]);
    expect(refused(made, [add(guide("g3"), "frame")])).toMatch(/lock/i);
    expect(refused(made, [remove("g1", "frame")])).toMatch(/lock/i);
    expect(refused(made, [change("g1", { to: parseId("frame") })])).toMatch(/lock/i);
  });

  it("make a file that has them wrong unreadable", () => {
    const made = store();
    apply(made, [add(guide("g1"))]);
    const text = toJson(made.getDocument());
    for (const wrong of ['"position":"40"', '"position":2000000000']) {
      expect(parseDocumentJson(text.replace('"position":40', wrong)).ok, wrong).toBe(false);
    }
    const onRect = JSON.parse(text) as { manifest: { pages: { nodes: Record<string, unknown>[] }[] } };
    onRect.manifest.pages[0]!.nodes.find((item) => item.id === "box")!.guides = [{ id: "g", axis: "x", position: 1 }];
    expect(parseDocumentJson(JSON.stringify(onRect)).ok).toBe(false);
  });
});

describe("row and square grids", () => {
  const rows: FrameLayoutGrid = { id: parseId("rows"), kind: "rows", count: 6, margin: 16, gutter: 8, visible: true };
  const square: FrameLayoutGrid = { id: parseId("square"), kind: "square", size: 8, visible: true };
  const set = (grids: FrameLayoutGrid[]): Operation => ({ kind: "UpdateNode", id: parseId("frame"), patch: { layout_grids: grids } });

  it("are kept beside column grids", () => {
    const made = store();
    apply(made, [set([rows, square])]);
    expect(toJson(made.getDocument())).toContain('"layout_grids":[{"count":6,"gutter":8,"id":"rows","kind":"rows","margin":16,"visible":true},{"id":"square","kind":"square","size":8,"visible":true}]');
    const read = parseDocumentJson(toJson(made.getDocument()));
    expect(read.ok ? toJson(read.value) : read.error.message).toBe(toJson(made.getDocument()));
  });

  it("are refused outside their limits", () => {
    const made = store();
    for (const size of [1, 4097, Number.NaN]) refused(made, [set([{ ...square, size } as FrameLayoutGrid])]);
    refused(made, [set([{ ...rows, count: 0 } as FrameLayoutGrid])]);
    apply(made, [set([{ ...square, size: 2 } as FrameLayoutGrid, { ...square, id: parseId("big"), size: 4096 } as FrameLayoutGrid])]);
  });
});

describe("guides.1", () => {
  const needs = (made: DocumentStore) => computeRequiredFeatures(made.getDocument()).includes("guides.1");

  it("is declared by a guide or a row or square grid, and not by columns or a baseline grid", () => {
    const made = store();
    apply(made, [{ kind: "UpdateNode", id: parseId("frame"), patch: {
      layout_grids: [{ id: parseId("c"), kind: "columns", count: 4, margin: 8, gutter: 8, visible: true }],
      baseline_grid: { offset: 0, step: 8, visible: true },
    } }]);
    expect(needs(made)).toBe(false);
    for (const operations of [
      [add(guide("g"))],
      [add(guide("g"), "frame")],
      [{ kind: "UpdateNode", id: parseId("frame"), patch: { layout_grids: [{ id: parseId("r"), kind: "rows", count: 2, margin: 0, gutter: 0, visible: false }] } } as Operation],
      [{ kind: "UpdateNode", id: parseId("frame"), patch: { layout_grids: [{ id: parseId("s"), kind: "square", size: 8, visible: true }] } } as Operation],
    ]) {
      const other = store();
      apply(other, operations);
      expect(needs(other)).toBe(true);
      expect(toJson(other.getDocument())).toContain('"required_features":["guides.1"]');
    }
  });

  it("leaves a project that has no guide left as its bytes were", () => {
    const made = store();
    const before = toJson(made.getDocument());
    apply(made, [add(guide("g")), add(guide("g"), "frame")]);
    apply(made, [{ kind: "UpdateNode", id: parseId("frame"), patch: { layout_grids: [{ id: parseId("s"), kind: "square", size: 8, visible: true }] } } as Operation]);
    apply(made, [
      { kind: "RemoveGuide", page_id: PAGE, id: parseId("g") },
      { kind: "RemoveGuide", page_id: PAGE, node_id: parseId("frame"), id: parseId("g") },
      { kind: "UpdateNode", id: parseId("frame"), patch: { layout_grids: [] } },
    ]);
    const after = toJson(made.getDocument());
    expect(needs(made)).toBe(false);
    expect(after).not.toContain('"guides":');
    expect(after).not.toContain("layout_grids");
    const unstamped = (json: string) => json.replace(/"(revision|updated_at)":("[^"]*"|\d+)/g, "");
    expect(unstamped(after)).toBe(unstamped(before));
  });

  it("is declared by a component whose frame has a guide", () => {
    const made = store();
    apply(made, [add(guide("g"), "frame")]);
    const document = made.getDocument();
    const kept = { ...layer(document, "frame"), id: parseId("root") };
    const component = { id: parseId("comp"), name: "Card", root_node_id: kept.id, nodes: [kept], overrides_whitelist: [] };
    const only: Document = { ...store().getDocument(), components: [component] };
    expect(computeRequiredFeatures(only)).toContain("guides.1");
  });
});

describe("guides that arrive with a new layer", () => {
  const create = (made: Node): Operation => ({ kind: "CreateNode", node: made, page_id: PAGE });

  it("are kept, as when a frame is duplicated or pasted", () => {
    const made = store();
    apply(made, [create(node("copy", "frame", { guides: [guide("g", { locked: true })], layout_grids: [{ id: parseId("s"), kind: "square", size: 8, visible: true }] }))]);
    expect(layer(made.getDocument(), "copy")).toMatchObject({ guides: [{ position: 40, locked: true }], layout_grids: [{ kind: "square", size: 8 }] });
  });

  it("are checked like those of a guide command", () => {
    for (const bad of [
      node("a", "frame", { guides: [guide("g", { color: { ...RED, a: 10 } })] }),
      node("b", "rect", { guides: [guide("g")] }),
      node("c", "frame", { guides: [guide("g"), guide("g")] }),
      node("d", "frame", { layout_grids: [{ id: parseId("s"), kind: "square", size: 1, visible: true }] }),
    ]) expect(refused(store(), [create(bad)]), bad.id.value).not.toBe("");
  });
});

describe("V5-F08: guides and private layers", () => {
  it("go with a private frame from what leaves private layers out, and stay with a public one", () => {
    const frameOf = (id: string, position: number, role: string | null): Node => ({
      id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
      min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: role,
      guides: [{ id: parseId("g"), axis: "x", position }],
      layout_grids: [{ id: parseId("s"), kind: "square", size: position, visible: true }],
    });
    const frames = [frameOf("open", 41, null), frameOf("secret", 4093, "private")];
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
        created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
        pages: [{ id: parseId("pg"), name: "P", nodes: frames, ordered_root_ids: frames.map((frame) => frame.id), guides: [{ id: parseId("pg-g"), axis: "y", position: 7 }] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    };
    const { document: shown } = withoutPrivateLayers(document);
    expect(shown.manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual(["open"]);
    expect(JSON.stringify(shown)).not.toContain("4093");
    expect(shown.manifest.pages[0]!.nodes[0]!.guides).toHaveLength(1);
    expect(shown.manifest.pages[0]!.guides).toHaveLength(1);
  });
});
