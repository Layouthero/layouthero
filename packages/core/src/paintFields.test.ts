// V5-F04 (0.2.5): stroke sides and paints, clip off, drawing on letters and over pictures.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  clipsContent,
  computeRequiredFeatures,
  parseDocumentJson,
  parseId,
  toJson,
  type Document,
  type FillGradient,
  type Node,
  type Operation,
  type StrokeLayer,
} from "./index";

const INK = { kind: "solid", r: 24, g: 27, b: 42, a: 255 } as const;
const BLACK = { r: 0, g: 0, b: 0, a: 255 };
const WHITE = { r: 255, g: 255, b: 255, a: 255 };

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: INK, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  };
}

const LAYERS: Node[] = [
  node("frame", "frame", null),
  node("rect", "rect", "frame"),
  node("oval", "ellipse", "frame"),
  node("words", "text", "frame", { text: { characters: "Words", font_size: 16, font_id: PINNED_FONT_ID } }),
  node("photo", "image", "frame", { asset_ref: "picture" }),
];

function store(): DocumentStore {
  const made = new DocumentStore({
    document: {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-paint"), project_id: parseId("proj-paint"), title: "paint",
        created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z",
        pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    },
  });
  apply(made, LAYERS.map((item): Operation => ({ kind: "CreateNode", node: item, page_id: parseId("page-1") })));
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

const stroke = (extra: Partial<StrokeLayer> = {}): StrokeLayer => ({
  id: "s1", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: BLACK, ...extra,
});
const update = (id: string, patch: Extract<Operation, { kind: "UpdateNode" }>["patch"]): Operation => ({ kind: "UpdateNode", id: parseId(id), patch });
const gradient: FillGradient = {
  kind: "gradient",
  gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "a", offset: 0, color: BLACK }, { id: "b", offset: 1, color: WHITE }] },
};

const layer = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const added = (document: Document): string[] =>
  computeRequiredFeatures(document).filter((name) => ["paint.strokes.2", "paint.clip.1", "paint.on-content.1", "page.canvas.1"].includes(name));

/** What the file holds, read back. */
function reread(document: Document): Document {
  const parsed = parseDocumentJson(toJson(document));
  if (!parsed.ok) throw parsed.error;
  expect(toJson(parsed.value)).toBe(toJson(document));
  return parsed.value;
}

describe("a document without the new fields", () => {
  it("declares none of the new features", () => {
    const made = store();
    apply(made, [update("rect", { surface: { strokes: [stroke({ dash: [4, 2] })] } })]);
    expect(added(made.getDocument())).toEqual([]);
    expect(toJson(made.getDocument())).not.toMatch(/sides|dash_fit|on_content|clip_content/);
  });
});

describe("clip content of a frame", () => {
  it("is stored only when it is off, declares its feature and undoes", () => {
    const made = store();
    const before = toJson(made.getDocument());
    apply(made, [update("frame", { clip_content: false })]);
    const document = reread(made.getDocument());
    expect(layer(document, "frame").clip_content).toBe(false);
    expect(clipsContent(layer(document, "frame"))).toBe(false);
    expect(added(document)).toEqual(["paint.clip.1"]);
    for (const value of [true, null]) {
      apply(made, [update("frame", { clip_content: value })]);
      expect(layer(made.getDocument(), "frame")).not.toHaveProperty("clip_content");
      expect(clipsContent(layer(made.getDocument(), "frame"))).toBe(true);
      apply(made, [update("frame", { clip_content: false })]);
    }
    for (let i = 0; i < 5; i += 1) made.undo();
    expect(JSON.parse(toJson(made.getDocument())).manifest.pages).toEqual(JSON.parse(before).manifest.pages);
  });

  it("is only for frames and only a yes or no; a bad value rejects the whole batch", () => {
    const made = store();
    expect(refused(made, [update("rect", { clip_content: false })])).toMatch(/frame/);
    expect(refused(made, [update("rect", { name: "kept out" }), update("frame", { clip_content: "no" as unknown as boolean })])).toMatch(/clip_content/);
  });
});

