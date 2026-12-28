// V5-F10 (0.3.4): combining components into a set and changing it, as the commands the editor sends.
import { describe, expect, it } from "vitest";
import {
  componentLayersFromSource,
  componentLayerChanges,
  componentSource,
  DocumentStore,
  FORMAT_VERSION,
  matchLayer,
  parseId,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import { createComponentFromNodeCommand, createInstanceCommand } from "./componentCommand.ts";
import {
  addVariant,
  combineOperations,
  combineProblems,
  gridMoves,
  instanceSetState,
  nameParts,
  proposeCombine,
  assignLook,
  commonRole,
  guessStates,
  initialRole,
  renameValue,
  roleKeptBy,
  roleOperations,
  separateLayers,
  setAxisStates,
  setMemberValues,
  switchAxis,
  takeOutOfSet,
  variantLayers,
  VARIANT_GAP,
} from "./variantSetEdits.ts";
import { variantGridLabels } from "./VariantGridLabels.tsx";

const layer = (id: string, kind: Node["kind"], name: string, parent: string | null, children: string[], x: number, y: number, width = 100): Node => ({
  id: parseId(id), kind, name, parent_id: parent === null ? null : parseId(parent), children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x, y, width, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...(kind === "text" ? { text: { characters: "Buy", font_id: "inter-regular-4.0", font_size: 14 } } : {}),
});

const BUTTONS = ["Button/Dark/Default", "Button / Dark / Hover", "Button/Light/Default"];

/** Three buttons on a page, each made into a component, and one rectangle that is no button. */
function project(names: readonly string[] = BUTTONS): { store: DocumentStore; ids: string[]; read: () => Document; run: (operations: Operation[]) => void } {
  const nodes = names.flatMap((name, at) => [
    layer(`b${at}`, "frame", name, null, [`t${at}`], 0, at * 60, 100 + at * 10),
    layer(`t${at}`, "text", "Label", `b${at}`, [], 10, 10, 60),
  ]);
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("project"), title: "Sets",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("page"), name: "Page 1",
        nodes: [...nodes, layer("other", "rect", "Other", null, [], 400, 0)],
        ordered_root_ids: [...names.map((_, at) => parseId(`b${at}`)), parseId("other")],
      }],
    },
    tokens: [],
    components: [],
  };
  const store = new DocumentStore({ document });
  const read = () => store.getDocument();
  const run = (operations: Operation[]) => {
    const applied = store.applyBatch({ expected_revision: read().manifest.revision, operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
  };
  const ids = names.map((name, at) => {
    const built = createComponentFromNodeCommand({ document: read(), pageId: "page", sourceNodeId: `b${at}`, name });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    return built.componentId!;
  });
  return { store, ids, read, run };
}

const axisName = (position: number) => `Property ${position}`;
const places = (document: Document) => Object.fromEntries(document.manifest.pages[0]!.nodes.filter((node) => !node.parent_id).map((node) => [node.name, [node.geometry.x, node.geometry.y]]));

describe("combining components from their names", () => {
  it("reads the set and its values from names with slashes, spaces around them not counting", () => {
    expect(nameParts(" Button / Dark/ Hover ")).toEqual(["Button", "Dark", "Hover"]);
    const { read } = project();
    const draft = proposeCombine(read().components, axisName);
    expect(draft.name).toBe("Button");
    expect(draft.axes).toEqual(["Property 1", "Property 2"]);
    expect(draft.rows.map((row) => row.values)).toEqual([["Dark", "Default"], ["Dark", "Hover"], ["Light", "Default"]]);
    expect(combineProblems(read(), draft)).toEqual([]);
  });

  it("says what is in the way before anything happens: a missing value and two of the same", () => {
    const { read } = project(["Button/Dark", "Button/Dark/Hover", "Button/Dark"]);
    const draft = proposeCombine(read().components, axisName);
    expect(combineProblems(read(), draft)).toEqual([{ kind: "value", row: 0, axis: 1 }, { kind: "value", row: 2, axis: 1 }]);
    for (const row of [0, 2]) draft.rows[row]!.values[1] = "Rest";
    expect(combineProblems(read(), draft)).toEqual([{ kind: "same", first: "Button/Dark", second: "Button/Dark" }]);
    draft.rows[2]!.values[1] = "Pressed";
    draft.axes = ["State", "State"];
    expect(combineProblems(read(), draft)).toEqual([{ kind: "axisTwice", name: "State" }]);
  });

  it("says a clash with a variant rule and the limit of layers in words the interface has", () => {
    const { read } = project(["Button/Dark", "Button/Light"]);
    const document = structuredClone(read());
    const [first] = document.components;
    first!.variant_axes = [{ name: "Theme", values: ["a"], default_value: "a" }];
    const draft = proposeCombine(document.components, axisName);
    draft.axes = ["Theme"];
    expect(combineProblems(document, draft)).toEqual([{ kind: "ruleAxis", component: "Button/Dark", axis: "Theme" }]);
    first!.variant_axes = [];
    first!.nodes = Array.from({ length: 4_001 }, () => first!.nodes[0]!);
    expect(combineProblems(document, draft)).toEqual([{ kind: "layers", max: 4_000 }]);
  });

  it("keeps first parts that differ as values", () => {
    const { read } = project(["Primary", "Secondary"]);
    const draft = proposeCombine(read().components, axisName);
    expect([draft.name, draft.rows.map((row) => row.values)]).toEqual(["Primary", [["Primary"], ["Secondary"]]]);
  });

  it("makes the set and puts the frames side by side in one step, without covering anything", () => {
    const { store, read, run } = project();
    const before = structuredClone(read());
    const draft = proposeCombine(read().components, axisName);
    draft.axes = ["Theme", "State"];
    const moves = gridMoves(read(), combineOperations(read(), draft, true).set);
    expect([moves.frames, moves.pages, moves.stay]).toEqual([2, ["Page 1"], 0]);
    run(combineOperations(read(), draft, true).operations);
    const [set] = read().component_sets!;
    expect(set!.axes).toEqual([{ name: "Theme", values: ["Dark", "Light"] }, { name: "State", values: ["Default", "Hover"] }]);
    // Default and Hover across, Dark above Light; the widest of a column sets its width.
    expect(places(read())).toEqual({ "Button/Dark/Default": [0, 0], "Button / Dark / Hover": [120 + VARIANT_GAP, 0], "Button/Light/Default": [0, 40 + VARIANT_GAP], Other: [400, 0] });
    expect(read().components).toEqual(before.components);
    expect(store.undo({}).ok).toBe(true);
    expect(read().component_sets).toBeUndefined();
    expect(places(read())).toEqual(places(before));
  });

  it("puts the grid right of other content when it would cover it, and leaves the frames on request", () => {
    const { read, run } = project(["A/1", "A/2"]);
    const draft = proposeCombine(read().components, axisName);
    run([{ kind: "UpdateNode", id: parseId("other"), patch: { geometry: { x: 130, y: 0, width: 100, height: 40, rotation: 0 } } }]);
    expect(combineOperations(read(), draft, false).operations.map((operation) => operation.kind)).toEqual(["CreateComponentSet"]);
    run(combineOperations(read(), draft, true).operations);
    expect(places(read())).toEqual({ "A/1": [310, 0], "A/2": [310 + 100 + VARIANT_GAP, 0], Other: [130, 0] });
  });
});

describe("changing a set", () => {
  function combined() {
    const made = project();
    const draft = proposeCombine(made.read().components, axisName);
    draft.axes = ["Theme", "State"];
    made.run(combineOperations(made.read(), draft, true).operations);
    const set = () => made.read().component_sets![0]!;
    return { ...made, set };
  }

  it("renames a value everywhere and keeps a switch", () => {
    const { read, run, set } = combined();
    run([switchAxis(set(), 1, "Hover")]);
    run([renameValue(set(), 1, "Hover", "Over")]);
    expect(set().axes[1]).toEqual({ name: "State", values: ["Default", "Over"], switch_on: "Over" });
    expect(set().members.map((member) => member.values[1])).toEqual(["Default", "Over", "Default"]);
    expect(read().components).toHaveLength(3);
  });

  it("renames a value in the states of its axis too", () => {
    const { run, set } = combined();
    const withStates = { ...set(), axes: set().axes.map((axis, at) => (at === 1 ? { ...axis, states: { hover: "Hover" } } : axis)) };
    run([{ kind: "UpdateComponentSet", id: withStates.id, patch: { axes: withStates.axes } } as never]);
    run([renameValue(set(), 1, "Hover", "Over")]);
    expect(set().axes[1]).toEqual({ name: "State", values: ["Default", "Over"], states: { hover: "Over" } });
  });

  it("drops a value that no variant has any more, and the set with its last variant", () => {
    const { ids, run, set, read } = combined();
    run([setMemberValues(set(), ids[1]!, ["Light", "Hover"])]);
    expect(set().axes[0]!.values).toEqual(["Dark", "Light"]);
    run([takeOutOfSet(set(), ids[1]!)]);
    expect(set().axes[1]!.values).toEqual(["Default"]);
    run([takeOutOfSet(set(), ids[0]!)]);
    run([takeOutOfSet(set(), ids[2]!)]);
    expect(read().component_sets).toBeUndefined();
    expect(read().components).toHaveLength(3);
  });

  it("adds a variant as a copy with a frame of its own, which is its source", () => {
    const { ids, run, set, read } = combined();
    const added = addVariant(read(), set(), ids[1]!, ["Light", "Hover"])!;
    run(added.operations);
    expect(set().members.map((member) => member.values)).toContainEqual(["Light", "Hover"]);
    const copy = read().components.find((component) => component.id.value === added.componentId)!;
    expect(copy.name).toBe("Button/Light/Hover");
    const source = componentSource(read(), copy)!;
    expect(source.root.id.value).toBe(added.rootId);
    // The free cell of the grid: under "Hover", beside "Light".
    expect([source.root.geometry.x, source.root.geometry.y]).toEqual([120 + VARIANT_GAP, 40 + VARIANT_GAP]);
    expect(componentLayerChanges(copy, componentLayersFromSource(copy, source))).toEqual({ added: [], changed: [], removed: [] });
  });

  it("puts the frame of a further variant in its column and row, so the set keeps its names", () => {
    const { ids, run, set, read } = combined();
    const page = () => read().manifest.pages[0]!;
    const labels = () => variantGridLabels(read(), page(), { x: 0, y: 0, zoom: 2 }, (id) => page().nodes.find((node) => node.id.value === id)?.geometry ?? null);
    const at = (values: string[]) => {
      const added = addVariant(read(), set(), ids[0]!, values)!;
      run(added.operations);
      expect(labels()).not.toEqual([]);
      const root = page().nodes.find((node) => node.id.value === added.rootId)!;
      return [root.geometry.x, root.geometry.y];
    };
    // A value that is new on the last axis: its column would cover the rectangle at 400, so it goes right of that.
    expect(at(["Light", "Hover"])).toEqual([168, 88]);
    expect(at(["Dark", "Pressed"])).toEqual([500 + VARIANT_GAP, 0]);
    // A value that is new on an earlier axis: a further row under the grid.
    expect(at(["Sepia", "Default"])).toEqual([0, 128 + VARIANT_GAP]);
  });

  it("names the variants an edit of a layer in every variant does not reach, and selects no locked or hidden layer", () => {
    const { read, run } = combined();
    expect(variantLayers(read(), "page", "t0")).toMatchObject({ ids: ["t0", "t1", "t2"], found: 3, total: 3, notes: [] });
    run([{ kind: "UpdateNode", id: parseId("t1"), patch: { name: "Caption" } }]);
    run([{ kind: "UpdateNode", id: parseId("t2"), patch: { locked: true } }]);
    expect(variantLayers(read(), "page", "t0")).toMatchObject({
      ids: ["t0"], found: 2, total: 3,
      notes: [{ why: "missing", names: ["Dark / Hover"] }, { why: "locked", names: ["Light / Default"] }],
    });
    run([{ kind: "UpdateNode", id: parseId("t2"), patch: { locked: false } }]);
    run([{ kind: "UpdateNode", id: parseId("t2"), patch: { visible: false } }]);
    run([{ kind: "UpdateNode", id: parseId("t1"), patch: { name: "Label", semantic_role: "private" } }]);
    expect(variantLayers(read(), "page", "t0")).toMatchObject({
      ids: ["t0", "t1"], found: 3,
      notes: [{ why: "hidden", names: ["Light / Default"] }, { why: "private", names: ["Dark / Hover"] }],
    });
  });

  it("keeps the source frames of other pages among what can be updated, and says where they are", () => {
    const { read } = combined();
    const document = structuredClone(read());
    const [first] = document.manifest.pages;
    const moved = first!.nodes.filter((node) => ["b1", "t1"].includes(node.id.value));
    first!.nodes = first!.nodes.filter((node) => !moved.includes(node));
    first!.ordered_root_ids = first!.ordered_root_ids.filter((id) => id.value !== "b1");
    first!.nodes = first!.nodes.filter((node) => !["b2", "t2"].includes(node.id.value));
    first!.ordered_root_ids = first!.ordered_root_ids.filter((id) => id.value !== "b2");
    document.manifest.pages.push({ id: parseId("second"), name: "Page 2", nodes: moved, ordered_root_ids: [parseId("b1")] });
    const found = variantLayers(document, "page", "t0")!;
    expect(found).toMatchObject({ ids: ["t0"], found: 1, total: 3, notes: [{ why: "elsewhere", names: ["Dark / Hover"] }, { why: "noFrame", names: ["Light / Default"] }] });
    expect(found.sources.map((source) => [source.pageId, source.rootId])).toEqual([["page", "b0"], ["second", "b1"]]);
  });

  it("names the columns and rows of the grid, and nothing once the frames are out of order", () => {
    const { read, run } = combined();
    const page = () => read().manifest.pages[0]!;
    const box = (id: string) => page().nodes.find((node) => node.id.value === id)?.geometry ?? null;
    const labels = (zoom = 2) => variantGridLabels(read(), page(), { x: 0, y: 0, zoom }, box).map((label) => [label.side, label.text]);
    expect(labels()).toEqual([["column", "State: Default"], ["column", "State: Hover"], ["row", "Theme: Dark"], ["row", "Theme: Light"]]);
    // A row 40 points high on the screen has no room for both words: the value stands alone, and nothing is cut.
    expect(labels(1)).toEqual([["column", "State: Default"], ["column", "State: Hover"], ["row", "Dark"], ["row", "Light"]]);
    // A short word still fits a lower row; a row too low for it has none.
    expect(labels(0.9)).toEqual([["column", "State: Default"], ["column", "State: Hover"], ["row", "Dark"], ["row", "Light"]]);
    expect(labels(0.5).filter(([side]) => side === "row")).toEqual([]);
    run([{ kind: "UpdateNode", id: parseId("b2"), patch: { geometry: { x: 700, y: 500, width: 120, height: 40, rotation: 0 } } }]);
    expect(labels()).toEqual([]);
  });

  it("says what an instance can switch to, which variant stands in, and what waits", () => {
    const { ids, run, set, read } = combined();
    const built = createInstanceCommand({ document: read(), pageId: "page", componentId: ids[1]! });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    const instance = () => read().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!;
    const state = instanceSetState(read(), instance())!;
    expect(state.axes.map((axis) => [axis.name, axis.value])).toEqual([["Theme", "Dark"], ["State", "Hover"]]);
    expect(state.axes[0]!.choices).toEqual([{ value: "Dark", standsIn: null }, { value: "Light", standsIn: ["Light", "Default"] }]);
    expect(state.resting).toEqual([]);
    expect(set().members).toHaveLength(3);
  });
});

describe("control states of an axis", () => {
  const setWith = (values: string[], states?: Record<string, string>) => ({
    id: parseId("buttons"),
    name: "Button",
    axes: [{ name: "State", values, ...(states ? { states } : {}) }],
    members: values.map((value, at) => ({ component_id: parseId(`v${at}`), values: [value] })),
  });
  const component = (id: string, role: string | null = null, child = false): Component => ({
    id: parseId(id),
    name: id,
    root_node_id: parseId(`${id}-root`),
    nodes: [
      layer(`${id}-root`, "frame", id, null, child ? [`${id}-label`] : [], 0, 0),
      ...(child ? [layer(`${id}-label`, "text", "Label", `${id}-root`, [], 0, 0)] : []),
    ].map((node) => (node.id.value === `${id}-root` ? { ...node, semantic_role: role } : node)),
    overrides_whitelist: [],
  });
  const docOf = (components: Component[]) => ({ components } as Document);

  it("guesses looks by name, in English and Polish, and never on the rest value", () => {
    expect(guessStates({ name: "State", values: ["Default", "Hover", "Focus", "Down", "Off"] }, "Default"))
      .toEqual({ hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" });
    expect(guessStates({ name: "Stan", values: ["Spoczynek", "Najazd", "Fokus", "Wciśnięty", "Wyłączony"] }, "Spoczynek"))
      .toEqual({ hover: "Najazd", focus: "Fokus", pressed: "Wciśnięty", disabled: "Wyłączony" });
    expect(guessStates({ name: "State", values: ["Default", "Active", "Selected"] }, "Default")).toEqual({ pressed: "Active" });
    expect(guessStates({ name: "State", values: ["Hover", "Focus"] }, "Hover")).toEqual({ focus: "Focus" });
    expect(guessStates({ name: "State", values: ["Default", "Calm"] }, "Default")).toEqual({});
  });

  it("turning an axis on writes the states and the role of every member in one batch", () => {
    const set = setWith(["Default", "Hover", "Off"]);
    const document = docOf([component("v0"), component("v1", "private"), component("v2")]);
    const operations = setAxisStates(document, set, 0, { hover: "Hover", disabled: "Off" }, "button");
    expect(operations).toEqual([
      { kind: "UpdateComponentSet", id: parseId("buttons"), patch: { axes: [{ name: "State", values: ["Default", "Hover", "Off"], states: { hover: "Hover", disabled: "Off" } }] } },
      { kind: "UpdateNode", id: parseId("v0-root"), patch: { semantic_role: "button" } },
      { kind: "UpdateNode", id: parseId("v2-root"), patch: { semantic_role: "button" } },
    ]);
  });

  it("turning an axis off leaves the states out and touches no role", () => {
    const set = setWith(["Default", "Hover"], { hover: "Hover" });
    const operations = setAxisStates(docOf([component("v0")]), set, 0, null);
    expect(operations).toEqual([
      { kind: "UpdateComponentSet", id: parseId("buttons"), patch: { axes: [{ name: "State", values: ["Default", "Hover"], states: {} }] } },
    ]);
  });

  it("taking a look moves it, and taking it off leaves the value without one", () => {
    const set = setWith(["Default", "Hover", "Focus"], { hover: "Hover", focus: "Focus" });
    expect(assignLook(set, 0, "Focus", "hover")).toEqual(
      { kind: "UpdateComponentSet", id: parseId("buttons"), patch: { axes: [{ name: "State", values: ["Default", "Hover", "Focus"], states: { hover: "Focus" } }] } },
    );
    expect(assignLook(set, 0, "Hover", null)).toEqual(
      { kind: "UpdateComponentSet", id: parseId("buttons"), patch: { axes: [{ name: "State", values: ["Default", "Hover", "Focus"], states: { focus: "Focus" } }] } },
    );
  });

  it("says which members keep their own role", () => {
    const set = setWith(["Default", "Hover"]);
    const document = docOf([component("v0", "private"), component("v1", "confidential")]);
    expect(roleKeptBy(set, document)).toEqual({ private: 1, confidential: 1, total: 2 });
    expect(commonRole(set, document)).toBeNull();
  });

  it("keeps a role the roots already share, says Button when none has one, and writes nothing else", () => {
    const set = setWith(["Default", "Hover", "Off"]);
    expect(initialRole(set, docOf([component("v0", "link"), component("v1", "link"), component("v2", "link")]))).toBe("link");
    expect(initialRole(set, docOf([component("v0", "button"), component("v1", "button"), component("v2", "button")]))).toBe("button");
    expect(initialRole(set, docOf([component("v0"), component("v1"), component("v2")]))).toBe("button");
    expect(initialRole(set, docOf([component("v0", "button"), component("v1", "link"), component("v2")]))).toBeUndefined();
    expect(initialRole(set, docOf([component("v0", "tab"), component("v1", "tab"), component("v2", "tab")]))).toBeUndefined();
    expect(initialRole(set, docOf([component("v0", "private"), component("v1", "private"), component("v2", "private")]))).toBeUndefined();
    expect(initialRole(set, docOf([component("v0", "link"), component("v1", "private"), component("v2", "link")]))).toBe("link");
  });

  it("sends no role operations when every member has the role or keeps its own", () => {
    const set = setWith(["Default", "Hover"]);
    expect(roleOperations(docOf([component("v0", "button"), component("v1", "private")]), set, "button")).toEqual([]);
    expect(roleOperations(docOf([component("v0", "private"), component("v1", "confidential")]), set, "button")).toEqual([]);
  });

  it("lists layers a state member has that match none at rest", () => {
    const rest = component("rest", null, true);
    const hover = component("hover", null, true);
    hover.nodes.push(layer("hover-badge", "text", "Badge", "hover-root", [], 0, 0));
    hover.nodes[0]!.children.push(parseId("hover-badge"));
    expect(separateLayers(rest, hover)).toEqual([{ id: "hover-badge", path: "Badge (text)" }]);
    expect(separateLayers(rest, rest)).toEqual([]);
  });

  it("matches 800-layer variants in one walk, the same as layer by layer, under 50 ms", () => {
    const big = (id: string, extras: number): Component => {
      const nodes: Node[] = [layer(`${id}-root`, "frame", id, null, Array.from({ length: 20 }, (_, at) => `${id}-g${at}`), 0, 0)];
      for (let group = 0; group < 20; group++) {
        nodes.push(layer(`${id}-g${group}`, "frame", `Group ${group}`, `${id}-root`, Array.from({ length: 40 }, (_, at) => `${id}-g${group}-l${at}`), 0, 0));
        for (let leaf = 0; leaf < 40; leaf++) nodes.push(layer(`${id}-g${group}-l${leaf}`, "text", `Leaf ${group}/${leaf}`, `${id}-g${group}`, [], 0, 0));
      }
      for (let extra = 0; extra < extras; extra++) {
        nodes.push(layer(`${id}-extra${extra}`, "text", `Extra ${extra}`, `${id}-root`, [], 0, 0));
        nodes[0]!.children.push(parseId(`${id}-extra${extra}`));
      }
      return { id: parseId(id), name: id, root_node_id: parseId(`${id}-root`), nodes, overrides_whitelist: [] };
    };
    const rest = big("rest", 0);
    const states = [big("hover", 1), big("focus", 2), big("pressed", 3), big("disabled", 4)];
    const reference = (state: Component) =>
      state.nodes.flatMap((node) =>
        node.id.value === state.root_node_id.value || matchLayer(state, node.id.value, rest) !== null ? [] : [node.id.value],
      );
    const start = performance.now();
    const answers = states.map((state) => separateLayers(rest, state));
    expect(performance.now() - start).toBeLessThan(50);
    expect(answers.map((rows) => rows.map((row) => row.id))).toEqual(states.map((state) => reference(state)));
  });
});
