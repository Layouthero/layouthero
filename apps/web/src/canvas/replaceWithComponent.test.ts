import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { makeNode, textCard, instanceOf } from "./dsUi.fixture.tsx";
import { replaceNeedsConfirm, replaceSummary, replaceWithComponentCommand } from "./replaceWithComponent.ts";

const frame = (id: string, children: Node[] = [], extra: Partial<Node> = {}): Node =>
  makeNode(id, "frame", null, { children: children.map((child) => child.id), geometry: { x: 10, y: 20, width: 200, height: 120, rotation: 0 }, ...extra });
const text = (id: string, parent: string, characters = "Hi"): Node =>
  makeNode(id, "text", parent, { text: { characters, font_size: 14, font_id: "inter-regular-4.0" }, geometry: { x: 5, y: 6, width: 80, height: 20, rotation: 0 } });

function docWith(nodes: Node[], components: Document["components"] = [textCard("badge", "Badge", "New")]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "Main", nodes, ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => n.id) }],
      active_branch: null, revision: 1, artwork_theme: "light",
    },
    tokens: [], components,
  };
}

const apply = (document: Document, built: ReturnType<typeof replaceWithComponentCommand>) => {
  expect(built.ok).toBe(true);
  if (!built.ok) throw new Error(built.message);
  const store = new DocumentStore({ document });
  const result = store.applyBatch(built.batch);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument();
};

