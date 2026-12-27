import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/icons-cases.json";
import {
  DocumentStore,
  ICONS_FEATURE,
  ICON_LICENSE_TEXTS,
  SUPPORTED_FORMAT_FEATURES,
  computeRequiredFeatures,
  defaultOverrideKeys,
  fitDrawing,
  fromJson,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseClipboardPayload,
  parseId,
  phosphorSet,
  planClipboardPaste,
  resolveInstance,
  searchIcons,
  serializeClipboard,
  serializeClipboardPayload,
  styleIcon,
  swapIcon,
  toJson,
  type Component,
  type DrawingBox,
  type Document,
  type IconDrawing,
  type IconSet,
  type IconStyle,
  type Node,
  type Operation,
} from "./index";
import { componentUsesIcons, nodeUsesIcons } from "./icons";

const DATA = new URL("../data/icons/", import.meta.url);
const file = (name: string): string => readFileSync(new URL(name, DATA), "utf8");
const json = (name: string): unknown => JSON.parse(file(name));
const WEIGHTS = ["thin", "light", "regular", "bold", "fill"];

const lucide = lucideSet(json("lucide.json"));
const phosphor = phosphorSet(json("phosphor.json"), Object.fromEntries(WEIGHTS.map((weight) => [weight, json(`phosphor-${weight}.json`)])));
const SETS: IconSet[] = [lucide, phosphor];

function drawing(set: IconSet, name: string, weight?: string): IconDrawing {
  const made = iconDrawingOf(set, name, weight);
  if (typeof made === "string") throw new Error(made);
  return made;
}

const RED = { r: 200, g: 20, b: 20, a: 255 };

