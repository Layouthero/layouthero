// DS07: HTML/React export renders component instances as the same tree the engine does.
import { describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node } from "@layouthero/core";
import { exportHtml, exportReact, exportTailwind } from "./index";

const solid = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 12, height: 12, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, text: null, surface: null,
    ...over,
  } as Node;
}

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });

function instance(id: string, parent: string | null, component: string, over: Partial<Node> = {}): Node {
  return node(id, parent, [], { kind: "instance", component_ref: parseId(component), ...over });
}

function component(id: string, nodes: Node[], whitelist: string[] = []): Component {
  return {
    id: parseId(id), name: id, group: "g", root_node_id: nodes[0]!.id, nodes,
    overrides_whitelist: whitelist, variant_axes: [], variants: [],
  } as unknown as Component;
}

function doc(pageNodes: Node[], components: Component[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{
        id: parseId("pg"), name: "p", nodes: pageNodes,
        ordered_root_ids: pageNodes.filter((n) => n.parent_id === null).map((n) => n.id),
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

/** page -> comp-a -> comp-b -> comp-c, with the deepest dot overridable. */
function nested(outerOverrides: Record<string, unknown> = {}, placed: Partial<Node> = {}): Document {
  return doc(
    [instance("inst", null, "comp-a", { geometry: box(0, 0, 100, 100), overrides: outerOverrides })],
    [
      component("comp-a", [
        node("a-root", null, ["b-inst"], { geometry: box(0, 0, 100, 100), paint: solid(0, 0, 255) }),
        instance("b-inst", "a-root", "comp-b", { geometry: box(10, 10, 60, 60), ...placed }),
      ]),
      component("comp-b", [
        node("b-root", null, ["c-inst"], { geometry: box(0, 0, 60, 60), paint: solid(0, 255, 0) }),
        instance("c-inst", "b-root", "comp-c", {
          geometry: box(10, 10, 30, 30),
          overrides: { "c-dot.paint": { solid: { r: 9, g: 9, b: 9, a: 255 } } },
        }),
      ]),
      component("comp-c", [
        node("c-root", null, ["c-dot"], { geometry: box(0, 0, 30, 30), paint: solid(255, 0, 0) }),
        node("c-dot", "c-root", [], { geometry: box(5, 5, 10, 10), paint: solid(255, 255, 0) }),
      ], ["c-dot.paint"]),
    ],
  );
}

const css = (document: Document) =>
  exportHtml(document, { format: "html" }).files.find((f) => f.path.endsWith(".css"))!.content;
const html = (document: Document) => exportHtml(document, { format: "html" }).files[0]!.content;
const rule = (sheet: string, id: string) => sheet.match(new RegExp(`\\.lh-${id} \\{[^}]*\\}`))?.[0] ?? "";

describe("letter widths", () => {
  it("every export asks for the true widths, which Chrome on Linux rounds to whole pixels otherwise", () => {
    const document = doc([node("plain", null, ["inside"]), node("inside", "plain", [])], []);
    const own = ".lh__letters { text-rendering: geometricPrecision; line-height: 0; }";
    expect(css(document)).toContain(own);
    expect(exportTailwind(document).files.find((file) => file.path === "tailwind.css")!.content).toContain(own);
    // Only the letters ask: on the block around them it would lift the lines by a pixel there.
    expect(css(document).match(/text-rendering/g)).toHaveLength(1);
    expect(exportReact(document, { format: "react" }).files[0]!.content).not.toContain("textRendering");
  });
});

describe("instance export", () => {
  it("renders instances nested two levels deep, in HTML and React", () => {
    const sheet = css(nested());
    expect(rule(sheet, "inst")).toContain("background-color: rgb(0,0,255)");
    expect(rule(sheet, "inst__b-inst")).toContain("background-color: rgb(0,255,0)");
    expect(rule(sheet, "inst__b-inst__c-inst")).toContain("background-color: rgb(255,0,0)");
    expect(rule(sheet, "inst__b-inst__c-inst")).toContain("left: 10px");
    // The template's own override of the deepest node.
    expect(rule(sheet, "inst__b-inst__c-inst__c-dot")).toContain("background-color: rgb(9,9,9)");
    expect(html(nested())).toMatch(/lh-inst__b-inst__c-inst__c-dot"><\/div><\/div><\/div><\/div>/);
    const react = exportReact(nested(), { format: "react" }).files[0]!.content;
    expect(react).toContain("LHinst__b_inst__c_inst__c_dot = ");
    expect(react).toContain("rgb(9,9,9)");
  });

  it("points a remark about a layer inside a component to the instance on the page and to the component's layer", () => {
    const shape = { boolean: { operation: "union" } } as unknown as Node["surface"];
    const document = nested();
    document.components[2]!.nodes[1]!.surface = shape;
    document.manifest.pages[0]!.nodes.push(node("own", null, [], { surface: shape }));
    document.manifest.pages[0]!.ordered_root_ids.push(parseId("own"));
    for (const result of [exportHtml(document, { format: "html" }), exportReact(document, { format: "react" }), exportTailwind(document)]) {
      const remarks = result.diagnostics.filter((item) => item.ruleId === "SURFACE_BOOLEAN_NOT_EXPORTED");
      expect(remarks.map((item) => [item.nodeId?.value, item.message]).sort()).toEqual([
        ["inst", "Boolean shapes on c-dot cannot be written as CSS and are not part of this export."],
        ["own", "Boolean shapes on own cannot be written as CSS and are not part of this export."],
      ]);
    }
  });

  it("points such a remark there also when the ids have spaces", () => {
    const shape = { boolean: { operation: "union" } } as unknown as Node["surface"];
    const document = doc(
      [instance("Badge copy", null, "Badge", { geometry: box(0, 0, 50, 50) })],
      [component("Badge", [node("Badge root", null, ["Round shape"]), node("Round shape", "Badge root", [], { surface: shape })])],
    );
    const remark = exportHtml(document, { format: "html" }).diagnostics.find((item) => item.ruleId === "SURFACE_BOOLEAN_NOT_EXPORTED")!;
    expect(remark.nodeId?.value).toBe("Badge copy");
    expect(remark.message).toBe("Boolean shapes on Round shape cannot be written as CSS and are not part of this export.");
  });

  it("applies a path override by stable ids over the template's own", () => {
    const sheet = css(nested({ "b-inst/c-inst/c-dot.paint": { solid: { r: 1, g: 2, b: 3, a: 255 } } }));
    expect(rule(sheet, "inst__b-inst__c-inst__c-dot")).toContain("background-color: rgb(1,2,3)");
  });

  it("places a nested instance by its own placement, not its component root's", () => {
    const sheet = css(nested({}, { placement: { x: { kind: "end", offset: 4 }, y: { kind: "start", offset: 6 } } }));
    expect(rule(sheet, "inst__b-inst")).toContain("right: 4px");
    expect(rule(sheet, "inst__b-inst")).toContain("top: 6px");
  });

  it("keeps a nested instance's grid span", () => {
    const document = nested({}, { grid_span: { columns: 2 } });
    document.components[0]!.nodes[0]!.layout = {
      kind: "grid", columns: 3, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
    };
    expect(rule(css(document), "inst__b-inst")).toContain("grid-column: span 2");
  });

  it("stops at a component cycle and says so", () => {
    const document = doc(
      [instance("inst", null, "loop")],
      [component("loop", [node("root", null, ["again"]), instance("again", "root", "loop")])],
    );
    const out = exportHtml(document, { format: "html" });
    expect(out.files[0]!.content).toContain("lh-inst__again");
    expect(out.files[0]!.content).not.toContain("inst__again__");
    expect(out.diagnostics.map((d) => d.ruleId)).toContain("COMPONENT_CYCLE");
    expect(exportReact(document, { format: "react" }).diagnostics.map((d) => d.ruleId)).toContain("COMPONENT_CYCLE");
  });

  it("expands at most 16 levels", () => {
    const components = Array.from({ length: 20 }, (_, i) =>
      component(`k${i}`, [node("r", null, i < 19 ? ["n"] : []), ...(i < 19 ? [instance("n", "r", `k${i + 1}`)] : [])]),
    );
    const out = exportHtml(doc([instance("inst", null, "k0")], components), { format: "html" });
    const deepest = Math.max(...[...out.files[0]!.content.matchAll(/lh-id-(inst(?:__n)*)/g)].map((m) => m[1]!.split("__").length - 1));
    expect(deepest).toBe(16);
    expect(out.diagnostics.map((d) => d.ruleId)).toContain("COMPONENT_CYCLE");
  });

  it("swaps a slot host's fallback for the fill placed on the page", () => {
    const card = component("card", [
      node("root", null, ["host"]),
      node("host", "root", ["fallback"]),
      node("fallback", "host", []),
    ]);
    card.slots = [{ name: "body", node_id: parseId("host"), allowed_kinds: ["rect"] }];
    const inst = instance("inst", null, "card", { children: [parseId("fill")] });
    const out = html(doc([inst, node("fill", "inst", [], { kind: "rect" })], [card]));
    expect(out).toContain("lh-id-fill");
    expect(out).toContain("lh-id-inst__host");
    expect(out).not.toContain("inst__fallback");
  });

  it("draws the content of a slot with an id inside its frame, also in a nested instance", () => {
    const card = component("card", [
      node("root", null, ["host"]),
      node("host", "root", ["fallback"]),
      node("fallback", "host", []),
    ]);
    card.slots = [{ id: "body", name: "body", node_id: parseId("host"), allowed_kinds: ["rect"] }];
    const panel = component("panel", [
      node("panel-root", null, ["held"]),
      instance("held", "panel-root", "card", { children: [parseId("given")] }),
      node("given", "held", [], { kind: "rect" }),
    ]);
    const inst = instance("inst", null, "card", { children: [parseId("fill")] });
    const out = html(doc([inst, node("fill", "inst", [], { kind: "rect" }), instance("outer", null, "panel")], [card, panel]));
    const inside = (outer: string, inner: string) => {
      const at = out.indexOf(`lh-id-${outer}`);
      return out.slice(at, out.indexOf("</div>", at)).includes(`lh-id-${inner}`);
    };
    expect(inside("inst__host", "fill")).toBe(true);
    expect(inside("outer__held__host", "outer__given")).toBe(true);
    expect(out).not.toContain("fallback");
  });

  it("reports overrides that do not apply, on the page instance, at every level", () => {
    const document = nested({ "a-root.paint": "none", "b-inst/gone.paint": "none" });
    const placed = document.components[1]!.nodes[1]!; // c-inst: refused by comp-c's whitelist
    placed.overrides = { "c-root.paint": "none" };
    for (const out of [exportHtml(document, { format: "html" }), exportReact(document, { format: "react" })]) {
      const ignored = out.diagnostics.filter((d) => d.ruleId === "INSTANCE_OVERRIDE_IGNORED");
      expect(ignored.map((d) => [d.nodeId?.value, /change (\S+) on/.exec(d.message)?.[1]])).toEqual([
        ["inst", "a-root.paint"], ["inst", "b-inst/gone.paint"], ["inst", "c-root.paint"],
      ]);
    }
  });

  it("gives an instance its own per-width values over its component root's", () => {
    const document = doc([instance("inst", null, "k", { size_mode: ["fill", "fixed"] })], [component("k", [node("root", null, [], { size_mode: ["fill", "fixed"] })])]);
    const range = parseId("small");
    document.manifest.breakpoints = [{ id: range, name: "Small", min_width: 0, max_width: 600 }] as Document["manifest"]["breakpoints"];
    document.manifest.pages[0]!.nodes[0]!.width_overrides = [{ range_ids: [range], set: { visible: false } }];
    expect(css(document)).toMatch(/@media \(0px <= width < 600px\) \{\n  \.lh-inst \{\n    display: none;/);
  });
});

describe("an instance in a frame that lays out its layers", () => {
  const row = { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
  const width = (template: string, own: string) => {
    const document = doc(
      [node("row", null, ["inst"], { geometry: box(0, 0, 200, 40), layout: row } as Partial<Node>), instance("inst", "row", "k", { geometry: box(0, 0, 40, 40), size_mode: [own, "fixed"] } as Partial<Node>)],
      [component("k", [node("root", null, [], { geometry: box(0, 0, 40, 40), size_mode: [template, "fixed"] } as Partial<Node>)])],
    );
    return /flex: [^;]+/.exec(rule(css(document), "inst"))?.[0];
  };

  it("decides whether it fills, and the component decides the rest", () => {
    expect(width("fixed", "fill")).toBe("flex: 1 1 0px");
    expect(width("hug", "fill")).toBe("flex: 1 1 0px");
    expect(width("fill", "fixed")).toBe("flex: 0 0 auto");
    expect(width("fixed", "hug")).toBe(width("fixed", "fixed"));
  });
});

describe("a radius token", () => {
  const round = { id: parseId("round"), name: "Round", kind: { kind: "radius" }, value: 14, alias: null };
  const bound = { token_bindings: { radius: round.id } } as Partial<Node>;

  it("rounds a layer, a layer with corners of its own and the layers of an instance", () => {
    const own = { surface: { corners: { radii: [1, 2, 3, 4], smooth: 0, proportion_lock: false } } } as Partial<Node>;
    const at = { geometry: box(0, 0, 100, 60) };
    const document = doc(
      [node("plain", null, [], { ...at, ...bound }), node("both", null, [], { ...at, ...own, ...bound }), node("mine", null, [], { ...at, ...own }), instance("use", null, "chip", at)],
      [component("chip", [node("chip-root", null, ["dot"], { ...at, ...bound }), node("dot", "chip-root", [], { ...at, ...bound })])],
    );
    const sheet = css({ ...document, tokens: [round] } as unknown as Document);
    for (const id of ["plain", "both", "use", "use__dot"]) expect(rule(sheet, id), id).toContain("border-radius: 14px 14px 14px 14px");
    expect(rule(sheet, "mine")).toContain("border-radius: 1px 2px 3px 4px");
  });
});

describe("an instance faded by a token", () => {
  const half = { id: parseId("half"), name: "Half", kind: { kind: "number" }, value: 50, alias: null };

  it("is faded once, not once on the layer and once more on its component root", () => {
    const at = { geometry: box(0, 0, 100, 60) };
    const document = doc(
      [instance("use", null, "chip", { ...at, token_bindings: { opacity: half.id } } as Partial<Node>)],
      [component("chip", [node("chip-root", null, [], at)])],
    );
    expect(rule(css({ ...document, tokens: [half] } as unknown as Document), "use")).toContain("opacity: calc(var(--lh-token-half) * 1%);");
  });
});

describe("a swapped nested component (components.properties.2)", () => {
  /** comp-a holds comp-b and may swap it for comp-c; each has a yes/no named "Dot" for its own dot. */
  function swapped(overrides: Record<string, unknown>): Document {
    const dot = (id: string, color: ReturnType<typeof solid>) => node(id, id.replace("dot", "root"), [], { geometry: box(5, 5, 10, 10), paint: color });
    const holder = component("comp-a", [
      node("a-root", null, ["b-inst"], { geometry: box(0, 0, 100, 100) }),
      instance("b-inst", "a-root", "comp-b", { geometry: box(10, 10, 60, 60) }),
    ]);
    const first = component("comp-b", [node("b-root", null, ["b-dot"], { geometry: box(0, 0, 60, 60), paint: solid(0, 255, 0) }), dot("b-dot", solid(1, 2, 3))]);
    const other = component("comp-c", [node("c-root", null, ["c-dot"], { geometry: box(0, 0, 30, 30), paint: solid(255, 0, 0) }), dot("c-dot", solid(4, 5, 6))]);
    holder.properties = [{ id: "mark", name: "Mark", type: "instance", default: "comp-b", targets: ["b-inst.component"] }];
    first.properties = [{ id: "b-shown", name: "Dot", type: "boolean", default: true, targets: ["b-dot.visible"] }];
    other.properties = [{ id: "c-shown", name: "Dot", type: "boolean", default: true, targets: ["c-dot.visible"] }];
    return doc([instance("inst", null, "comp-a", { geometry: box(0, 0, 100, 100), overrides })], [holder, first, other]);
  }

  it("draws the chosen component at its size, with the value moved to its property of the same name", () => {
    const before = css(swapped({ "b-inst/b-shown": false }));
    expect(rule(before, "inst__b-inst")).toContain("background-color: rgb(0,255,0)");
    const document = swapped({ mark: "comp-c", "b-inst/b-shown": false });
    const sheet = css(document);
    expect(rule(sheet, "inst__b-inst")).toContain("background-color: rgb(255,0,0)");
    expect(rule(sheet, "inst__b-inst")).toContain("width: 30px");
    expect(rule(sheet, "inst__b-inst__c-dot")).toContain("display: none");
  });
});