describe("stroke of chosen sides and dashes on corners", () => {
  it("is declared, read back, and four sides are written as none", () => {
    const made = store();
    apply(made, [update("rect", { surface: { strokes: [stroke({ sides: ["top", "left"], dash: [4, 2], dash_fit: "corners" })] } })]);
    const document = reread(made.getDocument());
    expect(layer(document, "rect").surface!.strokes![0]!.sides).toEqual(["top", "left"]);
    expect(added(document)).toEqual(["paint.strokes.2"]);
    apply(made, [update("rect", { surface: { strokes: [stroke({ sides: ["top", "right", "bottom", "left"] })] } })]);
    expect(layer(made.getDocument(), "rect").surface!.strokes![0]).not.toHaveProperty("sides");
    expect(added(made.getDocument())).toEqual([]);
  });

  it.each([
    ["no side", { sides: [] }, /sides/],
    ["sides out of order", { sides: ["left", "top"] }, /sides/],
    ["a side twice", { sides: ["top", "top"] }, /sides/],
    ["an unknown side", { sides: ["middle"] }, /sides/],
    ["another fit", { dash: [4, 2], dash_fit: "ends" }, /dash_fit/],
    ["a fit without dashes", { dash_fit: "corners" }, /dash_fit/],
  ])("refuses %s", (_, extra, message) => {
    expect(refused(store(), [update("rect", { surface: { strokes: [stroke(extra as Partial<StrokeLayer>)] } })])).toMatch(message);
  });

  it("is for boxes: not for an ellipse or a text", () => {
    for (const id of ["oval", "words"]) {
      expect(refused(store(), [update(id, { surface: { strokes: [stroke({ sides: ["top"] })] } })])).toMatch(/sides/);
    }
  });
});

describe("a gradient or image as the paint of a stroke", () => {
  it("is declared and read back", () => {
    const made = store();
    apply(made, [update("oval", { surface: { strokes: [stroke({ paint: gradient })] } })]);
    const document = reread(made.getDocument());
    expect(layer(document, "oval").surface!.strokes![0]!.paint).toEqual(gradient);
    expect(added(document)).toEqual(["paint.strokes.2"]);
    apply(made, [update("rect", { surface: { strokes: [stroke({ paint: { kind: "image", asset_ref: "tile", status: "ok", scale_mode: "tile" } })] } })]);
    reread(made.getDocument());
  });

  it.each([
    ["a solid paint, which is the color", { kind: "solid", color: BLACK }],
    ["a gradient with one stop", { kind: "gradient", gradient: { ...gradient.gradient, stops: [gradient.gradient.stops[0]!] } }],
    ["an image without an asset", { kind: "image", status: "ok" }],
    ["something else", { kind: "video" }],
  ])("refuses %s", (_, paint) => {
    expect(refused(store(), [update("rect", { surface: { strokes: [stroke({ paint: paint as unknown as StrokeLayer["paint"] })] } })])).toMatch(/paint/);
  });
});