function frame(children: string[]): Node {
  return {
    id: parseId("root"), kind: "frame", name: "root", parent_id: null, children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
}

const layer = (id: string, made: IconDrawing, over: Partial<Node> = {}, size = 24): Node => ({
  ...iconLayer({ drawing: made, x: 10, y: 20, size, id: parseId(id), parent_id: parseId("root") }),
  ...over,
});

function makeDoc(layers: Node[], components: Component[] = []): Document {
  const nodes = [frame(layers.map((node) => node.id.value)), ...layers];
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: [parseId("root")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

const find = (doc: Document, id: string) => doc.manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;
const apply = (store: DocumentStore, ...operations: Operation[]) =>
  store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
/** A step of the arrangement: it has to work, or the test tests nothing. */
const must = (store: DocumentStore, ...operations: Operation[]): void => {
  const result = apply(store, ...operations);
  if (!result.ok) throw new Error(result.error.message);
};

describe("the data of the icon sets", () => {
  const record = json("record.json") as { bytes: number; files: Record<string, string>; packages: Array<{ name: string; version: string; integrity: string }> };

  it("is what its record says", () => {
    const names = readdirSync(DATA).filter((name) => name !== "record.json").sort();
    expect(names).toEqual(Object.keys(record.files).sort());
    for (const name of names) expect(createHash("sha256").update(file(name)).digest("hex"), name).toBe(record.files[name]);
    const bytes = names.filter((name) => name.endsWith(".json")).reduce((sum, name) => sum + Buffer.byteLength(file(name)), 0);
    expect(bytes).toBe(record.bytes);
    expect(bytes).toBeLessThanOrEqual(4_000_000);
    expect(record.packages.map((pack) => `${pack.name}@${pack.version}`)).toEqual(["lucide-static@1.96.0", "@phosphor-icons/core@2.1.1"]);
  });

  it("carries the license text of each set, with the Feather part of Lucide", () => {
    expect(ICON_LICENSE_TEXTS.lucide!.text).toBe(file("LICENSE-lucide.txt"));
    expect(ICON_LICENSE_TEXTS.phosphor!.text).toBe(file("LICENSE-phosphor.txt"));
    expect(ICON_LICENSE_TEXTS.lucide!.text).toContain("ISC License");
    expect(ICON_LICENSE_TEXTS.lucide!.text).toContain("The MIT License (MIT) (for the icons listed above)");
    expect(ICON_LICENSE_TEXTS.phosphor!.text).toContain("MIT License");
    expect(lucide.license).toBe("ISC");
    expect(lucide.licenseOf("airplay")).toBe("ISC AND MIT");
    expect(lucide.licenseOf("house")).toBe("ISC");
    expect(phosphor.license).toBe("MIT");
  });

  it("has no brand logos", () => {
    expect(phosphor.names.filter((name) => /(^|-)logo(-|$)/.test(name))).toEqual([]);
    for (const brand of ["github", "github-logo", "figma", "slack", "apple-logo", "google-logo"]) {
      expect(lucide.has(brand), brand).toBe(false);
      expect(phosphor.has(brand), brand).toBe(false);
    }
  });

  it("has no Bluetooth sign: it is a registered trade mark", () => {
    expect([...lucide.names, ...phosphor.names].filter((name) => /(^|-)bluetooth(-|$)/.test(name))).toEqual([]);
    for (const kept of ["wifi", "usb"]) expect(lucide.has(kept), kept).toBe(true);
    expect(phosphor.has("usb")).toBe(true);
  });

  it("makes a drawing of every icon in every weight", () => {
    let most = 0;
    for (const set of SETS) {
      for (const weight of set.weights ?? [undefined]) {
        for (const name of set.names) {
          const made = iconDrawingOf(set, name, weight);
          if (typeof made === "string") throw new Error(`${set.id} ${weight ?? ""} ${name}: ${made}`);
          most = Math.max(most, made.curves.length);
        }
      }
    }
    // A proposal of the MCP server holds at most 500 entries in a list.
    console.log(`most curves in one icon: ${most}`);
  }, 120_000);
});

describe("search", () => {
  it("finds by name in both sets, the exact name first", () => {
    const hits = searchIcons(SETS, "house");
    expect(hits.slice(0, 2)).toEqual([{ set: "lucide", name: "house" }, { set: "phosphor", name: "house" }]);
    expect(searchIcons(SETS, "house", { set: "phosphor" }).every((hit) => hit.set === "phosphor")).toBe(true);
  });

  it("finds by tag and by category", () => {
    // "home" is no name in either set: a tag of house.
    expect(searchIcons(SETS, "home").map((hit) => hit.name)).toContain("house");
    expect(searchIcons(SETS, "weather", { set: "phosphor" }).length).toBeGreaterThan(20);
  });

  it("takes every word of the query", () => {
    expect(searchIcons(SETS, "arrow up")[0]!.name).toBe("arrow-up");
    expect(searchIcons(SETS, "arrow zzzz")).toEqual([]);
  });

  it("reads the words of another language through the list it is given", () => {
    expect(searchIcons(SETS, "lupa")).toEqual([]);
    const words = { lupa: ["search"], strzalka: ["arrow"] };
    expect(searchIcons(SETS, "Lupa", { words })[0]!.name).toBe("search");
    expect(searchIcons(SETS, "strzałka", { words }).length).toBeGreaterThan(20);
  });

  it("never lists a set without a listed license", () => {
    const data = json("lucide.json") as Record<string, unknown>;
    const { license: _license, ...without } = data;
    for (const unclear of [without, { ...data, license: "" }, { ...data, license: "All rights reserved" }]) {
      const set = lucideSet(unclear);
      expect(searchIcons([set], "house")).toEqual([]);
      expect(searchIcons([set], "")).toEqual([]);
      expect(iconDrawingOf(set, "house")).toMatch(/no license/);
    }
  });

  it("gives every icon for an empty query", () => {
    expect(searchIcons(SETS, "")).toHaveLength(lucide.names.length + phosphor.names.length);
  });
});

describe("a drawing", () => {
  it("is lines for Lucide and filled outlines for Phosphor", () => {
    const line = drawing(lucide, "house");
    expect(line.drawing_box).toEqual({ width: 24, height: 24, line_width: 2 });
    expect(line.fill_rule).toBeUndefined();
    expect(line.icon).toEqual({ set: "lucide", name: "house", version: "1.96.0", license: "ISC" });
    const filled = drawing(phosphor, "house", "bold");
    expect(filled.drawing_box).toEqual({ width: 256, height: 256 });
    expect(filled.fill_rule).toBe("nonzero");
    expect(filled.icon).toEqual({ set: "phosphor", name: "house", version: "2.1.1", license: "MIT", weight: "bold" });
  });

  it("is fitted to the box, the same on both axes and centred", () => {
    const node = layer("i", drawing(lucide, "square"));
    const fitted = fitDrawing(node.surface, node.paint, 96, 48)!;
    const xs = fitted.surface.curves!.flatMap((curve) => [curve.p0.x, curve.p1.x]);
    const ys = fitted.surface.curves!.flatMap((curve) => [curve.p0.y, curve.p1.y]);
    // The square of the set reaches from 3 to 21 of 24.
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([30, 66]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([6, 42]);
    expect(fitted.surface.strokes).toMatchObject([{ thickness: 4, cap: "round", join: "round" }]);
    expect(fitted.paint).toEqual({ kind: "none" });
    expect(fitted.surface.drawing_box).toBeUndefined();
  });
});

describe(`${ICONS_FEATURE}`, () => {
  it("is supported and leaves a document without an icon as it was", () => {
    expect(SUPPORTED_FORMAT_FEATURES).toContain(ICONS_FEATURE);
    const plain = toJson(makeDoc([]));
    expect(plain).not.toMatch(/icons\.1|drawing_box|fill_rule|"icon"/);
    expect(toJson(fromJson(plain))).toBe(plain);
  });

  it("leaves a project with a component property named icon as it was", () => {
    const plain = toJson(fromJson(JSON.stringify(cases.namedIcon.document)));
    expect(JSON.parse(plain).manifest.pages[0].nodes[1].overrides).toEqual({ icon: false });
    expect(plain).not.toContain(ICONS_FEATURE);
  });

  it.each(cases.namedIcon.keys)("$name under $key needs the feature: $icons", ({ key, value, icons }) => {
    expect(nodeUsesIcons({ overrides: { [key]: value } })).toBe(icons);
    expect(componentUsesIcons({ variants: [{ combination: {}, properties: { [key]: value } }] })).toBe(icons);
  });

  it("round trips the record and the drawing and names the feature", () => {
    const document = makeDoc([layer("a", drawing(lucide, "house")), layer("b", drawing(phosphor, "star", "fill"))]);
    const written = toJson(document);
    expect(computeRequiredFeatures(document)).toContain(ICONS_FEATURE);
    const read = fromJson(written);
    expect(toJson(read)).toBe(written);
    expect(find(read, "a").icon).toEqual({ set: "lucide", name: "house", version: "1.96.0", license: "ISC" });
    expect(find(read, "b").surface?.fill_rule).toBe("nonzero");
    expect(new DocumentStore({ document: read }).getDocument().manifest.revision).toBe(1);
  });

  it("opens a set and a name it does not know", () => {
    const made = drawing(lucide, "house");
    const unknown = { ...made, icon: { set: "other", name: "cabin", version: "9", license: "MIT" } };
    const read = fromJson(toJson(makeDoc([layer("a", unknown)])));
    expect(find(read, "a").icon?.set).toBe("other");
    expect(find(read, "a").surface?.curves?.length).toBe(made.curves.length);
  });

  it("refuses a record that is not whole and ignores a value that is no record", () => {
    const broken = layer("a", drawing(lucide, "house"), { icon: { set: "lucide", name: "house" } as never });
    expect(() => fromJson(toJson(makeDoc([broken])))).toThrow(/icon\.version/);
    const other = layer("a", drawing(lucide, "house"), { icon: "house" as never });
    expect(() => fromJson(toJson(makeDoc([other])))).not.toThrow();
  });
});

describe("swap and style", () => {
  const start = () =>
    new DocumentStore({
      document: makeDoc([
        layer("a", drawing(lucide, "house"), { paint: { kind: "solid", ...RED }, geometry: { x: 7, y: 8, width: 48, height: 48, rotation: 30 } }),
        layer("b", drawing(lucide, "star"), { name: "Favourite" }),
        { ...layer("plain", drawing(lucide, "star")), icon: null, surface: null, name: "plain" },
      ]),
    });

  it("keeps place, size, rotation, color and the line width, and a name the person gave", () => {
    const store = start();
    expect(apply(store, { kind: "SetIconStyle", id: parseId("a"), style: { line_width: 1.5 } }).ok).toBe(true);
    const before = find(store.getDocument(), "a");
    expect(apply(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(lucide, "bell") }, { kind: "SwapIcon", id: parseId("b"), drawing: drawing(lucide, "bell") }).ok).toBe(true);
    const after = find(store.getDocument(), "a");
    expect(after.geometry).toEqual(before.geometry);
    expect(after.paint).toEqual({ kind: "solid", ...RED });
    expect(after.name).toBe("bell");
    expect(after.icon?.name).toBe("bell");
    expect(after.surface?.drawing_box?.line_width).toBe(1.5);
    expect(find(store.getDocument(), "b").name).toBe("Favourite");
    // One step back for both.
    store.undo();
    expect(find(store.getDocument(), "a").icon?.name).toBe("house");
    expect(find(store.getDocument(), "b").icon?.name).toBe("star");
  });

  it("keeps the color from an outline set to a filled one and back", () => {
    const store = start();
    expect(apply(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(phosphor, "bell", "fill") }).ok).toBe(true);
    const filled = find(store.getDocument(), "a");
    expect(filled.paint).toEqual({ kind: "solid", ...RED });
    expect(filled.surface?.drawing_box).toEqual({ width: 256, height: 256 });
    expect(filled.surface?.fill_rule).toBe("nonzero");
    expect(apply(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(lucide, "bell") }).ok).toBe(true);
    const line = find(store.getDocument(), "a");
    expect(line.paint).toEqual({ kind: "solid", ...RED });
    expect(line.surface?.drawing_box).toEqual({ width: 24, height: 24, line_width: 2 });
    expect(line.surface?.fill_rule).toBeUndefined();
  });

  it("rejects the whole batch when one layer cannot take it", () => {
    for (const operation of [
      (id: string): Operation => ({ kind: "SwapIcon", id: parseId(id), drawing: drawing(lucide, "bell") }),
      (id: string): Operation => ({ kind: "SetIconStyle", id: parseId(id), style: { color: RED } }),
    ]) {
      const store = start();
      const before = toJson(store.getDocument());
      const result = apply(store, operation("a"), operation("plain"));
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.message).toMatch(/not an icon/);
      expect(toJson(store.getDocument())).toBe(before);
    }
  });

  it("refuses a line width on a filled icon, with the whole batch", () => {
    const store = start();
    apply(store, { kind: "SwapIcon", id: parseId("b"), drawing: drawing(phosphor, "star") });
    const before = toJson(store.getDocument());
    const result = apply(store, { kind: "SetIconStyle", id: parseId("a"), style: { line_width: 3 } }, { kind: "SetIconStyle", id: parseId("b"), style: { line_width: 3 } });
    expect(!result.ok && result.error.message).toMatch(/filled icon/);
    expect(toJson(store.getDocument())).toBe(before);
  });

  it("keeps the look when the line width starts to stay in px", () => {
    const store = start();
    apply(store, { kind: "SetIconStyle", id: parseId("a"), style: { line_fixed: true } });
    expect(find(store.getDocument(), "a").surface?.drawing_box).toEqual({ width: 24, height: 24, line_width: 4, line_fixed: true });
    apply(store, { kind: "SetIconStyle", id: parseId("a"), style: { line_fixed: false } });
    expect(find(store.getDocument(), "a").surface?.drawing_box).toEqual({ width: 24, height: 24, line_width: 2 });
  });

  it("a color takes the token off, and a label stays through a swap", () => {
    const store = start();
    must(store, { kind: "CreateToken", token: { id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: null } as never });
    must(store, { kind: "BindToken", node_id: parseId("a"), property: "fill", token_id: parseId("brand") });
    must(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(lucide, "bell") }, { kind: "SetIconStyle", id: parseId("a"), style: { label: "Alerts" } });
    expect(find(store.getDocument(), "a").token_bindings?.fill?.value).toBe("brand");
    must(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(phosphor, "bell") });
    expect(find(store.getDocument(), "a").icon?.label).toBe("Alerts");
    must(store, { kind: "SetIconStyle", id: parseId("a"), style: { color: RED, label: "" } });
    expect(find(store.getDocument(), "a").token_bindings?.fill).toBeUndefined();
    expect(find(store.getDocument(), "a").icon?.label).toBeUndefined();
  });

  it("marks an icon whose paths something else changed, and swaps it no more", () => {
    const store = start();
    const surface = structuredClone(find(store.getDocument(), "a").surface!);
    surface.curves!.pop();
    expect(apply(store, { kind: "UpdateNode", id: parseId("a"), patch: { surface } }).ok).toBe(true);
    expect(find(store.getDocument(), "a").icon?.detached).toBe(true);
    const result = apply(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(lucide, "bell") });
    expect(!result.ok && result.error.message).toMatch(/turned into paths/);
  });

  it("does not mark it for a change that leaves the drawing", () => {
    const store = start();
    const surface = { ...find(store.getDocument(), "a").surface!, shadows: [] };
    apply(store, { kind: "UpdateNode", id: parseId("a"), patch: { surface } });
    expect(find(store.getDocument(), "a").icon?.detached).toBeUndefined();
  });

  it("refuses a locked layer", () => {
    const store = start();
    apply(store, { kind: "UpdateNode", id: parseId("a"), patch: { locked: true } });
    expect(apply(store, { kind: "SwapIcon", id: parseId("a"), drawing: drawing(lucide, "bell") }).ok).toBe(false);
  });
});

