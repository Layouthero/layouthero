// V5-F05 (0.3.2): a value that a saved style gives, changed by hand, takes the style off in the same undo step.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Node, type NodeSurface } from "@layouthero/core";
import { shownDocument } from "./boundValues.ts";
import { withHandDetach } from "./handDetach.ts";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const fill = (colour: ReturnType<typeof rgb>) => ({ id: "base", visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: colour } });
const shadow = { id: "drop", kind: "outer" as const, visible: true, offset_x: 0, offset_y: 6, blur: 12, spread: 0, color: rgb(0, 0, 0) };

function store(extra: Partial<Node> = { style: "panel", effect_style: "lift" }, withBlurs = false): DocumentStore {
  const node: Node = {
    id: parseId("card"), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(1, 1, 1) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("card")], nodes: [node] }],
        required_features: ["styles.saved.1"],
      },
      tokens: [],
      components: [],
      styles: [
        { id: parseId("panel"), name: "Panel", kind: "appearance", fills: [fill(rgb(10, 20, 30))], corners: { radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false } },
        { id: parseId("lift"), name: "Lift", kind: "effects", shadows: [shadow], ...(withBlurs ? { blur: { kind: "layer" as const, radius: 3, visible: true }, more_blur: [{ kind: "layer" as const, radius: 5, visible: true }] } : {}) },
      ],
    } as unknown as Document,
  });
}

const card = (from: DocumentStore | Document) => ("getDocument" in from ? from.getDocument() : from).manifest.pages[0]!.nodes[0]!;

/** An edit as the editor builds it: from the values that are seen. */
function edit(at: DocumentStore, change: (surface: NodeSurface) => void) {
  const surface = structuredClone(card(shownDocument(at.getDocument())).surface!);
  change(surface);
  const made = withHandDetach(at.getDocument(), { expected_revision: at.getDocument().manifest.revision, operations: [{ kind: "UpdateNode", id: parseId("card"), patch: { surface } }] });
  const result = at.applyBatch(made.batch);
  if (!result.ok) throw new Error(result.error.message);
  return made;
}

