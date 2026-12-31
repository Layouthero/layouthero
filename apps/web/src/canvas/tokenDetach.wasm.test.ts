// @vitest-environment node
// A layer that loses its token keeps the look it had: checked on the pixels of the engine, not only on the fields.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, PINNED_FONT_ID, toJson, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { bindNodeTokenCommand, deleteTokenCommand, tokenUseCount } from "./tokenCommand.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const itWithWasm = fs.existsSync(wasmPath) || process.env.CI ? it : it.skip; // CI has the artifacts: fail there, never skip

const token = (id: string, kind: Token["kind"]["kind"], value: unknown): Token => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null }) as Token;
const TOKENS = [
  token("ink", "color", { r: 200, g: 30, b: 60, a: 255 }),
  token("space", "spacing", 24),
  token("round", "radius", 18),
  token("heading", "typography", { font_family: "Inter", font_size: 28, line_height: 40, font_weight: 700 }),
];

/** Every own value differs from the one the token gives. */
function boundDocument(): Document {
  const row = (name: string): Node =>
    layer("frame", name, [10, 10, 260, 120], {
      rgb: [230, 230, 230],
      surface: { corners: { radii: [1, 2, 3, 4], smooth: 0.5, proportion_lock: false } },
      layout: { kind: "row", gap: 2, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" },
      token_bindings: { fill: parseId("ink"), gap: parseId("space"), padding: parseId("space"), radius: parseId("round") },
    } as Partial<Node>);
  const nodes = [
    row("Row"),
    layer("rect", "A", [0, 0, 40, 40], { inside: "Row", rgb: [20, 40, 200] }),
    layer("rect", "B", [0, 0, 40, 40], { inside: "Row", rgb: [10, 160, 60] }),
    layer("text", "Title", [10, 150, 260, 90], { rgb: [0, 0, 0], ...words("Two lines of a title", 12), token_bindings: { typography: parseId("heading") } } as Partial<Node>),
    layer("instance", "Use", [10, 260, 120, 40], { component_ref: parseId("chip") } as Partial<Node>),
  ];
  const chip: Component = {
    id: parseId("chip"),
    name: "Chip",
    root_node_id: parseId("chip-root"),
    nodes: [layer("frame", "chip-root", [0, 0, 120, 40], { rgb: [240, 240, 240], token_bindings: { fill: parseId("ink"), radius: parseId("round") } } as Partial<Node>)],
    overrides_whitelist: [],
  };
  return documentOf("Tokens", [nodes], [chip], TOKENS);
}

describe("a layer without its token keeps its look", () => {
  itWithWasm("deleting tokens that are in use changes no pixel; one undo brings token and links back", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const { id } of TOKENS) {
        const store = new DocumentStore({ document: boundDocument() });
        const start = toJson(store.getDocument());
        const before = renderer.projectShapes(store.getDocument(), 300, 320).rgba.slice();
        const built = deleteTokenCommand({ document: store.getDocument(), id: id.value, detach: true });
        expect(built.ok && store.applyBatch(built.batch), id.value).toMatchObject({ ok: true });
        const after = store.getDocument();
        expect(after.tokens.some((item) => item.id.value === id.value)).toBe(false);
        expect(toJson(after)).not.toContain(`"${id.value}"`);
        if (id.value === "round") expect(after.manifest.pages[0]!.nodes[0]!.surface?.corners).toEqual({ radii: [18, 18, 18, 18], smooth: 0.5, proportion_lock: false });
        expect(Buffer.compare(Buffer.from(renderer.projectShapes(after, 300, 320).rgba), Buffer.from(before)), id.value).toBe(0);
        store.undo();
        expect(JSON.parse(toJson(store.getDocument())).tokens).toEqual(JSON.parse(start).tokens);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("the inspector takes a token off a layer: the value of the token becomes the value of the layer", () => {
    const store = new DocumentStore({ document: boundDocument() });
    const page = store.getDocument().manifest.pages[0]!;
    const off = (name: string, property: "fill" | "typography") => {
      const built = bindNodeTokenCommand({ document: store.getDocument(), pageId: page.id.value, nodeId: page.nodes.find((node) => node.name === name)!.id.value, property, tokenId: null });
      expect(built.ok && store.applyBatch(built.batch)).toMatchObject({ ok: true });
      return store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === name)!;
    };
    expect(off("Row", "fill")).toMatchObject({ paint: { kind: "solid", r: 200, g: 30, b: 60, a: 255 }, token_bindings: { radius: { value: "round" } } });
    const title = off("Title", "typography");
    expect(title.text).toMatchObject({ characters: "Two lines of a title", font_size: 28, line_height: 40 });
    expect(title.text!.font_id).not.toBe(PINNED_FONT_ID);
    expect(title.token_bindings).toBeUndefined();
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "Title")!.text!.font_size).toBe(12);
  });

  it("a token used only by the baseline grid of a frame: the refusal names the frame, and deleting it keeps the lines", () => {
    const grid = { offset: 6, step: 12, visible: true, typography_token_id: parseId("heading") };
    const chip: Component = { id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"), nodes: [layer("frame", "chip-root", [0, 0, 120, 40], { baseline_grid: { ...grid } } as Partial<Node>)], overrides_whitelist: [] };
    const document = documentOf("Lines", [[layer("frame", "Board", [0, 0, 200, 200], { baseline_grid: grid } as Partial<Node>)]], [chip], TOKENS);
    const refused = deleteTokenCommand({ document, id: "heading" });
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("2: Board – Linie bazowe, chip-root – Linie bazowe") });
    const store = new DocumentStore({ document });
    const built = deleteTokenCommand({ document: store.getDocument(), id: "heading", detach: true });
    expect(built.ok && store.applyBatch(built.batch)).toMatchObject({ ok: true });
    const after = store.getDocument();
    expect(toJson(after)).not.toContain('"heading"');
    for (const node of [after.manifest.pages[0]!.nodes[0]!, after.components[0]!.nodes[0]!]) expect(node.baseline_grid).toMatchObject({ offset: 6, step: 12, visible: true });
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.baseline_grid).toEqual(grid);
  });
});