describe("an icon in a component and an instance", () => {
  const component = (): Component => {
    const nodes: Node[] = [
      { ...frame(["mark"]), id: parseId("c-root"), name: "Button", geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 } },
      layer("mark", drawing(lucide, "house"), { parent_id: parseId("c-root") }),
    ];
    return { id: parseId("button"), name: "Button", root_node_id: parseId("c-root"), nodes, overrides_whitelist: defaultOverrideKeys(nodes, "c-root") };
  };
  const instance = (): Node => ({ ...frame([]), id: parseId("use"), kind: "instance", name: "use", parent_id: parseId("root"), component_ref: parseId("button") });
  const start = () => new DocumentStore({ document: makeDoc([instance()], [component()]) });
  const mark = (store: DocumentStore) => {
    const document = store.getDocument();
    return resolveInstance(document, find(document, "use"), "light").resolved_nodes.find((item) => item.node.id.value === "mark")!.node;
  };
  const override = (key: string, value: unknown): Operation => ({ kind: "SetOverride", instance_id: parseId("use"), key, value });

  it("lets an instance swap and recolor it", () => {
    expect(component().overrides_whitelist).toContain("mark.icon");
    const store = start();
    expect(apply(store, override("mark.icon", drawing(phosphor, "star", "fill")), override("mark.paint", { kind: "solid", ...RED })).ok).toBe(true);
    expect(mark(store).icon?.name).toBe("star");
    expect(mark(store).surface?.drawing_box).toEqual({ width: 256, height: 256 });
    expect(computeRequiredFeatures(store.getDocument())).toContain(ICONS_FEATURE);
    const read = fromJson(toJson(store.getDocument()));
    expect(toJson(read)).toBe(toJson(store.getDocument()));
  });

  it("takes the label of the override drawing, and a swap to another icon drops it", () => {
    const store = start();
    const labelled = { ...drawing(phosphor, "star", "fill"), icon: { ...drawing(phosphor, "star", "fill").icon, label: "Stop" } };
    expect(apply(store, override("mark.icon", labelled)).ok).toBe(true);
    expect(mark(store).icon?.label).toBe("Stop");
    // The stored override carries the label itself, so a reload resolves it the same way.
    const read = new DocumentStore({ document: fromJson(toJson(store.getDocument())) });
    expect(mark(read).icon?.label).toBe("Stop");
    // Swapping again to another icon, with no label of its own, empties the field.
    expect(apply(store, override("mark.icon", drawing(lucide, "bell"))).ok).toBe(true);
    expect(mark(store).icon?.label).toBeUndefined();
  });

  it("keeps the label of the swapped icon when the instance is detached", () => {
    const store = start();
    const labelled = { ...drawing(phosphor, "star", "fill"), icon: { ...drawing(phosphor, "star", "fill").icon, label: "Stop" } };
    must(store, override("mark.icon", labelled));
    must(store, { kind: "DetachInstance", instance_id: parseId("use") });
    const detached = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.icon?.name === "star");
    expect(detached?.icon).toMatchObject({ set: "phosphor", name: "star", label: "Stop" });
  });

  it("follows the component in an instance that swaps nothing", () => {
    const store = start();
    expect(apply(store, { kind: "SwapIcon", id: parseId("mark"), drawing: drawing(lucide, "bell") }).ok).toBe(true);
    expect(mark(store).icon?.name).toBe("bell");
  });

  it("rejects an icon override for a layer that is no icon", () => {
    const store = start();
    const result = apply(store, override("c-root.icon", drawing(lucide, "bell")));
    expect(result.ok).toBe(false);
  });

  it("travels with copied layers into another project", () => {
    const source = start().getDocument();
    const copied = serializeClipboard(source, "pg", ["use"]);
    const target = new DocumentStore({ document: makeDoc([]) });
    const plan = planClipboardPaste({ document: target.getDocument(), pageId: "pg", payload: copied });
    if (!plan.ok) throw new Error(plan.message);
    must(target, ...plan.operations);
    expect(target.getDocument().components[0]!.nodes.some((node) => node.icon?.name === "house")).toBe(true);
    expect(computeRequiredFeatures(target.getDocument())).toContain(ICONS_FEATURE);
  });
});