describe("drawing on the letters of a text and over a picture", () => {
  const fills = [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: gradient }];

  it("is declared for a text and an image", () => {
    const made = store();
    apply(made, [
      update("words", { surface: { on_content: true, fills, strokes: [stroke({ align: "outer" })] } }),
      update("photo", { surface: { on_content: true, fills } }),
    ]);
    const document = reread(made.getDocument());
    expect(layer(document, "words").surface!.on_content).toBe(true);
    expect(added(document)).toEqual(["paint.on-content.1"]);
  });

  it("leaves nothing in the file when there is nothing to draw", () => {
    const made = store();
    apply(made, [update("words", { surface: { on_content: true, fills: [] } })]);
    expect(toJson(made.getDocument())).not.toContain("on_content");
  });

  it.each([
    ["a rectangle", "rect", { fills }, /text, image or instance/],
    ["a frame", "frame", { fills }, /text, image or instance/],
    ["a dashed outline of letters", "words", { strokes: [stroke({ dash: [2, 2] })] }, /dash/],
    ["a shadow with spread on letters", "words", { fills, shadows: [{ id: "a", visible: true, kind: "outer", blur: 4, spread: 2, offset_x: 0, offset_y: 2, color: BLACK }] }, /spread/],
    ["a background blur of letters", "words", { fills, blur: { kind: "background", radius: 4 } }, /behind/],
  ])("is refused on %s", (_, id, surface, message) => {
    expect(refused(store(), [update(id as string, { surface: { on_content: true, ...(surface as object) } })])).toMatch(message);
  });

  it("must be true", () => {
    expect(refused(store(), [update("words", { surface: { on_content: false as unknown as true, fills } })])).toMatch(/on_content/);
  });
});
describe("the canvas color of a page", () => {
  const set = (color: unknown): Operation => ({ kind: "SetPageCanvas", id: parseId("page-1"), color: color as null });
  const grey = { r: 30, g: 31, b: 36, a: 255 };

  it("is stored with the page, declared and undone in one step", () => {
    const made = store();
    apply(made, [set(grey)]);
    const document = reread(made.getDocument());
    expect(document.manifest.pages[0]!.canvas_color).toEqual(grey);
    expect(added(document)).toEqual(["page.canvas.1"]);
    made.undo();
    expect(made.getDocument().manifest.pages[0]).not.toHaveProperty("canvas_color");
    made.redo();
    apply(made, [set(null)]);
    expect(made.getDocument().manifest.pages[0]).not.toHaveProperty("canvas_color");
    expect(added(made.getDocument())).toEqual([]);
  });

  it.each([
    ["a see-through color", { ...grey, a: 128 }],
    ["a channel out of range", { ...grey, r: 256 }],
    ["a text", "#1E1F24"],
  ])("refuses %s", (_, color) => {
    expect(refused(store(), [set(color)])).toMatch(/canvas/i);
  });
});

describe("the blend mode of an instance", () => {
  const badge = node("badge", "frame", null);
  const blend = { mode: "difference" as const, isolated: true };
  const instance = () => {
    const made = store();
    apply(made, [
      { kind: "CreateComponent", component: { id: parseId("k"), name: "Badge", root_node_id: parseId("badge"), nodes: [badge], overrides_whitelist: [] } },
      { kind: "CreateInstance", id: parseId("copy"), component_id: parseId("k"), parent_id: parseId("frame"), page_id: parseId("page-1"), name: "Copy", geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 } },
    ]);
    return made;
  };
  const features = (made: DocumentStore) => computeRequiredFeatures(made.getDocument()).filter((name) => name.startsWith("paint."));

  it("is a name of its own when the instance says it is meant, and goes with the layer when detached", () => {
    const made = instance();
    apply(made, [update("copy", { surface: { on_content: true, blend } })]);
    expect(features(made)).toContain("paint.on-content.2");
    apply(made, [{ kind: "DetachInstance", instance_id: parseId("copy") }]);
    expect(layer(reread(made.getDocument()), "copy").surface).toEqual({ blend });
  });

  it("an unmarked one, which nothing drew, stays without an effect", () => {
    const made = instance();
    apply(made, [update("copy", { surface: { blend } })]);
    expect(features(made)).not.toContain("paint.on-content.2");
    apply(made, [{ kind: "DetachInstance", instance_id: parseId("copy") }]);
    expect(layer(made.getDocument(), "copy").surface?.blend).toBeUndefined();
  });

  it("refuses anything else drawn on an instance", () => {
    expect(refused(instance(), [update("copy", { surface: { on_content: true, fills: [] as never, blur: { kind: "layer", radius: 2 }, blend } })])).toMatch(/only a blend mode/);
  });
});