describe("withHandDetach and saved styles", () => {
  it("takes the style off when a fill of it is changed, and keeps what was seen", () => {
    const at = store();
    const made = edit(at, (surface) => {
      surface.fills![0]!.opacity = 0.5;
    });
    expect(made.styles).toEqual(["Panel"]);
    expect(card(at).style).toBeUndefined();
    expect(card(at).effect_style).toBe("lift");
    expect(card(at).surface!.fills![0]).toMatchObject({ opacity: 0.5, paint: { color: rgb(10, 20, 30) } });
    expect(card(at).paint).toEqual({ kind: "none" });
    at.undo();
    expect(card(at).style).toBe("panel");
    expect(card(at).surface).toBeUndefined();
  });

  it("takes both off when a shadow is changed under an appearance, which gives shadows too", () => {
    const at = store();
    const made = edit(at, (surface) => {
      surface.shadows![0]!.blur = 2;
    });
    expect(made.styles.sort()).toEqual(["Lift", "Panel"]);
    expect(card(at).style).toBeUndefined();
    expect(card(at).effect_style).toBeUndefined();
    expect(card(at).surface!.shadows![0]!.blur).toBe(2);
    expect(card(at).surface!.fills![0]).toMatchObject({ paint: { color: rgb(10, 20, 30) } });
  });

  it("takes only the effect style off when a shadow is changed", () => {
    const at = store({ effect_style: "lift" });
    const made = edit(at, (surface) => {
      surface.shadows![0]!.blur = 2;
    });
    expect(made.styles).toEqual(["Lift"]);
    expect(card(at).effect_style).toBeUndefined();
    expect(card(at).surface!.shadows![0]!.blur).toBe(2);
  });

  it("keeps the styles, and writes none of their values, when something else changes", () => {
    const at = store();
    const made = edit(at, (surface) => {
      surface.blend = { mode: "multiply", isolated: false };
    });
    expect(made.styles).toEqual([]);
    expect(card(at)).toMatchObject({ style: "panel", effect_style: "lift", surface: { blend: { mode: "multiply", isolated: false } } });
    expect(card(at).surface!.fills).toBeUndefined();
    expect(card(at).surface!.shadows).toBeUndefined();
    expect(card(at).paint).toEqual({ kind: "solid", ...rgb(1, 1, 1) });
  });

  it("takes the effect style off when a further blur is changed", () => {
    const at = store({ effect_style: "lift" }, true);
    const made = edit(at, (surface) => {
      surface.more_blur![0]!.radius = 7;
    });
    expect(made.styles).toEqual(["Lift"]);
    expect(card(at).effect_style).toBeUndefined();
    expect(card(at).surface).toMatchObject({ blur: { radius: 3 }, more_blur: [{ radius: 7 }] });
  });

  it("keeps an effect style, and stores none of its shadows, when a text is given a fill", () => {
    const at = store({ kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, effect_style: "lift" });
    const made = edit(at, (surface) => {
      surface.fills = [fill(rgb(200, 0, 0))];
    });
    expect(made.styles).toEqual([]);
    expect(card(at).effect_style).toBe("lift");
    // Marked, or nothing would draw the fill.
    expect(card(at).surface).toEqual({ fills: [fill(rgb(200, 0, 0))], on_content: true });
    expect(card(shownDocument(at.getDocument())).surface).toMatchObject({ on_content: true, fills: [{ paint: { color: rgb(200, 0, 0) } }], shadows: [{ blur: 12 }] });
  });

  it("shows the blend mode chosen for a text with an appearance, and not what the text stored unseen", () => {
    const stale = { blur: { kind: "layer" as const, radius: 9, visible: true } };
    const at = store({ kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, style: "panel", surface: stale });
    const blend = { mode: "multiply" as const, isolated: false };
    const made = edit(at, (surface) => {
      surface.blend = blend;
    });
    expect(made.styles).toEqual([]);
    expect(card(at).surface).toEqual({ blend, on_content: true });
    expect(card(shownDocument(at.getDocument())).surface).toMatchObject({ blend, on_content: true, fills: [{ paint: { color: rgb(10, 20, 30) } }] });
  });

  it("does not mark a text when nothing of its own is drawn", () => {
    const at = store({ kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, effect_style: "lift" });
    edit(at, () => undefined);
    expect(card(at).surface).toBeUndefined();
  });

  it("keeps a text's own marked letters when an effect style is on it", () => {
    const at = store({ kind: "text", text: { characters: "Hi", font_size: 16, font_id: "inter-regular-4.0" }, effect_style: "lift", surface: { on_content: true } });
    const made = edit(at, (surface) => {
      surface.fills = [fill(rgb(200, 0, 0))];
    });
    expect(made.styles).toEqual([]);
    expect(card(at).surface).toEqual({ fills: [fill(rgb(200, 0, 0))], on_content: true });
  });

  it("takes the appearance off when a plain fill is set by hand", () => {
    const at = store();
    const made = withHandDetach(at.getDocument(), { expected_revision: 0, operations: [{ kind: "SetStyle", id: parseId("card"), paint: { kind: "solid", ...rgb(200, 0, 0) } }] });
    expect(made.styles).toEqual(["Panel"]);
    expect(at.applyBatch(made.batch).ok).toBe(true);
    expect(card(at).style).toBeUndefined();
    expect(card(at).paint).toEqual({ kind: "solid", ...rgb(200, 0, 0) });
  });

  it("takes the style off when the corners of it are changed by hand, and keeps what was set", () => {
    const at = store();
    const made = edit(at, (surface) => {
      surface.corners = { radii: [2, 2, 2, 2], smooth: 0, proportion_lock: false };
    });
    expect(made.styles).toEqual(["Panel"]);
    expect(card(at).style).toBeUndefined();
    expect(card(at).surface!.corners).toEqual({ radii: [2, 2, 2, 2], smooth: 0, proportion_lock: false });
  });

  it("leaves a batch alone that sets or clears the style itself", () => {
    const at = store();
    const batch = { expected_revision: 0, operations: [{ kind: "UpdateNode" as const, id: parseId("card"), patch: { style: null, paint: { kind: "solid" as const, ...rgb(9, 9, 9) } } }] };
    const made = withHandDetach(at.getDocument(), batch);
    expect(made.styles).toEqual([]);
    expect(made.batch.operations).toEqual(batch.operations);
  });
});
