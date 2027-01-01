// 0.3.6 "give back" (C027): PushOverrides. The Rust harness `push_cases.rs` reads the same cases.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  computeRequiredFeatures,
  createLibraryRelease,
  parseId,
  previewPushOverrides,
  type Component,
  type Document,
  type Node,
} from "./index";

interface NodeSpec {
  id: string;
  kind: Node["kind"];
  parent: string | null;
  children: string[];
  text?: { characters: string; font_size: number; font_id: string; runs?: Array<{ start: number; end: number; font_size?: number }>; language?: import("./index").TextLanguage };
  asset_ref?: string | null;
  component_ref?: string | null;
  overrides?: Record<string, unknown>;
  slot?: string;
  icon?: Node["icon"];
  surface?: Node["surface"];
  style?: string;
  token_bindings?: Record<string, string>;
}

interface ComponentSpec {
  id: string;
  name: string;
  root: string;
  nodes: NodeSpec[];
  properties?: Array<{ name: string; type: "text" | "boolean" | "select"; default: boolean | string; targets?: string[] }>;
  variant_axes?: Array<{ name: string; values: string[]; switch_on?: string }>;
  variants?: Array<{ combination: Record<string, string>; properties: Record<string, unknown> }>;
  slots?: Array<{ id: string; name: string; node_id: string; allowed_kinds: Node["kind"][] }>;
  whitelist?: string[];
}

interface Fixture {
  document: {
    tokens: Array<{ id: string; name: string; kind: { kind: "color" | "number" | "boolean" }; value: string | number | boolean; alias: null }>; 
    components: ComponentSpec[];
    sets: Array<{ id: string; name: string; axes: Array<{ name: string; values: string[] }>; members: Array<{ component_id: string; values: string[] }> }>;
    styles: Array<Record<string, unknown>>;
    page: NodeSpec[];
  };
  cases: Array<Record<string, any>>;
}

const fixture = JSON.parse(readFileSync(new URL("./__fixtures__/push-cases.json", import.meta.url), "utf8")) as Fixture;

function makeNode(spec: NodeSpec): Node {
  return {
    id: parseId(spec.id),
    kind: spec.kind,
    name: spec.id,
    parent_id: spec.parent ? parseId(spec.parent) : null,
    children: spec.children.map((child) => parseId(child)),
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: spec.asset_ref ?? null,
    component_ref: spec.component_ref ? parseId(spec.component_ref) : null,
    overrides: spec.overrides ?? {},
    semantic_role: null,
    ...(spec.text ? { text: { ...spec.text } } : {}),
    ...(spec.slot ? { slot: spec.slot } : {}),
    ...(spec.icon ? { icon: structuredClone(spec.icon) } : {}),
    ...(spec.style ? { style: spec.style } : {}),
    ...(spec.token_bindings ? { token_bindings: Object.fromEntries(Object.entries(spec.token_bindings).map(([key, id]) => [key, parseId(id)])) } : {}),
    ...(spec.surface ? { surface: structuredClone(spec.surface) } : {}),
  };
}

/** The shared document, with the components and page layers a case adds. */
function makeDocument(c: Record<string, any> = {}): Document {
  const componentSpecs: ComponentSpec[] = [...fixture.document.components, ...(c.add_components ?? [])];
  const pageSpecs: NodeSpec[] = [...fixture.document.page, ...(c.add_page ?? [])];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc"),
      project_id: parseId("proj"),
      title: "Push",
      created_at: "0",
      updated_at: "0",
      active_branch: null,
      revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: pageSpecs.filter((node) => node.parent === null).map((node) => parseId(node.id)), nodes: pageSpecs.map(makeNode) }],
    },
    tokens: fixture.document.tokens.map((token) => ({ ...token, id: parseId(token.id) }) as Document["tokens"][number]),
    components: componentSpecs.map((spec): Component => ({
      id: parseId(spec.id),
      name: spec.name,
      root_node_id: parseId(spec.root),
      nodes: spec.nodes.map(makeNode),
      overrides_whitelist: spec.whitelist ?? [],
      ...(spec.properties ? { properties: spec.properties } : {}),
      ...(spec.variant_axes ? { variant_axes: spec.variant_axes } : {}),
      ...(spec.variants ? { variants: spec.variants as Component["variants"] } : {}),
      ...(spec.slots ? { slots: spec.slots.map((slot) => ({ ...slot, node_id: parseId(slot.node_id) })) } : {}),
    })),
    component_sets: fixture.document.sets.map((set) => ({
      id: parseId(set.id),
      name: set.name,
      axes: set.axes,
      members: set.members.map((member) => ({ component_id: parseId(member.component_id), values: member.values })),
    })),
    styles: fixture.document.styles.map((style) => ({ ...style, id: parseId(style.id as string) })) as unknown as Document["styles"],
  };
}

