import { describe, expect, it } from "vitest";
import { DocumentStore } from "./commands";
import { addedFeaturesOf } from "./addedFeatures";
import { fromJson, toJson, validateStrict, type Document, type Node } from "./index";
import minimal from "../../../benchmarks/native/core/fixtures/minimal.json";

const id = (value: string) => ({ value });

function textNode(characters: string, runs?: unknown): Node {
  return {
    id: id("text-1"),
    kind: "text",
    name: "Title",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: { characters, font_size: 16, font_id: "inter-regular-4.0", ...(runs === undefined ? {} : { runs }) },
  } as unknown as Node;
}

function store(characters = "Hello world"): DocumentStore {
  const base = fromJson(JSON.stringify(minimal));
  const result = new DocumentStore({ document: base });
  const page = base.manifest.pages[0]!;
  const made = apply(result, { kind: "CreateNode", node: textNode(characters), page_id: page.id });
  if (!made.ok) throw new Error(made.error.message);
  return result;
}

function apply(on: DocumentStore, ...operations: Parameters<DocumentStore["applyBatch"]>[0]["operations"]) {
  return on.applyBatch({ expected_revision: on.current.manifest.revision, operations });
}

const layer = (on: DocumentStore): Node => on.current.manifest.pages[0]!.nodes.find((node) => node.id.value === "text-1") as Node;
const runs = (on: DocumentStore) => layer(on).text!.runs;

describe("FormatText", () => {
  it("styles a part, declares the feature and is one undo step", () => {
    const on = store();
    const before = toJson(on.current);
    expect(apply(on, { kind: "FormatText", id: id("text-1"), start: 0, end: 5, format: { font_weight: 700, underline: true } }).ok).toBe(true);
    expect(runs(on)).toEqual([{ start: 0, end: 5, font_weight: 700, underline: true }]);
    expect(JSON.parse(toJson(on.current)).manifest.required_features).toContain("text.runs.1");
    expect(on.undo().ok).toBe(true);
    expect(layer(on).text).not.toHaveProperty("runs");
    expect(on.redo().ok).toBe(true);
    expect(runs(on)).toEqual([{ start: 0, end: 5, font_weight: 700, underline: true }]);
    on.undo();
    expect(JSON.parse(toJson(on.current)).manifest.required_features).toEqual(JSON.parse(before).manifest.required_features);
  });

  it("removes the key when the last style goes", () => {
    const on = store();
    apply(on, { kind: "FormatText", id: id("text-1"), start: 0, end: 5, format: { underline: true } });
    apply(on, { kind: "FormatText", id: id("text-1"), start: 0, end: 11, format: { underline: false } });
    expect(layer(on).text).not.toHaveProperty("runs");
  });

  it.each([
    ["outside the text", { start: 0, end: 12, format: { underline: true } }],
    ["an empty selection", { start: 3, end: 3, format: { underline: true } }],
    ["an unsafe link", { start: 0, end: 5, format: { link: "javascript:alert(1)" } }],
    ["an unknown property", { start: 0, end: 5, format: { blink: true } }],
    ["italic where the typeface has none", { start: 0, end: 5, format: { italic: true } }],
    ["a typeface that is not there", { start: 0, end: 5, format: { font_family: "Comic" } }],
  ])("refuses %s and writes nothing", (_name, rest) => {
    const on = store();
    const revision = on.current.manifest.revision;
    const result = apply(on, { kind: "FormatText", id: id("text-1"), ...(rest as { start: number; end: number; format: object }) });
    expect(result.ok).toBe(false);
    expect(on.current.manifest.revision).toBe(revision);
    expect(layer(on).text).not.toHaveProperty("runs");
  });

  it("is refused for a locked layer", () => {
    const on = store();
    apply(on, { kind: "UpdateNode", id: id("text-1"), patch: { locked: true } });
    expect(apply(on, { kind: "FormatText", id: id("text-1"), start: 0, end: 5, format: { underline: true } }).ok).toBe(false);
  });
});

describe("SetTextRuns", () => {
  it("replaces the list in normal form and refuses overlaps", () => {
    const on = store();
    const set = (list: unknown) => apply(on, { kind: "SetTextRuns", id: id("text-1"), runs: list as never });
    expect(set([{ start: 6, end: 11, underline: true }, { start: 0, end: 5, underline: true }, { start: 5, end: 6, underline: true }]).ok).toBe(true);
    expect(runs(on)).toEqual([{ start: 0, end: 11, underline: true }]);
    expect(set([{ start: 0, end: 5, underline: true }, { start: 3, end: 8, strikethrough: true }]).ok).toBe(false);
    expect(set([{ start: 0, end: 50, underline: true }]).ok).toBe(false);
    expect(set([]).ok).toBe(true);
    expect(layer(on).text).not.toHaveProperty("runs");
  });
});

describe("changing the characters", () => {
  const styled = () => {
    const on = store("one two three");
    apply(on, { kind: "SetTextRuns", id: id("text-1"), runs: [{ start: 0, end: 3, font_weight: 700 }, { start: 8, end: 13, underline: true }] });
    return on;
  };

  it("keeps the style of the neighbours when a fragment is removed from the middle", () => {
    for (const text of [{ characters: "one three", font_size: 16, font_id: "inter-regular-4.0" }, undefined]) {
      const on = styled();
      // A writer that spreads the old body, and one that builds a new one.
      const next = text ?? { ...layer(on).text!, characters: "one three" };
      expect(apply(on, { kind: "UpdateNode", id: id("text-1"), patch: { text: next } }).ok).toBe(true);
      expect(runs(on)).toEqual([{ start: 0, end: 3, font_weight: 700 }, { start: 4, end: 9, underline: true }]);
    }
  });

  it("shortens past the last range without an error", () => {
    const on = styled();
    expect(apply(on, { kind: "UpdateNode", id: id("text-1"), patch: { text: { ...layer(on).text!, characters: "one" } } }).ok).toBe(true);
    expect(runs(on)).toEqual([{ start: 0, end: 3, font_weight: 700 }]);
  });

  it("takes the ranges the edit brings", () => {
    const on = styled();
    const next = { ...layer(on).text!, characters: "one", runs: [{ start: 0, end: 1, underline: true as const }] };
    apply(on, { kind: "UpdateNode", id: id("text-1"), patch: { text: next } });
    expect(runs(on)).toEqual([{ start: 0, end: 1, underline: true }]);
  });
});

describe("loading", () => {
  const withRuns = (value: unknown): Document => {
    const document = structuredClone(store().current) as Document;
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "text-1")!.text!.runs = value as never;
    return document;
  };

  it.each([
    ["overlapping ranges", [{ start: 0, end: 5, underline: true }, { start: 3, end: 8, underline: true }]],
    ["a range past the end", [{ start: 0, end: 99, underline: true }]],
    ["a key of a later step", [{ start: 0, end: 5, shadow: true }]],
    ["an unsafe link", [{ start: 0, end: 5, link: "javascript:alert(1)" }]],
  ])("refuses %s", (_name, value) => {
    expect(validateStrict(withRuns(value)).ok).toBe(false);
  });

  it("keeps a value that was never a list of ranges, without effect and without the feature", () => {
    for (const junk of ["old", [{ from: 1 }], { start: 0 }]) {
      const document = withRuns(junk);
      expect(validateStrict(document).ok).toBe(true);
      expect(addedFeaturesOf(JSON.parse(JSON.stringify(document)))).not.toContain("text.runs.1");
      expect(JSON.parse(toJson(document)).manifest.pages[0].nodes.find((node: Node) => node.id as unknown === "text-1").text.runs).toEqual(junk);
    }
  });
});
