// V5-F09: what the panel and the inspector make of icons.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseId,
  phosphorSet,
  searchIcons,
  type Component,
  type Document,
  type IconDrawing,
  type IconSet,
  type Node,
} from "@layouthero/core";
import { COMMON_ICONS, firstIcons, pathsBatch, projectIcons, weightBatch } from "./iconCommands.ts";
import { selectedIcons, swapBatch } from "./iconLibrary.ts";
import { en } from "../i18n/en.ts";
import { pl } from "../i18n/pl.ts";

const json = (name: string): unknown => JSON.parse(readFileSync(resolve(process.cwd(), "../../packages/core/data/icons", name), "utf8"));
const lucide = lucideSet(json("lucide.json"));
const phosphor = phosphorSet(json("phosphor.json"), { regular: json("phosphor-regular.json"), bold: json("phosphor-bold.json") });
const SETS: IconSet[] = [lucide, phosphor];

function drawing(set: IconSet, name: string, weight?: string): IconDrawing {
  const made = iconDrawingOf(set, name, weight);
  if (typeof made === "string") throw new Error(made);
  return made;
}
const icon = (id: string, made: IconDrawing, over: Partial<Node> = {}): Node => ({ ...iconLayer({ drawing: made, x: 0, y: 0, size: 48, id: parseId(id), parent_id: null }), ...over });
const rect = (id: string): Node => ({ ...icon(id, drawing(lucide, "house")), icon: undefined, surface: undefined });

function documentOf(nodes: Node[], components: Component[] = []): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

describe("the first view of the icons", () => {
  const all = searchIcons(SETS, "");

  it("begins with what people look for, then goes by name, and loses nothing", () => {
    const first = firstIcons(all, "");
    expect(first).toHaveLength(all.length);
    expect(new Set(first.map((hit) => `${hit.set}:${hit.name}`)).size).toBe(all.length);
    const names = first.map((hit) => hit.name);
    expect(names[0]).toBe("house");
    expect(names.slice(0, 8)).toEqual(expect.arrayContaining(["house", "search", "magnifying-glass", "user"]));
    const rest = names.filter((name) => !COMMON_ICONS.includes(name));
    expect(rest).toEqual(all.map((hit) => hit.name).filter((name) => !COMMON_ICONS.includes(name)));
    expect(names.slice(-rest.length)).toEqual(rest);
  });

  it("names only icons that one of the sets has", () => {
    expect(COMMON_ICONS.filter((name) => !SETS.some((set) => set.names.includes(name)))).toEqual([]);
  });

  it("leaves the order of a search alone", () => {
    const hits = searchIcons(SETS, "arrow");
    expect(firstIcons(hits, "arrow")).toBe(hits);
  });
});

describe("icons of a selection", () => {
  it("is empty when one layer of it is no icon", () => {
    const one = icon("a", drawing(lucide, "house"));
    expect(selectedIcons([one])).toEqual([one]);
    expect(selectedIcons([one, rect("b")])).toEqual([]);
    expect(selectedIcons([])).toEqual([]);
  });

  it("keeps the size and place of every layer it swaps", () => {
    const store = new DocumentStore({ document: documentOf([icon("a", drawing(lucide, "house")), icon("b", drawing(lucide, "bell"), { geometry: { x: 9, y: 9, width: 20, height: 20, rotation: 0 } })]) });
    const before = store.getDocument().manifest.pages[0]!.nodes;
    const applied = store.applyBatch(swapBatch(store.getDocument(), before, drawing(phosphor, "star")));
    expect(applied.ok).toBe(true);
    const after = store.getDocument().manifest.pages[0]!.nodes;
    expect(after.map((node) => node.icon!.name)).toEqual(["star", "star"]);
    expect(after.map((node) => node.geometry)).toEqual(before.map((node) => node.geometry));
  });

  it("gives each icon the other weight of its own name, and says no for a set without weights", () => {
    const document = documentOf([icon("a", drawing(phosphor, "house")), icon("b", drawing(phosphor, "bell"))]);
    const built = weightBatch(document, document.manifest.pages[0]!.nodes, phosphor, "bold");
    if (typeof built === "string") throw new Error(built);
    expect(built.operations).toMatchObject([
      { kind: "SwapIcon", drawing: { icon: { name: "house", weight: "bold" } } },
      { kind: "SwapIcon", drawing: { icon: { name: "bell", weight: "bold" } } },
    ]);
    expect(typeof weightBatch(document, [icon("c", drawing(lucide, "house"))], phosphor, "bold")).toBe("object");
    expect(typeof weightBatch(document, [icon("d", drawing(lucide, "a-arrow-down"))], phosphor, "bold")).toBe("string");
  });
});

describe("an icon turned into paths", () => {
  const turned = (node: Node): Node => {
    const store = new DocumentStore({ document: documentOf([node]) });
    const applied = store.applyBatch(pathsBatch(store.getDocument(), store.getDocument().manifest.pages[0]!.nodes));
    if (!applied.ok) throw new Error(applied.error.message);
    return store.getDocument().manifest.pages[0]!.nodes[0]!;
  };

  it("has curves in px, keeps its record as detached and can not be swapped", () => {
    const node = turned(icon("a", drawing(phosphor, "house")));
    expect(node.icon).toMatchObject({ name: "house", detached: true });
    expect(node.surface!.drawing_box).toBeUndefined();
    const xs = node.surface!.curves!.flatMap((curve) => [curve.p0.x, curve.p1.x]);
    expect(Math.max(...xs)).toBeGreaterThan(24);
    expect(Math.max(...xs)).toBeLessThanOrEqual(48);
    expect(selectedIcons([node])).toEqual([]);
  });

  it("keeps a line drawing as a stroke of its color", () => {
    const iconDrawingColor = { r: 31, g: 36, b: 48, a: 255 };
    const node = turned(icon("a", drawing(lucide, "house")));
    expect(node.paint.kind).toBe("none");
    expect(node.surface!.strokes).toMatchObject([{ color: iconDrawingColor, thickness: 4 }]);
  });
});

describe("what Turn into paths says it does", () => {
  it("names what cannot be edited point by point, and that there is no way back to an icon", () => {
    expect(en["icons.toPathsHint"]).toMatch(/only a drawing with one outline.*cannot .*back into an icon later/i);
    expect(pl["icons.toPathsHint"]).toMatch(/tylko rysunek z jednym konturem.*później nie można.*w ikonę/i);
  });
});

describe("the icons a project uses", () => {
  it("lists each once, from pages and components, without what belongs to one layer", () => {
    const house = drawing(lucide, "house");
    const fixed = icon("a", house);
    fixed.icon = { ...fixed.icon!, label: "Home page" };
    fixed.surface = { ...fixed.surface, drawing_box: { ...fixed.surface!.drawing_box!, line_fixed: true, line_width: 7 } };
    const gone = icon("c", drawing(lucide, "trash"));
    gone.icon = { ...gone.icon!, detached: true };
    const component = { id: parseId("cmp"), nodes: [icon("d", drawing(phosphor, "star", "bold"))] } as unknown as Component;
    const found = projectIcons(documentOf([fixed, icon("b", house), gone], [component]));
    expect(found.map((entry) => `${entry.icon.set}:${entry.icon.name}:${entry.icon.weight ?? ""}`)).toEqual(["lucide:house:", "phosphor:star:bold"]);
    expect(found[0]!.icon.label).toBeUndefined();
    expect(found[0]!.drawing_box).toEqual(house.drawing_box);
  });
});