function fieldOf(node: Node, field: string): unknown {
  switch (field) {
    case "paint": return node.paint.kind === "solid" ? { r: node.paint.r, g: node.paint.g, b: node.paint.b, a: node.paint.a } : "none";
    case "paint_none": return node.paint.kind === "none";
    case "surface_fills_count": return node.surface?.fills?.length ?? 0;
    case "surface_fills_first_color": {
      const first = node.surface?.fills?.[0];
      return first?.paint.kind === "solid" ? first.paint.color : undefined;
    }
    case "surface_blur_radius": return node.surface?.blur ? (node.surface.blur as { radius?: number }).radius : null;
    case "text_font_size": return node.text?.font_size;
    case "text_characters": return node.text?.characters;
    case "text_language": return node.text?.language ?? null;
    case "style": return node.style ?? null;
    case "opacity": return node.opacity ?? null;
    case "link": return node.link ?? null;
    case "icon": return node.icon?.name ?? null;
    case "bindings": return Object.fromEntries(Object.entries(node.token_bindings ?? {}).flatMap(([key, id]) => (id ? [[key, id.value]] : [])));
    case "asset_ref": return node.asset_ref;
    default: throw new Error(`unknown field ${field}`);
  }
}

function applyCase(c: Record<string, any>) {
  const document = makeDocument(c);
  const page = document.manifest.pages[0]!;
  for (const [id, overrides] of Object.entries<Record<string, unknown>>(c.set_overrides ?? {})) {
    page.nodes.find((node) => node.id.value === id)!.overrides = { ...page.nodes.find((node) => node.id.value === id)!.overrides, ...structuredClone(overrides) };
  }
  const instance = page.nodes.find((node) => node.id.value === c.instance)!;
  instance.overrides = structuredClone(c.overrides ?? {});
  if (c.source_change) {
    const layer = page.nodes.find((node) => node.id.value === c.source_change.layer)!;
    if (c.source_change.field === "paint") {
      const value = c.source_change.value;
      layer.paint = { kind: "solid", r: value.r, g: value.g, b: value.b, a: value.a };
    } else {
      layer.text = { ...layer.text!, [c.source_change.field]: c.source_change.value };
    }
  }
  if (c.pinned) {
    document.library = { pin: "1.0.0", releases: [createLibraryRelease("1.0.0", document.components, null)] };
  } else if (c.pinned_component) {
    document.library = { pin: "1.0.0", releases: [createLibraryRelease("1.0.0", document.components.filter((item) => item.id.value === c.pinned_component), null)] };
  }
  const store = new DocumentStore({ document });
  const result = store.applyBatch({
    expected_revision: 1,
    operations: [{
      kind: "PushOverrides",
      instance_id: parseId(c.instance),
      ...(c.keys !== undefined ? { keys: c.keys } : {}),
      ...(c.confirm !== undefined ? { confirm: c.confirm } : {}),
    }],
  });
  return { store, result };
}

describe("PushOverrides", () => {
  it("pushes and undoes in one step", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    instance.overrides = { "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 } };
    const store = new DocumentStore({ document });
    const pushed = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "PushOverrides", instance_id: parseId("use"), confirm: true }],
    });
    expect(pushed.ok).toBe(true);
    expect((store.getDocument() as Document).components[0]!.nodes.find((node) => node.id.value === "box")!.paint).toEqual({ kind: "solid", r: 10, g: 160, b: 64, a: 255 });
    expect(store.undo({ expected_revision: 2 }).ok).toBe(true);
    expect((store.getDocument() as Document).components[0]!.nodes.find((node) => node.id.value === "box")!.paint).toEqual({ kind: "none" });
    expect((store.getDocument() as Document).manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!.overrides).toEqual({
      "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 },
    });
  });
});