/** A button whose "Loud" variant differs in values from tokens only, seen in two instances; one has a colour of its own. */
function variantDocument(): Document {
  const button: Component = {
    id: parseId("button"),
    name: "Button",
    root_node_id: parseId("button-root"),
    nodes: [
      layer("frame", "button-root", [0, 0, 120, 60], { children: [parseId("mark"), parseId("label")], rgb: [240, 240, 240], layout: { kind: "row", gap: 2, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" }, token_bindings: { radius: parseId("small") } } as Partial<Node>),
      layer("rect", "mark", [0, 0, 20, 20], { inside: "button-root", rgb: [20, 40, 200] }),
      layer("text", "label", [0, 0, 60, 30], { inside: "button-root", rgb: [0, 0, 0], ...words("Go", 12) } as Partial<Node>),
    ],
    overrides_whitelist: ["token_bindings.fill", "paint"],
    variant_axes: [{ name: "Tone", values: ["Calm", "Loud"], default_value: "Calm" }],
    variants: [
      {
        combination: { Tone: "Loud" },
        properties: {
          "token_bindings.fill": { token_id: "ink" },
          "token_bindings.gap": { token_id: "space" },
          "token_bindings.padding": { token_id: "space" },
          "token_bindings.radius": { token_id: "round" },
          "label.token_bindings.typography": { token_id: "heading" },
        },
      },
    ],
  };
  const use = (name: string, y: number, extra: Partial<Node>): Node => layer("instance", name, [10, y, 120, 60], { component_ref: parseId("button"), ...extra } as Partial<Node>);
  const nodes = [
    use("Loud", 10, { variant: { Tone: "Loud" } } as Partial<Node>),
    use("Own", 100, { overrides: { "token_bindings.fill": { token_id: "ink" } } }),
  ];
  return documentOf("Variants", [nodes], [button], [...TOKENS, token("small", "radius", 4)]);
}

describe("a variant and an instance without their token keep their look", () => {
  itWithWasm("deleting a token that a variant or an instance uses changes no pixel", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const { id } of TOKENS) {
        const store = new DocumentStore({ document: variantDocument() });
        const before = renderer.projectShapes(store.getDocument(), 200, 200).rgba.slice();
        // The token is in use, though no layer of a page or a component names it itself.
        expect(tokenUseCount(store.getDocument(), id), id.value).toBeGreaterThan(0);
        expect(deleteTokenCommand({ document: store.getDocument(), id: id.value }), id.value).toMatchObject({ ok: false, message: expect.stringContaining("Button") });
        const built = deleteTokenCommand({ document: store.getDocument(), id: id.value, detach: true });
        expect(built.ok && store.applyBatch(built.batch), id.value).toMatchObject({ ok: true });
        expect(toJson(store.getDocument())).not.toContain(`"${id.value}"`);
        expect(Buffer.compare(Buffer.from(renderer.projectShapes(store.getDocument(), 200, 200).rgba), Buffer.from(before)), id.value).toBe(0);
      }
    } finally {
      renderer.dispose();
    }
  });

  // A copy may hold a colour only as `paint`, so the component then lets its copies change that too.
  itWithWasm("an instance whose component lets it change the token only keeps its colour, and the component lets copies hold it", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const document = variantDocument();
      document.components[0]!.overrides_whitelist = ["token_bindings.fill"];
      const store = new DocumentStore({ document });
      const before = renderer.projectShapes(store.getDocument(), 200, 200).rgba.slice();
      const built = deleteTokenCommand({ document: store.getDocument(), id: "ink", detach: true });
      expect(built.ok && store.applyBatch(built.batch)).toMatchObject({ ok: true });
      const after = store.getDocument();
      expect(after.manifest.pages[0]!.nodes[1]!.overrides).toEqual({ paint: { kind: "solid", r: 200, g: 30, b: 60, a: 255 } });
      expect(after.components[0]!.overrides_whitelist).toEqual(["token_bindings.fill", "paint"]);
      expect(Buffer.compare(Buffer.from(renderer.projectShapes(after, 200, 200).rgba), Buffer.from(before))).toBe(0);
    } finally {
      renderer.dispose();
    }
  });
});

