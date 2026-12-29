// 0.4.10: reset to text style (C096): what stands over the typography variable, and taking it away.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Node, type StyledRange, type Token } from "./index";
import { resetToTextStyle, textStyleDeviations } from "./textStyleReset";

const typographyToken = (id = "heading"): Token =>
  ({ id: parseId(id), name: "text.heading", kind: { kind: "typography" }, alias: null,
     value: { font_family: "Box Sans", font_size: 20, line_height: 24, font_weight: 700, letter_spacing: 0 } }) as Token;
const colorToken = (id: string): Token =>
  ({ id: parseId(id), name: id, kind: { kind: "color" }, alias: null, value: { r: 1, g: 2, b: 3, a: 255 } }) as Token;
const numberToken = (id: string, value: number): Token =>
  ({ id: parseId(id), name: id, kind: { kind: "number" }, alias: null, value }) as Token;

function textNode(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null,
    text: { characters: "Hello world", font_size: 20, font_id: "box-sans-700" },
    token_bindings: { typography: parseId("heading") },
    ...extra,
  } as Node;
}

function documentOf(nodes: Node[], tokens: Token[] = [typographyToken()]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens, components: [],
  } as Document;
}

describe("textStyleDeviations", () => {
  it("lists run fields and bound variables, marking a value that says the same as the style", () => {
    const node = textNode("t", {
      token_bindings: { typography: parseId("heading"), font_size: parseId("big"), font_weight: parseId("bold") },
      text: {
        characters: "Hello world", font_size: 20, font_id: "box-sans-700",
        runs: [
          { start: 0, end: 5, font_weight: 400, color: { r: 1, g: 1, b: 1, a: 255 }, underline: true },
          { start: 5, end: 11, font_size: 20, italic: true },
        ],
      },
    } as Partial<Node>);
    const doc = documentOf([node], [typographyToken(), numberToken("big", 32), numberToken("bold", 700)]);
    const deviations = textStyleDeviations(doc, node);
    expect(deviations).toContainEqual({ field: "font_weight", source: "run", range: [0, 5], seen: 400, style: 700 });
    expect(deviations).toContainEqual({ field: "font_size", source: "run", range: [5, 11], seen: 20, style: 20, same: true });
    expect(deviations).toContainEqual({ field: "italic", source: "run", range: [5, 11], seen: true, style: false });
    expect(deviations).toContainEqual({ field: "font_size", source: "binding", seen: 32, style: 20 });
    expect(deviations).toContainEqual({ field: "font_weight", source: "binding", seen: 700, style: 700, same: true });
    expect(deviations).toHaveLength(5);
  });

  it("reads the style and the bindings in the artwork theme, dark", () => {
    const node = textNode("t", {
      token_bindings: { typography: parseId("heading"), font_size: parseId("size") },
      text: {
        characters: "Hello world", font_size: 20, font_id: "box-sans-700",
        runs: [{ start: 0, end: 5, font_size: 20 }],
      },
    } as Partial<Node>);
    const themedTypography = {
      ...typographyToken(),
      modes: {
        light: { font_family: "Box Sans", font_size: 16, line_height: 24, font_weight: 700, letter_spacing: 0 },
        dark: { font_family: "Box Sans", font_size: 20, line_height: 24, font_weight: 700, letter_spacing: 0 },
      },
    } as Token;
    const themedSize = { ...numberToken("size", 16), modes: { light: 16, dark: 20 } } as Token;
    const doc = documentOf([node], [themedTypography, themedSize]);
    doc.manifest.artwork_theme = "dark";
    const deviations = textStyleDeviations(doc, node);
    expect(deviations).toContainEqual({ field: "font_size", source: "run", range: [0, 5], seen: 20, style: 20, same: true });
    expect(deviations).toContainEqual({ field: "font_size", source: "binding", seen: 20, style: 20, same: true });
  });

  it("is empty without a typography variable", () => {
    const node = textNode("t", { token_bindings: {} });
    expect(textStyleDeviations(documentOf([node]), node)).toEqual([]);
  });
});