describe("PushOverrides and required_features", () => {
  it("keeps paint.blur listed when a blur value moves into the component", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    instance.overrides = { "box.surface.blur": { kind: "layer", radius: 4 } };
    const before = computeRequiredFeatures(document);
    expect(before).toContain("paint.blur");
    const store = new DocumentStore({ document });
    const result = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "PushOverrides", instance_id: parseId("use"), confirm: true }],
    });
    expect(result.ok).toBe(true);
    expect(computeRequiredFeatures(store.getDocument() as Document)).toContain("paint.blur");
  });

  it("does not add a feature when a plain paint moves", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    instance.overrides = { "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 } };
    const before = computeRequiredFeatures(document);
    const store = new DocumentStore({ document });
    const result = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "PushOverrides", instance_id: parseId("use"), confirm: true }],
    });
    expect(result.ok).toBe(true);
    expect(computeRequiredFeatures(store.getDocument() as Document)).toEqual(before);
  });

  it("redo restores the push", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    instance.overrides = { "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 } };
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: 1, operations: [{ kind: "PushOverrides", instance_id: parseId("use"), confirm: true }] }).ok).toBe(true);
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(store.redo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect((store.getDocument() as Document).components[0]!.nodes.find((node) => node.id.value === "box")!.paint).toEqual({ kind: "solid", r: 10, g: 160, b: 64, a: 255 });
  });
});

describe("previewPushOverrides", () => {
  it("names the values in words, the numbers, and the member of a set", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use-b")!;
    instance.overrides = { "box-b.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 } };
    const preview = previewPushOverrides(document, parseId("use-b"));
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.componentId.value).toBe("card-b");
    expect(preview.memberOf).toEqual({ setName: "Cards", memberName: "Card B" });
    expect(preview.values).toEqual([{ key: "box-b.paint", kind: "layer", layerNames: ["box-b"], suffix: "paint" }]);
    expect(preview.changes).toBe(0);
    expect(preview.keepsOwn).toBe(0);
    expect(preview.kept).toEqual([]);
  });

  it("lists what cannot be pushed and why", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    instance.overrides = {
      "box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 },
      "ghost.paint": { kind: "solid", r: 200, g: 30, b: 30, a: 255 },
    };
    const preview = previewPushOverrides(document, parseId("use"));
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.values.map((value) => value.key)).toEqual(["box.paint"]);
    expect(preview.kept).toEqual([{ key: "ghost.paint", kind: "layer", layerNames: [], suffix: "paint", reason: "no-layer" }]);
  });

  it("names nested paths by walking from the outer component inwards", () => {
    const namedNode = (id: string, name: string, kind: Node["kind"], parent: string | null, children: string[], extra: Partial<Node> = {}): Node => ({
      id: parseId(id),
      kind,
      name,
      parent_id: parent ? parseId(parent) : null,
      children: children.map((child) => parseId(child)),
      visible: true,
      locked: false,
      geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      layout: { kind: "none" },
      size_mode: ["fixed", "fixed"],
      min: [0, 0],
      max: [1000, 1000],
      paint: { kind: "none" },
      asset_ref: null,
      component_ref: null,
      overrides: {},
      semantic_role: null,
      ...extra,
    });
    const chip: Component = {
      id: parseId("chip"),
      name: "Chip",
      root_node_id: parseId("chip-box"),
      nodes: [namedNode("chip-box", "Chip box", "rect", null, [])],
      overrides_whitelist: ["chip-box.paint"],
    };
    const chipAlt: Component = {
      id: parseId("chip-alt"),
      name: "Alt chip",
      root_node_id: parseId("alt-box"),
      nodes: [namedNode("alt-box", "Alt box", "rect", null, [])],
      overrides_whitelist: ["alt-box.paint"],
    };
    const mid: Component = {
      id: parseId("mid"),
      name: "Mid",
      root_node_id: parseId("mid-root"),
      nodes: [
        namedNode("mid-root", "Mid root", "frame", null, ["slot"]),
        namedNode("slot", "Slot", "instance", "mid-root", [], { component_ref: parseId("chip") }),
      ],
      overrides_whitelist: ["slot.paint"],
      properties: [{ id: "pick", name: "Pick", type: "instance", default: "chip", targets: ["slot.component"] }],
    };
    const outer: Component = {
      id: parseId("outer"),
      name: "Outer",
      root_node_id: parseId("outer-root"),
      nodes: [
        namedNode("outer-root", "Outer root", "frame", null, ["inner"]),
        namedNode("inner", "Inner", "instance", "outer-root", [], { component_ref: parseId("mid") }),
      ],
      overrides_whitelist: ["inner.paint"],
    };
    const document: Document = {
      manifest: {
        format_version: 1,
        document_id: parseId("doc"),
        project_id: parseId("proj"),
        title: "Named",
        created_at: "0",
        updated_at: "0",
        active_branch: null,
        revision: 1,
        pages: [{
          id: parseId("page"),
          name: "Page",
          ordered_root_ids: [parseId("use")],
          nodes: [namedNode("use", "Use", "instance", null, [], { component_ref: parseId("outer") })],
        }],
      },
      tokens: [],
      components: [chip, chipAlt, mid, outer],
      component_sets: [],
      styles: [],
    };
    const use = document.manifest.pages[0]!.nodes[0]!;
    const paint = { kind: "solid", r: 10, g: 160, b: 64, a: 255 };
    use.overrides = { "inner/slot/chip-box.paint": paint };
    const oneLevel = previewPushOverrides(document, parseId("use"));
    expect(oneLevel.ok).toBe(true);
    if (oneLevel.ok) {
      expect(oneLevel.values).toEqual([{ key: "inner/slot/chip-box.paint", kind: "layer", layerNames: ["Inner", "Slot", "Chip box"], suffix: "paint" }]);
    }
    use.overrides = { "inner/pick": "chip-alt", "inner/slot/alt-box.paint": paint };
    const swapped = previewPushOverrides(document, parseId("use"));
    expect(swapped.ok).toBe(true);
    if (swapped.ok) {
      expect(swapped.values).toEqual([
        { key: "inner/pick", kind: "property", propertyName: "Pick", layerNames: [], suffix: "" },
        { key: "inner/slot/alt-box.paint", kind: "layer", layerNames: ["Inner", "Slot", "Alt box"], suffix: "paint" },
      ]);
      expect(swapped.kept).toEqual([]);
    }
    use.overrides = { "inner/slot/ghost.paint": paint };
    const unknown = previewPushOverrides(document, parseId("use"));
    expect(unknown).toMatchObject({ ok: false, reason: "nothing-to-push" });
    if (!unknown.ok && unknown.kept) {
      expect(unknown.kept).toEqual([{ key: "inner/slot/ghost.paint", kind: "layer", layerNames: ["Inner", "Slot"], suffix: "paint", reason: "no-layer" }]);
      expect(JSON.stringify(unknown.kept.map(({ key: _key, ...shown }) => shown))).not.toContain("ghost");
    }
  });

  it("refuses a pinned inner component before anything happens", () => {
    const document = makeDocument();
    const instance = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "use")!;
    instance.overrides = { "inner/chip-box.paint": { kind: "solid", r: 10, g: 160, b: 64, a: 255 } };
    document.library = { pin: "1.0.0", releases: [createLibraryRelease("1.0.0", document.components.filter((item) => item.id.value === "chip"), null)] };
    const preview = previewPushOverrides(document, parseId("use"));
    expect(preview).toEqual({ ok: false, reason: "pinned", componentId: parseId("chip"), componentName: "Chip", version: "1.0.0" });
  });
});