describe("replace with a component", () => {
  it("puts an instance in the layer's place, keeping top-left, parent, order and the component's size", () => {
    const label = text("label", "box");
    const document = docWith([frame("first", []), frame("box", [label]), label, frame("last", [])]);
    const built = replaceWithComponentCommand({ document, nodeIds: ["box"], componentId: "badge" });
    const after = apply(document, built);
    const page = after.manifest.pages[0]!;
    expect(page.ordered_root_ids.map((id) => id.value)).toEqual(["first", expect.anything(), "last"]);
    const inst = page.nodes.find((n) => n.kind === "instance" && n.component_ref?.value === "badge")!;
    expect(inst.parent_id).toBeNull();
    expect(inst.geometry.x).toBe(10);
    expect(inst.geometry.y).toBe(20);
    const root = textCard("badge", "Badge", "New").nodes[0]!;
    expect([inst.geometry.width, inst.geometry.height]).toEqual([root.geometry.width, root.geometry.height]);
    expect(page.nodes.some((n) => n.id.value === "box" || n.id.value === "label")).toBe(false);
  });

  it("keeps the place inside a parent and the pins and grid cell", () => {
    const child = makeNode("child", "frame", "parent", { geometry: { x: 30, y: 40, width: 50, height: 30, rotation: 0 } });
    child.placement = { x: { kind: "start", offset: 30 }, y: { kind: "start", offset: 40 } };
    child.grid_span = { columns: 2 };
    const document = docWith([frame("parent", [child]), child]);
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["child"], componentId: "badge" }));
    const inst = after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!;
    expect(inst.parent_id?.value).toBe("parent");
    expect([inst.geometry.x, inst.geometry.y]).toEqual([30, 40]);
    expect(inst.placement).toEqual({ x: { kind: "start", offset: 30 }, y: { kind: "start", offset: 40 } });
    expect(inst.grid_span).toEqual({ columns: 2 });
  });

  it("replaces the content of a slot that takes one layer, and keeps it in the slot", () => {
    const card = textCard("host", "Host", "h");
    card.slots = [{ id: "slot-1", name: "Content", node_id: card.root_node_id, allowed_kinds: ["rect", "instance"], max: 1 }];
    const own = makeNode("own", "rect", "use", {});
    const use = instanceOf("use", "host");
    use.parent_id = null;
    use.children = [own.id];
    const document = docWith([use, own], [card, textCard("badge", "Badge", "New")]);
    const page = apply(document, replaceWithComponentCommand({ document, nodeIds: ["own"], componentId: "badge", confirm: true })).manifest.pages[0]!;
    const inst = page.nodes.find((n) => n.component_ref?.value === "badge")!;
    expect(inst.parent_id?.value).toBe("use");
    expect(page.nodes.find((n) => n.id.value === "use")!.children).toEqual([inst.id]);
    expect(page.nodes.some((n) => n.id.value === "own")).toBe(false);
  });

  it("leaves out a chosen layer inside another chosen one and a locked layer, naming the locked one", () => {
    const label = text("label", "box");
    const document = docWith([frame("box", [label]), label, frame("locked", [], { locked: true })]);
    const built = replaceWithComponentCommand({ document, nodeIds: ["box", "label", "locked"], componentId: "badge" });
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.skipped).toContain("locked");
    const after = apply(document, built);
    expect(after.manifest.pages[0]!.nodes.some((n) => n.id.value === "locked")).toBe(true);
    expect(after.manifest.pages[0]!.nodes.filter((n) => n.kind === "instance")).toHaveLength(1);
  });

  it("refuses when every chosen layer is locked", () => {
    const document = docWith([frame("locked", [], { locked: true })]);
    const built = replaceWithComponentCommand({ document, nodeIds: ["locked"], componentId: "badge" });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.message).toContain("locked");
  });

  it("refuses a cycle when the new component contains the source, through two levels", () => {
    const inner = textCard("inner", "Inner", "i");
    const middle = { ...textCard("middle", "Middle", "m"), nodes: [...textCard("middle", "Middle", "m").nodes, instanceOf("mid-inner", "inner")] };
    const outer = { ...textCard("outer", "Outer", "o"), nodes: [...textCard("outer", "Outer", "o").nodes, instanceOf("out-mid", "middle")] };
    const document = docWith([frame("plain", [])], [inner, middle, outer]);
    // A layer in inner's source becomes an instance of outer, which contains inner through middle.
    const built = replaceWithComponentCommand({ document, nodeIds: ["inner-text"], componentId: "outer", confirm: true });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.message).toContain("Outer");
    // The other way round is fine: a layer in outer's source becomes an instance of inner.
    const allowed = replaceWithComponentCommand({ document, nodeIds: ["outer-text"], componentId: "inner", confirm: true });
    expect(allowed.ok).toBe(true);
    const self = replaceWithComponentCommand({ document, nodeIds: ["inner-text"], componentId: "inner", confirm: true });
    expect(self.ok).toBe(false);
  });

  it("keeps a confidential layer confidential when it becomes an instance", () => {
    const secret = frame("secret", []);
    secret.semantic_role = "confidential";
    const document = docWith([secret]);
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["secret"], componentId: "badge" }));
    expect(after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!.semantic_role).toBe("confidential");
  });

  // The fields of Node, carried or lost, and why.
  it("carries place fields and loses look fields", () => {
    const hidden = frame("hidden", [text("kid", "hidden")], {
      visible: false,
      paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    });
    hidden.width_overrides = [{ range_ids: [parseId("bp-1")], set: { visible: false, placement: null, size: { width: 90 }, size_mode: ["fixed", "hug"] } }]; // makeNode ignores it too.
    hidden.semantic_role = "confidential";
    hidden.visible = false; // makeNode ignores visible in extra.
    hidden.token_bindings = { visible: parseId("show"), fill: parseId("brand") }; // and token_bindings.
    hidden.opacity = 0.5;
    const document = docWith([hidden, text("kid", "hidden")]);
    document.tokens = [
      { id: parseId("show"), name: "show", kind: { kind: "boolean" }, value: true, alias: null } as never,
      { id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: "#112233", alias: null } as never,
    ];
    document.manifest.breakpoints = [{ id: parseId("bp-1"), name: "Phone", min_width: 0, max_width: 600 }];
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["hidden"], componentId: "badge" }));
    const inst = after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!;
    // Carried: hidden, the variable that chooses visibility, the width override, the role.
    expect(inst.visible).toBe(false);
    expect(inst.token_bindings).toEqual({ visible: { value: "show" } });
    // For a range as well only its place: not the width it had there, nor whether it was as tall as its content.
    expect(inst.width_overrides).toEqual([{ range_ids: [{ value: "bp-1" }], set: { visible: false, placement: null } }]);
    expect(inst.semantic_role).toBe("confidential");
    // Lost: the look the component draws itself, the children, the opacity.
    expect(inst.paint).toEqual({ kind: "none" });
    expect(inst.children).toEqual([]);
    expect(inst.opacity).toBeUndefined();
  });

  it("leaves the text sizes of a width range behind", () => {
    const label = text("label", "box");
    label.width_overrides = [
      { range_ids: [parseId("bp-1")], set: { text: { font_size: 9 }, visible: false } },
      { range_ids: [parseId("bp-2")], set: { text: { font_size: 20 } } },
    ];
    const document = docWith([frame("box", [label]), label]);
    document.manifest.breakpoints = [{ id: parseId("bp-1"), name: "Phone", min_width: 0, max_width: 600 }, { id: parseId("bp-2"), name: "Tablet", min_width: 600, max_width: 900 }];
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["label"], componentId: "badge" }));
    const inst = after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!;
    expect(inst.width_overrides).toEqual([{ range_ids: [{ value: "bp-1" }], set: { visible: false } }]);
  });

  it("keeps the cell of a grid, for a range of widths too", () => {
    const old = frame("old", [text("kid", "old")]);
    old.grid_cell = { column: 2, row: 3 };
    old.width_overrides = [{ range_ids: [parseId("bp-1")], set: { grid_cell: { column: 1, row: 1 }, size: { width: 90 } } }];
    const document = docWith([old, text("kid", "old")]);
    document.manifest.breakpoints = [{ id: parseId("bp-1"), name: "Phone", min_width: 0, max_width: 600 }];
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["old"], componentId: "badge" }));
    const inst = after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!;
    expect(inst.grid_cell).toEqual({ column: 2, row: 3 });
    expect(inst.width_overrides).toEqual([{ range_ids: [{ value: "bp-1" }], set: { grid_cell: { column: 1, row: 1 } } }]);
  });

  it("keeps the link, the tag and the name for a screen reader, not the words for the old picture", () => {
    const old = frame("old", [text("kid", "old")]);
    old.element = { tag: "nav" };
    old.accessibility = { label: "Main menu", alt: "A red car", selected: true };
    old.link = { to: "https://example.com/", new_tab: true };
    const document = docWith([old, text("kid", "old")]);
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["old"], componentId: "badge" }));
    const inst = after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!;
    expect(inst.element).toEqual({ tag: "nav" });
    expect(inst.accessibility).toEqual({ label: "Main menu", selected: true });
    expect(inst.link).toEqual({ to: "https://example.com/", new_tab: true });
  });

  it("removes and counts links that lead to the replaced frame", () => {
    const document = docWith([frame("home", []), frame("target", [])]);
    document.manifest.pages[0]!.prototype = {
      links: [
        { id: parseId("go"), source_node_id: parseId("home"), trigger: "click", target_frame_id: parseId("target") } as never,
        { id: parseId("show"), source_node_id: parseId("home"), trigger: "click", target_frame_id: parseId("target"), action: "open_overlay", overlay: { modal: false, position: "center" } } as never,
      ],
    };
    expect(replaceSummary(document, ["target"])).toEqual({ layers: 1, texts: 0, links: 0, incoming: 2 });
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["target"], componentId: "badge" }));
    expect(after.manifest.pages[0]!.prototype?.links ?? []).toEqual([]);
  });

  it("asks first for a layer in a component's definition, and replaces it once confirmed", () => {
    const component = textCard("card", "Card", "Hello");
    const document = docWith([frame("plain", [])], [component, textCard("badge", "Badge", "New")]);
    expect(replaceNeedsConfirm(document, ["card-text"])).toBe(true);
    expect(replaceWithComponentCommand({ document, nodeIds: ["card-text"], componentId: "badge" }).ok).toBe(false);
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["card-text"], componentId: "badge", confirm: true }));
    const card = after.components.find((c) => c.id.value === "card")!;
    expect(card.nodes.some((n) => n.id.value === "card-text")).toBe(false);
    expect(card.nodes.some((n) => n.kind === "instance" && n.component_ref?.value === "badge")).toBe(true);
  });

  it("counts what is lost: texts and prototype links", () => {
    const document = docWith([frame("box", [text("a", "box"), text("b", "box")]), text("a", "box"), text("b", "box")]);
    document.manifest.pages[0]!.prototype = { links: [{ id: parseId("l1"), source_node_id: parseId("box"), trigger: "click", target_frame_id: parseId("box") } as never] };
    expect(replaceSummary(document, ["box"])).toEqual({ layers: 1, texts: 2, links: 1, incoming: 0 });
    // A link to the layer itself is lost: a link's target must be a frame, and the instance is not one.
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["box"], componentId: "badge" }));
    expect(after.manifest.pages[0]!.prototype?.links ?? []).toEqual([]);
    expect(after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!).toBeTruthy();
  });

  it("moves each link once when two chosen layers are linked to and fro, and leaves out a chosen layer inside another", () => {
    const child = text("child", "a");
    const document = docWith([frame("a", [child]), child, frame("b", []), frame("c", [])]);
    document.manifest.pages[0]!.prototype = {
      links: [
        { id: parseId("a-to-b"), source_node_id: parseId("a"), trigger: "click", target_frame_id: parseId("b") } as never,
        { id: parseId("b-to-a"), source_node_id: parseId("b"), trigger: "click", target_frame_id: parseId("a") } as never,
        { id: parseId("a-to-c"), source_node_id: parseId("a"), trigger: "click", target_frame_id: parseId("c") } as never,
        { id: parseId("child-to-c"), source_node_id: parseId("child"), trigger: "click", target_frame_id: parseId("c") } as never,
      ],
    };
    const built = replaceWithComponentCommand({ document, nodeIds: ["a", "child", "b"], componentId: "badge" });
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error(built.message);
    expect(built.skipped).toContain("child");
    const deletes = built.batch.operations.filter((op) => op.kind === "DeletePrototypeLink");
    expect(deletes.map((op) => (op as { id: { value: string } }).id.value).sort()).toEqual(["a-to-b", "a-to-c", "b-to-a", "child-to-c"]);
    const after = apply(document, built);
    const page = after.manifest.pages[0]!;
    const instances = page.nodes.filter((n) => n.kind === "instance");
    expect(instances).toHaveLength(2);
    expect(page.nodes.some((n) => n.id.value === "child")).toBe(false);
    const links = page.prototype?.links ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]!.source_node_id.value).toBe(instances[0]!.id.value);
    expect(links[0]!.target_frame_id.value).toBe("c");
  });

  it("counts a link once when several layers of its page are chosen", () => {
    const document = docWith([frame("a", []), frame("b", []), frame("c", [])]);
    document.manifest.pages[0]!.prototype = {
      links: [
        { id: parseId("a-to-c"), source_node_id: parseId("a"), trigger: "click", target_frame_id: parseId("c") } as never,
        { id: parseId("c-to-b"), source_node_id: parseId("c"), trigger: "click", target_frame_id: parseId("b") } as never,
      ],
    };
    expect(replaceSummary(document, ["a", "b"])).toEqual({ layers: 2, texts: 0, links: 1, incoming: 1 });
  });

  it("a frame that closes an overlay still does as an instance, and a link that changed a layer inside goes", () => {
    const button = { ...frame("button", []), parent_id: parseId("screen") };
    const inner = { ...instanceOf("inner", "badge"), parent_id: parseId("part") };
    const part = makeNode("part", "group", "screen", { children: [inner.id], geometry: { x: 0, y: 200, width: 100, height: 40, rotation: 0 } });
    const document = docWith([frame("screen", [button, part]), button, part, inner]);
    document.manifest.pages[0]!.prototype = {
      links: [
        { id: parseId("closes"), source_node_id: parseId("button"), trigger: "click", target_frame_id: parseId("button"), action: "close_overlay" } as never,
        { id: parseId("changes"), source_node_id: parseId("part"), trigger: "click", target_frame_id: parseId("screen"), action: "set_variant", variant_change: { instance_node_id: parseId("inner"), values: { tone: "calm" } } } as never,
      ],
    };
    const built = replaceWithComponentCommand({ document, nodeIds: ["button", "part"], componentId: "badge" });
    if (!built.ok) throw new Error(built.message);
    const links = apply(document, built).manifest.pages[0]!.prototype?.links ?? [];
    expect(links.map((link) => [link.source_node_id.value, link.action, link.target_frame_id.value])).toEqual([[built.instanceIds[0], "close_overlay", "screen"]]);
  });

  it("swaps an instance as today's swap does", () => {
    const document = docWith([instanceOf("use", "badge")], [textCard("badge", "Badge", "New"), textCard("other", "Other", "O")]);
    const built = replaceWithComponentCommand({ document, nodeIds: ["use"], componentId: "other" });
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.batch.operations).toEqual([{ kind: "SwapInstance", instance_id: { value: "use" }, target_component_id: { value: "other" } }]);
    const after = apply(document, built);
    expect(after.manifest.pages[0]!.nodes[0]!.component_ref?.value).toBe("other");
  });

  it("keeps a private layer private when it becomes an instance", () => {
    const secret = frame("secret", []);
    secret.semantic_role = "private";
    const document = docWith([secret]);
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["secret"], componentId: "badge" }));
    expect(after.manifest.pages[0]!.nodes.find((n) => n.kind === "instance")!.semantic_role).toBe("private");
  });

  it("is one batch, so one undo takes it back", () => {
    const label = text("label", "box");
    const document = docWith([frame("box", [label]), label]);
    const built = replaceWithComponentCommand({ document, nodeIds: ["box"], componentId: "badge" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const store = new DocumentStore({ document });
    expect(store.applyBatch(built.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.some((n) => n.id.value === "box")).toBe(false);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.some((n) => n.id.value === "box")).toBe(true);
  });

  it("points links that led to a layer inside to the instance too, also the replaced layer's own", () => {
    const old = frame("old", [text("kid", "old")]);
    old.link = { to: "node:kid" };
    const from = text("from", null as never);
    from.link = { to: "node:kid" };
    const document = docWith([old, text("kid", "old"), from]);
    const nodes = apply(document, replaceWithComponentCommand({ document, nodeIds: ["old"], componentId: "badge", confirm: true })).manifest.pages[0]!.nodes;
    const inst = nodes.find((node) => node.kind === "instance")!;
    expect(inst.link).toEqual({ to: `node:${inst.id.value}` });
    expect(nodes.find((node) => node.id.value === "from")!.link).toEqual({ to: `node:${inst.id.value}` });
  });

  it("points the links of the site that led to the layer to the instance, wherever they stand, in one undo step", () => {
    const to = (id: string) => ({ to: `node:${id}` });
    const run = (id: string) => ({ characters: "go", font_size: 14, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, link: `node:${id}` }] });
    const card = textCard("card", "Card", "c", {
      overrides_whitelist: ["card-text.link", "card-text.text"],
      variant_axes: [{ name: "tone", values: ["calm", "loud"] }],
      variants: [{ combination: { tone: "calm" }, properties: {} }, { combination: { tone: "loud" }, properties: { "card-text.link": to("box") } }],
    });
    card.nodes[1]!.link = to("box");
    const label = text("label", "box");
    const linked = (item: Node, id: string): Node => ({ ...item, link: to(id) });
    const nodes = [
      linked(frame("box", [label]), "box"), label,
      linked(frame("plain", []), "box"),
      linked(frame("other", []), "plain"),
      makeNode("words", "text", null, { text: run("box") }),
      instanceOf("use", "card", { overrides: { "card-text.link": to("box"), "card-text.text": run("box") } }),
      linked(frame("kept", [], { locked: true }), "box"),
    ];
    const document = docWith(nodes, [textCard("badge", "Badge", "New"), card]);
    const far = makeNode("far", "frame", null);
    far.link = to("box");
    document.manifest.pages.push({ id: parseId("page-2"), name: "Second", nodes: [far], ordered_root_ids: [far.id] });
    const built = replaceWithComponentCommand({ document, nodeIds: ["box"], componentId: "badge" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const store = new DocumentStore({ document });
    const result = store.applyBatch(built.batch);
    if (!result.ok) throw new Error(result.error.message);
    const after = store.getDocument();
    const instance = to(built.instanceIds[0]!);
    const at = (id: string) => after.manifest.pages.flatMap((page) => page.nodes).find((node) => node.id.value === id)!;
    expect(after.manifest.pages[0]!.nodes.find((node) => node.id.value === built.instanceIds[0])!.link).toEqual(instance);
    expect([at("plain").link, at("far").link]).toEqual([instance, instance]);
    expect(at("other").link).toEqual(to("plain"));
    expect(at("words").text!.runs![0]!.link).toBe(instance.to);
    expect(at("use").overrides["card-text.link"]).toEqual(instance);
    expect(at("use").overrides["card-text.text"]).toEqual(run(built.instanceIds[0]!));
    const changed = after.components.find((component) => component.id.value === "card")!;
    expect(changed.nodes[1]!.link).toEqual(instance);
    expect(changed.variants![1]!.properties["card-text.link"]).toEqual(instance);
    // A locked layer is not changed, as nothing locked is by this command.
    expect(at("kept").link).toEqual(to("box"));
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toEqual(document.manifest.pages);
    expect(store.getDocument().components).toEqual(document.components);
  });

  it("replaces several layers at once", () => {
    const document = docWith([frame("a", []), frame("b", [])]);
    const after = apply(document, replaceWithComponentCommand({ document, nodeIds: ["a", "b"], componentId: "badge" }));
    expect(after.manifest.pages[0]!.nodes.filter((n) => n.kind === "instance")).toHaveLength(2);
  });
});

void (0 as unknown as Operation);