describe("resetToTextStyle", () => {
  it("takes the deviations away and leaves color, underline, links, case and the rest", () => {
    const node = textNode("t", {
      token_bindings: { typography: parseId("heading"), font_size: parseId("big"), fill: parseId("ink") },
      text: {
        characters: "Hello world", font_size: 20, font_id: "box-sans-700",
        runs: [
          { start: 0, end: 5, font_weight: 400, color: { r: 1, g: 1, b: 1, a: 255 }, underline: true },
          { start: 5, end: 11, italic: true, link: "https://example.test", case: "upper" },
        ],
      },
    } as Partial<Node>);
    const doc = documentOf([node], [typographyToken(), numberToken("big", 32), colorToken("ink")]);
    const reset = resetToTextStyle(doc, node);
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;
    const store = new DocumentStore({ document: doc });
    expect(store.applyBatch(reset.batch).ok).toBe(true);
    const after = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(textStyleDeviations(store.getDocument(), after)).toEqual([]);
    expect(after.token_bindings).toEqual({ typography: parseId("heading"), fill: parseId("ink") });
    expect(after.text!.runs).toEqual([
      { start: 0, end: 5, color: { r: 1, g: 1, b: 1, a: 255 }, underline: true },
      { start: 5, end: 11, link: "https://example.test", case: "upper" },
    ]);
    expect(after.paint).toEqual({ kind: "solid", r: 1, g: 2, b: 3, a: 255 });
  });

  it("joins neighbours left equal by taking a field away, and drops a run left empty", () => {
    const node = textNode("t", {
      text: {
        characters: "Hello world!", font_size: 20, font_id: "box-sans-700",
        runs: [
          { start: 0, end: 5, font_weight: 400, color: { r: 1, g: 1, b: 1, a: 255 } },
          { start: 5, end: 11, font_weight: 700, color: { r: 1, g: 1, b: 1, a: 255 } },
          { start: 11, end: 12, font_weight: 900 },
        ],
      },
    } as Partial<Node>);
    const doc = documentOf([node]);
    const reset = resetToTextStyle(doc, node);
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;
    const setRuns = reset.batch.operations.find((op) => op.kind === "SetTextRuns");
    expect(setRuns && setRuns.kind === "SetTextRuns" ? setRuns.runs : null).toEqual([
      { start: 0, end: 11, color: { r: 1, g: 1, b: 1, a: 255 } },
    ]);
    const store = new DocumentStore({ document: doc });
    expect(store.applyBatch(reset.batch).ok).toBe(true);
    const after = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(after.text!.runs).toEqual([{ start: 0, end: 11, color: { r: 1, g: 1, b: 1, a: 255 } }]);
  });

  it("resets a layer of a component itself, through the batch", () => {
    const node = textNode("t", {
      token_bindings: { typography: parseId("heading"), font_size: parseId("big") },
      text: {
        characters: "Hello world", font_size: 20, font_id: "box-sans-700",
        runs: [{ start: 0, end: 5, font_weight: 400, color: { r: 1, g: 1, b: 1, a: 255 } }],
      },
    } as Partial<Node>);
    const doc = documentOf([], [typographyToken(), numberToken("big", 32)]);
    doc.components = [{ id: parseId("card"), name: "Card", root_node_id: parseId("t"), nodes: [node], overrides_whitelist: [] }];
    const reset = resetToTextStyle(doc, node);
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;
    const store = new DocumentStore({ document: doc });
    expect(store.applyBatch(reset.batch).ok).toBe(true);
    const after = store.getDocument().components[0]!.nodes[0]!;
    expect(textStyleDeviations(store.getDocument(), after)).toEqual([]);
    expect(after.token_bindings).toEqual({ typography: parseId("heading") });
    expect(after.text!.runs).toEqual([{ start: 0, end: 5, color: { r: 1, g: 1, b: 1, a: 255 } }]);
  });

  it("holds over 200 seeded texts: deviations empty, nothing else changed", () => {
    const SEED = 20260408;
    console.log(`textStyleReset random proof seed ${SEED}`);
    let state = SEED >>> 0;
    const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
    const pick = <T,>(values: readonly T[]): T => values[Math.floor(next() * values.length)]!;
    for (let trial = 0; trial < 200; trial += 1) {
      const runs: StyledRange[] = [];
      const words = ["Hello", "world", "reset", "style", "text"];
      let at = 0;
      for (const word of words) {
        const style: Record<string, unknown> = {};
        if (next() < 0.6) style.font_weight = pick([400, 700, 900]);
        if (next() < 0.4) style.font_size = pick([12, 20, 28]);
        if (next() < 0.4) style.italic = next() < 0.8;
        if (next() < 0.4) style.font_family = pick(["Box Sans", "Other Sans"]);
        if (next() < 0.5) style.color = { r: 9, g: 8, b: 7, a: 255 };
        if (next() < 0.3) style.underline = true;
        if (next() < 0.3) style.link = "https://example.test";
        if (next() < 0.3) style.case = pick(["upper", "lower", "title"] as const);
        if (Object.keys(style).length) runs.push({ start: at, end: at + word.length, ...style } as StyledRange);
        at += word.length + 1;
      }
      const bindings: Record<string, { value: string }> = { typography: parseId("heading") };
      const tokens: Token[] = [typographyToken()];
      for (const [property, value] of [["font_size", 26], ["line_height", 30], ["letter_spacing", 2], ["font_weight", 400]] as const) {
        if (next() < 0.5) { bindings[property] = parseId(`${property}-${trial}`); tokens.push(numberToken(`${property}-${trial}`, value)); }
      }
      if (next() < 0.3) { bindings.fill = parseId("ink"); tokens.push(colorToken("ink")); }
      const node = textNode(`t-${trial}`, {
        token_bindings: bindings,
        text: { characters: words.join(" "), font_size: 20, font_id: "box-sans-700", ...(runs.length ? { runs } : {}) },
      } as Partial<Node>);
      const doc = documentOf([node], tokens);
      const reset = resetToTextStyle(doc, node);
      expect(reset.ok, `trial ${trial}`).toBe(true);
      if (!reset.ok) continue;
      const store = new DocumentStore({ document: doc });
      expect(store.applyBatch(reset.batch).ok, `trial ${trial}`).toBe(true);
      const after = store.getDocument().manifest.pages[0]!.nodes[0]!;
      expect(textStyleDeviations(store.getDocument(), after), `trial ${trial}`).toEqual([]);
      expect(after.paint, `trial ${trial}`).toEqual(node.paint);
      expect(after.geometry, `trial ${trial}`).toEqual(node.geometry);
      const preserved = (list: StyledRange[] | undefined) =>
        (list ?? [])
          .map((run) => Object.fromEntries(Object.entries(run).filter(([key]) => !["font_family", "font_weight", "italic", "font_size"].includes(key))))
          .filter((run) => Object.keys(run).length > 2);
      expect(preserved(after.text!.runs), `trial ${trial}`).toEqual(preserved(node.text!.runs));
      expect(Object.keys(after.token_bindings ?? {}).filter((key) => !["font_family", "font_weight", "font_size", "line_height", "letter_spacing"].includes(key)), `trial ${trial}`)
        .toEqual(Object.keys(node.token_bindings ?? {}).filter((key) => !["font_family", "font_weight", "font_size", "line_height", "letter_spacing"].includes(key)));
    }
  });
});