describe("PushOverrides (shared cases)", () => {
  for (const c of fixture.cases) {
    it(c.name, () => {
      const { store, result } = applyCase(c);
      const document = store.getDocument() as Document;
      if (c.expect === "refused") {
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(c.error_code);
          if (c.details) {
            expect(result.error.details).toMatchObject(c.details);
          }
        }
      } else {
        expect(result.ok, JSON.stringify(result)).toBe(true);
      }
      for (const check of c.component_checks ?? []) {
        const component = document.components.find((item) => item.id.value === check.component)!;
        if (check.field === "property_default") {
          const property = component.properties?.find((item) => item.name === check.property)!;
          expect(property.default, `${c.name}: property ${check.property}`).toBe(check.expect);
        } else {
          const layer = component.nodes.find((item) => item.id.value === check.layer)!;
          expect(fieldOf(layer, check.field), `${c.name}: ${check.component}.${check.layer}.${check.field}`).toEqual(check.expect);
        }
      }
      for (const check of c.source_checks ?? []) {
        const layer = document.manifest.pages[0]!.nodes.find((item) => item.id.value === check.layer)!;
        expect(fieldOf(layer, check.field), `${c.name}: source ${check.layer}.${check.field}`).toEqual(check.expect);
      }
      const after = document.manifest.pages[0]!.nodes.find((node) => node.id.value === c.instance)!;
      expect(after.overrides, `${c.name}: instance overrides`).toEqual(c.instance_overrides_after ?? {});
      for (const [id, overrides] of Object.entries<Record<string, unknown>>(c.other_overrides_after ?? {})) {
        const other = document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;
        expect(other.overrides, `${c.name}: ${id} overrides`).toEqual(overrides);
      }
    });
  }
});