describe("the cases the Rust core reads too", () => {
  const document = fromJson(JSON.stringify(cases.document));
  const layerOf = (id: string) => structuredClone(find(document, id));
  const written = (node: Node): unknown => {
    const one = makeDoc([]);
    one.manifest.pages[0]!.nodes = [{ ...node, parent_id: null, children: [] }];
    one.manifest.pages[0]!.ordered_root_ids = [node.id];
    return JSON.parse(toJson(one)).manifest.pages[0].nodes[0];
  };

  it.each(cases.steps)("$name", (entry) => {
    const step = entry as { id: string; swap?: IconDrawing; style?: IconStyle; error?: string; expected?: unknown };
    const node = layerOf(step.id);
    const error = step.swap ? swapIcon(node, step.swap) : styleIcon(node, step.style!);
    expect(error).toBe(step.error ?? null);
    if (step.expected) expect(written(node)).toEqual(step.expected);
  });

  it.each(cases.fits)("$id fitted to $width x $height", (entry) => {
    const node = layerOf(entry.id);
    expect(fitDrawing(node.surface, node.paint, entry.width, entry.height)).toEqual(entry.expected);
  });

  it.each(cases.instanceSwaps)("a swap in an instance keeps $name", ({ component, drawing: swapped, expected }) => {
    const raw = structuredClone(cases.document) as unknown as { components: { nodes: Node[] }[]; manifest: { pages: { nodes: Node[] }[] } };
    raw.components[0]!.nodes[1]!.surface!.drawing_box = component as DrawingBox;
    raw.manifest.pages[0]!.nodes.find((node) => String(node.id) === cases.instance.id)!.overrides = { "mark.icon": swapped };
    const read = fromJson(JSON.stringify(raw));
    const mark = resolveInstance(read, find(read, cases.instance.id), "light").resolved_nodes.find((item) => item.node.id.value === "mark")!.node;
    expect(mark.icon?.name).toBe(swapped.icon.name);
    expect(mark.surface?.drawing_box).toEqual(expected);
  });

  it.each([
    ["another icon does not take the label of the component's", { name: "ring" }, undefined, undefined],
    ["the same icon keeps it", {}, undefined, "Close"],
    ["a label that comes with the swapped icon is the instance's own", { name: "ring" }, "Stop", "Stop"],
  ])("a swap in an instance: %s", (_name, change, own, label) => {
    const raw = structuredClone(cases.document) as unknown as { components: { nodes: Node[] }[]; manifest: { pages: { nodes: Node[] }[] } };
    const template = raw.components[0]!.nodes[1]!;
    const swapped = structuredClone(raw.manifest.pages[0]!.nodes.find((node) => String(node.id) === cases.instance.id)!.overrides!["mark.icon"]) as IconDrawing;
    template.icon!.label = "Close";
    swapped.icon = { ...swapped.icon, set: template.icon!.set, name: template.icon!.name, ...change, ...(own ? { label: own } : {}) };
    raw.manifest.pages[0]!.nodes.find((node) => String(node.id) === cases.instance.id)!.overrides = { "mark.icon": swapped };
    const read = fromJson(JSON.stringify(raw));
    const mark = resolveInstance(read, find(read, cases.instance.id), "light").resolved_nodes.find((item) => item.node.id.value === "mark")!.node;
    expect(mark.icon?.label).toBe(label);
  });

  it("an instance that swaps and recolors", () => {
    const use = find(document, cases.instance.id);
    const mark = resolveInstance(document, use, "light").resolved_nodes.find((item) => item.node.id.value === "mark")!.node;
    expect(written(mark)).toEqual(cases.instance.expected);
  });
});