const VARIABLES = [
  token("wide", "number", 120),
  token("inset", "number", 9),
  token("size", "number", 26),
  token("bold", "number", 700),
  token("words", "text", "From a variable"),
  token("gone", "boolean", false),
];

/** Every own value differs from the one the variable gives. */
function variableDocument(): Document {
  const nodes = [
    layer("frame", "Row", [10, 10, 260, 120], {
      rgb: [230, 230, 230],
      layout: { kind: "row", gap: 2, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "start" },
      token_bindings: { padding_left: parseId("inset"), gap: parseId("inset") },
    } as Partial<Node>),
    layer("rect", "A", [0, 0, 40, 40], { inside: "Row", rgb: [20, 40, 200], token_bindings: { width: parseId("wide") } } as Partial<Node>),
    layer("rect", "B", [0, 0, 40, 40], { inside: "Row", rgb: [10, 160, 60], token_bindings: { visible: parseId("gone") } } as Partial<Node>),
    layer("text", "Title", [10, 150, 260, 90], { rgb: [0, 0, 0], ...words("Typed", 12), token_bindings: { characters: parseId("words"), font_size: parseId("size"), font_weight: parseId("bold") } } as Partial<Node>),
    layer("instance", "Use", [10, 260, 120, 40], { component_ref: parseId("chip"), token_bindings: { width: parseId("wide"), visible: parseId("gone") } } as Partial<Node>),
  ];
  const chip: Component = {
    id: parseId("chip"),
    name: "Chip",
    root_node_id: parseId("chip-root"),
    nodes: [layer("frame", "chip-root", [0, 0, 60, 40], { rgb: [90, 90, 90] } as Partial<Node>)],
    overrides_whitelist: [],
  };
  return documentOf("Variables", [nodes], [chip], VARIABLES);
}

describe("a layer without its variable keeps its look", () => {
  itWithWasm("deleting variables that are in use changes no pixel", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      for (const { id } of VARIABLES) {
        const store = new DocumentStore({ document: variableDocument() });
        const before = renderer.projectShapes(store.getDocument(), 300, 320).rgba.slice();
        const built = deleteTokenCommand({ document: store.getDocument(), id: id.value, detach: true });
        expect(built.ok && store.applyBatch(built.batch), id.value).toMatchObject({ ok: true });
        const after = store.getDocument();
        expect(toJson(after)).not.toContain(`"${id.value}"`);
        expect(Buffer.compare(Buffer.from(renderer.projectShapes(after, 300, 320).rgba), Buffer.from(before)), id.value).toBe(0);
      }
    } finally {
      renderer.dispose();
    }
  });
});
