/**
 * @vitest-environment node
 *
 * DS14: matrix previews come from the real lh_adapter.wasm. The pixels of a cell must follow the
 * variant, the artwork theme (token modes) and the instance width - nothing is mocked.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PINNED_FONT_ID, parseId, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { buildComponentMatrix } from "./componentMatrix.ts";
import { MATRIX_RENDER_PADDING, MATRIX_RENDER_VARIANTS, planMatrixRender, renderMatrixPlan } from "./matrixRender.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

function node(id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: extra.parent_id ?? null,
    children: extra.children ?? [],
    visible: true,
    locked: false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: extra.paint ?? { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(extra.text ? { text: extra.text } : {}),
    ...(extra.token_bindings ? { token_bindings: extra.token_bindings } : {}),
  };
}

const surface: Token = {
  id: parseId("tok-surface"),
  name: "surface",
  kind: { kind: "color" },
  value: { r: 250, g: 250, b: 250, a: 255 },
  alias: null,
  modes: { light: { r: 250, g: 250, b: 250, a: 255 }, dark: { r: 20, g: 20, b: 30, a: 255 } },
};
const accent: Token = {
  id: parseId("tok-accent"),
  name: "accent",
  kind: { kind: "color" },
  value: { r: 200, g: 30, b: 30, a: 255 },
  alias: null,
};

function fixture(): { document: Document; component: Component } {
  const root = node("btn-root", "frame", {
    children: [parseId("btn-label")],
    token_bindings: { fill: parseId("tok-surface") },
  });
  const label = node("btn-label", "text", {
    parent_id: parseId("btn-root"),
    geometry: { x: 8, y: 8, width: 104, height: 24, rotation: 0 },
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    text: { characters: "OK", font_size: 14, font_id: PINNED_FONT_ID },
  });
  const component: Component = {
    id: parseId("comp-btn"),
    name: "Button",
    root_node_id: parseId("btn-root"),
    nodes: [root, label],
    overrides_whitelist: ["btn-label.text.characters"],
    variant_axes: [{ name: "tone", values: ["plain", "alert"], default_value: "plain" }],
    variants: [
      { combination: { tone: "plain" }, properties: {} },
      { combination: { tone: "alert" }, properties: { "token_bindings.fill": { token_id: "tok-accent" } } },
    ],
  };
  const document: Document = {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-m"),
      project_id: parseId("proj-m"),
      title: "matrix render",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Main", nodes: [], ordered_root_ids: [] }],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [surface, accent],
    components: [component],
  };
  return { document, component };
}

function pixel(rgba: Uint8Array, width: number, x: number, y: number): number[] {
  const i = (y * width + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
}

withWasm("DS14 matrix renders come from the real renderer", () => {
  it("variant, theme and width change real pixels; the user document is untouched", async () => {
    const { document, component } = fixture();
    const before = JSON.stringify(document);
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const render = (tone: string, id: (typeof MATRIX_RENDER_VARIANTS)[number]["id"]) => {
        const variant = MATRIX_RENDER_VARIANTS.find((v) => v.id === id)!;
        const result = renderMatrixPlan(renderer, planMatrixRender(document, component, { tone }, variant));
        if (result.status !== "ready") throw new Error(`${tone}/${id}: ${JSON.stringify(result)}`);
        return result;
      };
      const plainLight = render("plain", "light");
      const plainDark = render("plain", "dark");
      const alertLight = render("alert", "light");
      const wide = render("plain", "wide");
      const narrow = render("plain", "narrow");

      expect(plainLight.png.byteLength).toBeGreaterThan(50);
      // Component body is at (8,8)+; sample inside it, away from the text.
      const body = (r: typeof plainLight) => pixel(r.rgba, r.width, 12, 12);
      expect(body(plainLight)).toEqual([250, 250, 250, 255]); // token light mode
      expect(body(plainDark)).toEqual([20, 20, 30, 255]); // token dark mode, same cell
      expect(body(alertLight)).toEqual([200, 30, 30, 255]); // variant rebinds the fill
      expect(wide.width).toBeGreaterThan(plainLight.width);
      expect(narrow.width).toBeLessThan(plainLight.width);
      expect(JSON.stringify(document)).toBe(before);
    } finally {
      renderer.dispose();
    }
  });

  it("the long-label example really lays out different text pixels than the standard one", async () => {
    const { document, component } = fixture();
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const get = (id: "light" | "long") =>
        renderMatrixPlan(renderer, planMatrixRender(document, component, { tone: "plain" }, MATRIX_RENDER_VARIANTS.find((v) => v.id === id)!));
      const standard = get("light");
      const long = get("long");
      expect(standard.status).toBe("ready");
      expect(long.status).toBe("ready");
      if (standard.status === "ready" && long.status === "ready") {
        expect(Buffer.from(standard.rgba).equals(Buffer.from(long.rgba))).toBe(false);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("on a screen with two pixels for a CSS px the picture has them, at the same size", async () => {
    const { document, component } = fixture();
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const plan = planMatrixRender(document, component, { tone: "plain" }, MATRIX_RENDER_VARIANTS[0]!);
      const [one, two] = [renderMatrixPlan(renderer, plan), renderMatrixPlan(renderer, plan, 2)];
      if (one.status !== "ready" || two.status !== "ready") throw new Error("not rendered");
      expect([two.width, two.height]).toEqual([one.width, one.height]);
      expect(two.rgba.byteLength).toBe(one.rgba.byteLength * 4);
      const middle = (view: { rgba: Uint8Array }, scale: number) => {
        const at = (Math.floor(one.height / 2) * scale * one.width * scale + 12 * scale) * 4;
        return [...view.rgba.slice(at, at + 4)];
      };
      expect(middle(two, 2)).toEqual(middle(one, 1));
    } finally {
      renderer.dispose();
    }
  });

  it("a component without a long-label override reports that instead of rendering a fake", () => {
    const { document, component } = fixture();
    const noOverride = { ...component, overrides_whitelist: [] };
    const plan = planMatrixRender(document, noOverride, { tone: "plain" }, MATRIX_RENDER_VARIANTS.find((v) => v.id === "long")!);
    expect(plan).toEqual({ ok: false, reason: "no-long-label" });
  });

  it("matrix cells still validate combinations (disallowed ones are never rendered)", () => {
    const { document, component } = fixture();
    const cells = buildComponentMatrix(document, component);
    expect(cells.every((c) => c.supported)).toBe(true);
  });

  it("a component that takes the size of its text fills its picture: nothing is cut and it stands in the middle", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const { document, component } = fixture();
      const root = component.nodes[0]!;
      root.layout = { kind: "row", gap: 0, padding: { top: 8, right: 12, bottom: 8, left: 12 }, align: "start" };
      root.size_mode = ["hug", "hug"];
      component.nodes[1]!.size_mode = ["hug", "hug"];
      root.paint = { kind: "solid", r: 200, g: 30, b: 30, a: 255 };
      delete root.token_bindings;
      const light = MATRIX_RENDER_VARIANTS.find((item) => item.id === "light")!;
      const drawn = renderMatrixPlan(renderer, planMatrixRender(document, component, { tone: "plain" }, light));
      if (drawn.status !== "ready") throw new Error(drawn.status);
      // The main component is 120 wide, "OK" needs far less.
      expect(drawn.width).toBeLessThan(100);
      // The picture has whole pixels, the size told beside it is the one of the canvas and not that of the picture.
      const [own] = drawn.own;
      expect(own).toBeGreaterThan(drawn.width - 2 * MATRIX_RENDER_PADDING - 1);
      expect(own).toBeLessThanOrEqual(drawn.width - 2 * MATRIX_RENDER_PADDING);
      expect(own).not.toBe(Math.round(own));
      const red = (x: number, y: number) => pixel(drawn.rgba, drawn.width, x, y)[0]! > 150 && pixel(drawn.rgba, drawn.width, x, y)[3] === 255;
      const middle = Math.floor(drawn.height / 2);
      expect([red(MATRIX_RENDER_PADDING + 1, middle), red(drawn.width - MATRIX_RENDER_PADDING - 2, middle)]).toEqual([true, true]);
      expect(pixel(drawn.rgba, drawn.width, MATRIX_RENDER_PADDING - 2, middle)[3]).toBe(0);
      expect(pixel(drawn.rgba, drawn.width, drawn.width - MATRIX_RENDER_PADDING + 1, middle)[3]).toBe(0);
    } finally {
      renderer.dispose();
    }
  });
});
