// 0.3.0: an icon (0.2.7) whose fields variables set. Its color comes from a color token, its size from a number
// variable and whether it shows from an on/off variable.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  ICONS_FEATURE,
  boundNode,
  computeRequiredFeatures,
  defaultOverrideKeys,
  fromJson,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseClipboardPayload,
  parseId,
  planClipboardPaste,
  resolveInstance,
  resolveNodePaint,
  serializeClipboard,
  serializeClipboardPayload,
  toJson,
  type Component,
  type Document,
  type Node,
  type Operation,
  type TokenBindingProperty,
} from "./index";
import { readFileSync } from "node:fs";

const lucide = lucideSet(JSON.parse(readFileSync(new URL("../data/icons/lucide.json", import.meta.url), "utf8")));
function drawing(name: string) {
  const made = iconDrawingOf(lucide, name);
  if (typeof made === "string") throw new Error(made);
  return made;
}

const RED = { r: 255, g: 0, b: 0, a: 255 };

function frame(id: string, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  };
}
const mark = (parent: string): Node => iconLayer({ drawing: drawing("house"), x: 10, y: 20, size: 24, id: parseId("mark"), parent_id: parseId(parent) });

function makeDoc(nodes: Node[], components: Component[] = [], project = "p"): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId(`${project}-d`), project_id: parseId(project), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  } as unknown as Document;
}

const must = (store: DocumentStore, ...operations: Operation[]): void => {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  if (!result.ok) throw new Error(result.error.message);
};
const variable = (id: string, kind: string, value: unknown): Operation =>
  ({ kind: "CreateToken", token: { id: parseId(id), name: id, kind: { kind }, value, alias: null } }) as unknown as Operation;
const bind = (node: string, property: TokenBindingProperty, token: string): Operation => ({ kind: "BindToken", node_id: parseId(node), property, token_id: parseId(token) });
const VARIABLES: Operation[] = [variable("ink", "color", RED), variable("size", "number", 48), variable("shown", "boolean", true)];
const bindAll = [bind("mark", "fill", "ink"), bind("mark", "width", "size"), bind("mark", "height", "size"), bind("mark", "visible", "shown")];
const bound = (node: Node) => Object.fromEntries(Object.entries(node.token_bindings ?? {}).map(([key, id]) => [key, (id as { value: string }).value]));
const ALL = { fill: "ink", width: "size", height: "size", visible: "shown" };

/** A page with one icon that all the variables reach. */
function onPage(): DocumentStore {
  const store = new DocumentStore({ document: makeDoc([frame("root", ["mark"]), mark("root")]) });
  must(store, ...VARIABLES, ...bindAll);
  return store;
}
const layer = (document: Document, id: string): Node => document.manifest.pages[0]!.nodes.find((node) => node.id.value === id)!;

/** The same icon inside a component, and one copy of it on the page. */
function inComponent(): DocumentStore {
  const nodes = [frame("c-root", ["mark"], { geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 } }), mark("c-root")];
  const component: Component = { id: parseId("button"), name: "Button", root_node_id: parseId("c-root"), nodes, overrides_whitelist: defaultOverrideKeys(nodes, "c-root") };
  const use: Node = { ...frame("use", []), kind: "instance", parent_id: parseId("root"), component_ref: parseId("button") };
  const store = new DocumentStore({ document: makeDoc([frame("root", ["use"]), use], [component]) });
  must(store, ...VARIABLES, ...bindAll);
  return store;
}
const placed = (document: Document): Node =>
  resolveInstance(document, layer(document, "use"), "light").resolved_nodes.find((item) => item.node.id.value === "mark")!.node;