describe("a copied icon, for a version without icons", () => {
  // 0.2.6 takes curves for px and drops the grid and the record, so the copied text must hold the paths as drawn.
  const tokens = [{ id: parseId("red"), name: "Red", kind: { kind: "color" as const }, value: "#ff0000", alias: null }];
  const copied = () => {
    const bound = layer("line", drawing(lucide, "house"), { token_bindings: { fill: parseId("red") } });
    const document = { ...makeDoc([bound, layer("filled", drawing(phosphor, "house"))]), tokens };
    return serializeClipboard(document, "pg", ["line", "filled"]);
  };
  type Point = { x: number; y: number };
  type Written = { surface: { curves: { p0: Point; p1: Point }[]; drawing_box?: unknown; strokes?: unknown[] }; paint: { kind: string }; geometry: { width: number }; token_bindings?: unknown };
  const written = () => {
    const text = JSON.parse(serializeClipboardPayload(copied())) as { subtrees: { root: Written; nodes: Written[] }[] };
    for (const subtree of text.subtrees) expect(subtree.root).toEqual(subtree.nodes[0]);
    return text.subtrees.map((subtree) => subtree.nodes[0]!);
  };
  const extent = (node: Written) => {
    const xs = node.surface.curves.flatMap((curve) => [curve.p0.x, curve.p1.x]);
    return Math.max(...xs) - Math.min(...xs);
  };

  it("writes curves in px that fill the layer, a line as a stroke in the token's color", () => {
    const [line, filled] = written();
    for (const node of [line!, filled!]) {
      expect(node.surface.drawing_box).toBeUndefined();
      expect(extent(node)).toBeGreaterThan(node.geometry.width * 0.6);
      expect(extent(node)).toBeLessThanOrEqual(node.geometry.width);
    }
    expect(line!.paint.kind).toBe("none");
    expect(line!.surface.strokes).toMatchObject([{ color: { r: 255, g: 0, b: 0, a: 255 } }]);
    // A token on the fill would fill what the line surrounds.
    expect(line!.token_bindings ?? {}).toEqual({});
    expect(filled!.paint.kind).toBe("solid");
  });

  it("joins the outlines of a filled drawing into one, so that the inner ones stay holes", () => {
    const curves = written()[1]!.surface.curves;
    for (let i = 1; i < curves.length; i += 1) expect(curves[i]!.p0).toEqual(curves[i - 1]!.p1);
    expect(curves.at(-1)!.p1).toEqual(curves[0]!.p0);
  });

  it("is the icon again when this version reads it", () => {
    const parsed = parseClipboardPayload(serializeClipboardPayload(copied()));
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.payload).toEqual(JSON.parse(JSON.stringify(copied())));
  });

  it("leaves a copy without icons as it was", () => {
    const payload = serializeClipboard(makeDoc([{ ...layer("a", drawing(lucide, "house")), icon: undefined, surface: undefined }]), "pg", ["a"]);
    expect(serializeClipboardPayload(payload)).toBe(JSON.stringify(payload));
  });
});