describe("an icon that variables set", () => {
  it("shows what they give and keeps its own values, through a save", () => {
    const document = fromJson(toJson(onPage().getDocument()));
    const icon = layer(document, "mark");
    expect(bound(icon)).toEqual(ALL);
    expect(icon.geometry.width).toBe(24);
    expect(boundNode(document, icon, "light").geometry).toMatchObject({ width: 48, height: 48 });
    expect(resolveNodePaint(document, icon, "light")).toMatchObject({ kind: "solid", ...RED });
    expect(computeRequiredFeatures(document)).toEqual(expect.arrayContaining([ICONS_FEATURE, "tokens.bindings.2", "tokens.types.1"]));
  });

  it("keeps them through a swap, and a new color lets go of the color only", () => {
    const store = onPage();
    must(store, { kind: "SwapIcon", id: parseId("mark"), drawing: drawing("bell") });
    expect(bound(layer(store.getDocument(), "mark"))).toEqual(ALL);
    must(store, { kind: "SetIconStyle", id: parseId("mark"), style: { color: { r: 1, g: 2, b: 3, a: 255 } } });
    const { fill: _fill, ...sizes } = ALL;
    expect(bound(layer(store.getDocument(), "mark"))).toEqual(sizes);
  });

  it("takes all of it to another project", () => {
    const source = onPage().getDocument();
    // The text is what a version without icons reads; this version reads the icon back out of it.
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source, "pg", ["mark"])));
    if (!parsed.ok) throw new Error(parsed.message);
    const target = new DocumentStore({ document: makeDoc([], [], "elsewhere") });
    const plan = planClipboardPaste({ document: target.getDocument(), pageId: "pg", payload: parsed.payload });
    if (!plan.ok) throw new Error(plan.message);
    must(target, ...plan.operations);
    const document = target.getDocument();
    const copy = document.manifest.pages[0]!.nodes[0]!;
    expect(document.tokens.map((token) => [token.name, token.kind.kind]).sort()).toEqual([["ink", "color"], ["shown", "boolean"], ["size", "number"]]);
    expect(Object.keys(bound(copy)).sort()).toEqual(Object.keys(ALL).sort());
    expect(copy.icon?.name).toBe("house");
    expect(copy.surface).toEqual(layer(source, "mark").surface);
    expect(boundNode(document, copy, "light").geometry.width).toBe(48);
    expect(resolveNodePaint(document, copy, "light")).toMatchObject({ kind: "solid", ...RED });
  });

  it("in a component: an instance swaps the icon and the variables still set it", () => {
    const store = inComponent();
    must(store, { kind: "SetOverride", instance_id: parseId("use"), key: "mark.icon", value: drawing("bell") });
    const document = fromJson(toJson(store.getDocument()));
    const icon = placed(document);
    expect(icon.icon?.name).toBe("bell");
    expect(bound(icon)).toEqual(ALL);
    expect(boundNode(document, icon, "light").geometry.width).toBe(48);
    expect(resolveNodePaint(document, icon, "light")).toMatchObject({ kind: "solid", ...RED });
    // A value of the variable reaches the swapped icon.
    must(store, { kind: "UpdateToken", id: parseId("size"), patch: { value: 32 } } as unknown as Operation);
    expect(boundNode(store.getDocument(), placed(store.getDocument()), "light").geometry.width).toBe(32);
  });
});

describe("an instance that sets an icon and variables, pasted into another project", () => {
  /** The copy of `inComponent()` swaps the icon and takes another number variable for its width. */
  function source(): Document {
    const store = inComponent();
    must(
      store,
      variable("narrow", "number", 16),
      // The variables were bound after the component was made, so the change they allow is named here.
      { kind: "UpdateComponent", id: parseId("button"), patch: { overrides_whitelist: [...store.getDocument().components[0]!.overrides_whitelist, "mark.token_bindings.width"] } },
      { kind: "SetOverride", instance_id: parseId("use"), key: "mark.icon", value: drawing("bell") },
      { kind: "SetOverride", instance_id: parseId("use"), key: "mark.token_bindings.width", value: { token_id: "narrow" } },
    );
    return store.getDocument();
  }

  /** A project that has a different variable under the id of one of the source's. */
  function target(): Document {
    const store = new DocumentStore({ document: makeDoc([], [], "elsewhere") });
    must(store, { kind: "CreateToken", token: { id: parseId("size"), name: "other", kind: { kind: "number" }, value: 5, alias: null } } as unknown as Operation);
    return store.getDocument();
  }

  function paste(into: Document): { document: Document; pasted: Node } {
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source(), "pg", ["use"])));
    if (!parsed.ok) throw new Error(parsed.message);
    const components = Object.fromEntries(parsed.payload.components.map((component) => [component.id.value, "use-existing" as const]));
    const plan = planClipboardPaste({ document: into, pageId: "pg", payload: parsed.payload, componentChoices: components });
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document: into });
    must(store, ...plan.operations);
    const document = store.getDocument();
    return { document, pasted: document.manifest.pages[0]!.nodes.find((node) => node.id.value === plan.root_ids[0]!.value)! };
  }

  /** The icon as the pasted instance shows it, with its variables written by name. */
  function seen({ document, pasted }: { document: Document; pasted: Node }) {
    const resolved = resolveInstance(document, pasted, "light");
    const icon = resolved.resolved_nodes.find((item) => item.node.icon)!.node;
    const name = (id: string) => document.tokens.find((token) => token.id.value === id)!.name;
    return {
      complaints: resolved.diagnostics.map((item) => item.message),
      icon: icon.icon!.name,
      width: boundNode(document, icon, "light").geometry.width,
      variables: Object.fromEntries(Object.entries(bound(icon)).map(([key, id]) => [key, name(id)])),
    };
  }
  const expected = { complaints: [], icon: "bell", width: 16, variables: { fill: "ink", width: "narrow", height: "size (copy)", visible: "shown" } };

  it("keeps both on a first paste and again with the component that is there, through the new variable ids", () => {
    const first = paste(target());
    expect(seen(first)).toEqual(expected);
    // The number of the source came as a copy under a new id, and the project's own variable is as it was.
    expect(first.document.tokens.find((token) => token.id.value === "size")!.name).toBe("other");
    const again = paste(first.document);
    expect(again.document.components).toHaveLength(1);
    expect(seen(again)).toEqual(expected);
  });
});
