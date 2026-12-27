// V5-F10: the author's section of properties, against the real store: make, rename, attach, remove with a list.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DocumentStore, parseId, type ApplyResult, type CommandResult, type Document, type Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { ComponentPropertiesSection, ComponentSourceContext, useComponentSource } from "./ComponentSource.tsx";
import { createComponentFromNodeCommand, createInstanceCommand } from "./componentCommand.ts";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { addChoice, addProperty, setPreferred, setSwitch, showNested, templateLayerOf } from "./componentPropertyEdits.ts";
import type { CanvasBatch } from "./types.ts";

function start() {
  setLocale("en");
  const store = new DocumentStore({
    document: documentOf("Props", [[
      layer("frame", "card", [10, 10, 200, 100]),
      layer("text", "title", [0, 0, 100, 20], { inside: "card", ...words("Hello") }),
      layer("text", "note", [0, 30, 100, 20], { inside: "card", ...words("World") }),
    ]]),
  });
  const run = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const made = createComponentFromNodeCommand({ document: store.getDocument() as Document, pageId: "page-1", sourceNodeId: "card", name: "Card" });
  if (!made.ok) throw new Error(made.message);
  run(made.batch.operations);
  const component = () => (store.getDocument() as Document).components[0]!;
  return { store, run, component };
}

function mount(store: DocumentStore, nodeId: string) {
  const said: string[] = [];
  const Harness: React.FC = () => {
    const [document, setDocument] = React.useState(store.getDocument() as Document);
    const onCommand = (batch: CanvasBatch): CommandResult<ApplyResult> => {
      const result = store.applyBatch(batch);
      setDocument(store.getDocument() as Document);
      return result;
    };
    const { actions, dialog } = useComponentSource({
      document,
      pageId: "page-1",
      sceneNodes: null,
      onCommand,
      notify: (message) => said.push(message),
      show: () => {},
      open: undefined,
    });
    return (
      <ComponentSourceContext.Provider value={actions}>
        <ComponentPropertiesSection nodeId={nodeId} disabled={false} />
        {dialog}
      </ComponentSourceContext.Provider>
    );
  };
  const view = render(<Harness />);
  return { ...view, said };
}

const layerRow = (field: string) => within(screen.getByTestId("layer-properties").querySelector<HTMLElement>(`[data-layer-field="${field}"]`)!);
/** Chooses in the list of a field and presses "Add" beside it. */
const give = (field: string, value: string) => {
  fireEvent.change(layerRow(field).getByRole("combobox"), { target: { value } });
  fireEvent.click(layerRow(field).getByRole("button", { name: /^Add property/ }));
};

describe("the properties of a component, for its author", () => {
  it("makes a text and a yes/no property from a layer and renames one", () => {
    const { store, component } = start();
    mount(store, "title");
    give("text.characters", "new:text");
    give("visible", "new:boolean");
    expect(component().properties!.map(({ name, type }) => [name, type])).toEqual([["title", "text"], ["title 2", "boolean"]]);

    const name = layerRow("text.characters").getByRole("textbox");
    fireEvent.change(name, { target: { value: "Heading text" } });
    fireEvent.blur(name);
    expect(component().properties![0]!.name).toBe("Heading text");
    fireEvent.click(layerRow("visible").getByRole("button", { name: "Detach from the property title 2" }));
    expect(component().properties![1]!.targets).toEqual([]);
  });

  it("makes nothing while a list is only walked, and the focus goes to the new name", () => {
    const { store, component } = start();
    mount(store, "title");
    const list = layerRow("text.characters").getByRole("combobox");
    fireEvent.change(list, { target: { value: "new:text" } });
    expect(component().properties).toBeUndefined();
    fireEvent.change(list, { target: { value: "new:select" } });
    fireEvent.click(layerRow("text.characters").getByRole("button", { name: "Add property: Text" }));
    expect(component().properties!.map(({ type }) => type)).toEqual(["select"]);
    expect(layerRow("text.characters").getByRole("textbox")).toHaveFocus();
  });

  it("keeps the focus in a choice that gets another word", () => {
    const { store, component } = start();
    const first = mount(store, "title");
    give("text.characters", "new:select");
    first.unmount();
    mount(store, "card");
    const choice = within(screen.getByTestId("property-list")).getByRole("textbox", { name: "Choice 1 of title" });
    choice.focus();
    fireEvent.change(choice, { target: { value: "Hi" } });
    fireEvent.keyDown(choice, { key: "Enter" });
    expect(component().properties![0]!.options).toEqual(["Hi"]);
    expect(within(screen.getByTestId("property-list")).getByRole("textbox", { name: "Choice 1 of title" })).toHaveFocus();
  });

  it("lists them at the component, adds a choice and moves one up", () => {
    const { store, component } = start();
    const first = mount(store, "note");
    give("text.characters", "new:select");
    give("visible", "new:boolean");
    first.unmount();

    mount(store, "card");
    expect(screen.queryByTestId("layer-properties")).toBeNull();
    const list = within(screen.getByTestId("property-list"));
    fireEvent.change(list.getByRole("textbox", { name: "New choice of note" }), { target: { value: "Bold" } });
    fireEvent.click(list.getByRole("button", { name: "Add" }));
    expect(component().properties![0]!.options).toEqual(["World", "Bold"]);
    fireEvent.click(list.getByRole("button", { name: "Move note 2 up" }));
    expect(component().properties!.map(({ name }) => name)).toEqual(["note 2", "note"]);
  });

  it("shows who uses a property before it is removed, and removes it only then", () => {
    const { store, run, component } = start();
    const first = mount(store, "title");
    give("text.characters", "new:text");
    first.unmount();
    const id = component().id.value;
    run([{ kind: "CreateInstance", id: parseId("copy"), component_id: parseId(id), page_id: parseId("page-1"), name: "Second card" }]);
    run([{ kind: "SetOverride", instance_id: parseId("copy"), key: component().properties![0]!.id!, value: "Mine" }]);

    const view = mount(store, "card");
    fireEvent.click(screen.getByRole("button", { name: "Remove the property title" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByTestId("source-losses")).toHaveTextContent("Second card");
    expect(dialog.getByTestId("source-losses")).toHaveTextContent("They keep the value on the layer");
    expect(component().properties).toHaveLength(1);

    fireEvent.click(dialog.getByRole("button", { name: "Change anyway" }));
    expect(component().properties ?? []).toEqual([]);
    expect(view.said).toEqual(["Removed the property “title”."]);
  });
});

describe("the properties of a component that a pinned release holds", () => {
  it("are not changed, and the editor says what to do", () => {
    const { store, run, component } = start();
    run([{ kind: "PublishLibraryRelease", version: "1.0.0" }, { kind: "PinLibraryRelease", version: "1.0.0" }]);
    const view = mount(store, "title");
    give("text.characters", "new:text");
    expect(component().properties ?? []).toEqual([]);
    expect(view.said).toEqual(["The project shows the published library version 1.0.0, so the component “Card” would not change. Unpin that version in the library and try again."]);
  });
});

/** A card with an icon, a button of its own and one copy of the card; the author's part is done with the editor's changes. */
function withCopy(before: (ids: { star: string; button: string }) => Operation[] = () => []) {
  setLocale("en");
  const store = new DocumentStore({
    document: documentOf("Props", [[
      layer("frame", "star", [400, 0, 20, 20]),
      layer("rect", "star-shape", [0, 0, 20, 20], { inside: "star", rgb: [200, 0, 0] }),
      layer("frame", "heart", [440, 0, 20, 20]),
      layer("rect", "heart-shape", [0, 0, 20, 20], { inside: "heart", rgb: [0, 200, 0] }),
      layer("frame", "button", [400, 100, 80, 30]),
      layer("text", "caption", [0, 0, 80, 20], { inside: "button", ...words("Buy") }),
      layer("frame", "card", [10, 10, 200, 100]),
      layer("text", "title", [0, 0, 100, 20], { inside: "card", ...words("Hello") }),
    ]]),
  });
  const run = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const doc = () => store.getDocument() as Document;
  const make = (sourceNodeId: string, name: string) => {
    const made = createComponentFromNodeCommand({ document: doc(), pageId: "page-1", sourceNodeId, name });
    if (!made.ok) throw new Error(made.message);
    run(made.batch.operations);
    return made.componentId!;
  };
  const insert = (componentId: string) => {
    const built = createInstanceCommand({ document: doc(), pageId: "page-1", componentId, geometry: { x: 0, y: 200, width: 100, height: 40, rotation: 0 } });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    return built.instanceId!;
  };
  const component = (id: string) => doc().components.find((item) => item.id.value === id)!;
  const star = make("star", "Star");
  const heart = make("heart", "Heart");
  const button = make("button", "Button");
  run(addProperty(doc(), component(button), templateLayerOf(doc(), component(button), "caption")!, "text"));
  // What the card holds besides its title stands in its source before it becomes a component.
  const more = before({ star, button });
  if (more.length > 0) run(more);
  const card = make("card", "Card");
  return { store, run, doc, component, insert, star, heart, button, card };
}

function mountCopy(store: DocumentStore, instanceId: string) {
  const errors: string[] = [];
  const Harness: React.FC = () => {
    const [document, setDocument] = React.useState(store.getDocument() as Document);
    const node = document.manifest.pages[0]!.nodes.find((item) => item.id.value === instanceId)!;
    return (
      <ComponentInstanceInspector
        document={document}
        pageId="page-1"
        node={node}
        disabled={false}
        onCommand={(batch) => {
          const result = store.applyBatch(batch);
          setDocument(store.getDocument() as Document);
          return result;
        }}
        onError={(message) => errors.push(message)}
        onInfo={() => {}}
      />
    );
  };
  render(<Harness />);
  const node = () => (store.getDocument() as Document).manifest.pages[0]!.nodes.find((item) => item.id.value === instanceId)!;
  return { errors, node };
}

describe("the properties of a component, on a copy", () => {
  it("shows them by name in the author's order, and offers the preferred components first", () => {
    const { store, run, doc, component, insert, star, heart, card } = withCopy((ids) => [
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("instance", "icon", [150, 0, 20, 20], { inside: "card", component_ref: parseId(ids.star) }) },
    ]);
    const inside = (id: string) => templateLayerOf(doc(), component(card), id)!;
    run(addProperty(doc(), component(card), inside("title"), "text"));
    run(addProperty(doc(), component(card), inside("icon"), "instance"));
    run(setPreferred(doc(), component(card), component(card).properties![1]!.id!, [heart]));
    const copy = insert(card);
    const { errors, node } = mountCopy(store, copy);

    const group = screen.getByTestId("instance-properties");
    expect([...group.querySelectorAll("[data-property-name]")].map((row) => row.getAttribute("data-property-name"))).toEqual(["title", "icon"]);
    const swap = within(group).getByRole("combobox");
    expect([...swap.querySelectorAll("optgroup")].map((part) => [part.label, [...part.querySelectorAll("option")].map((item) => item.textContent)])).toEqual([
      ["Preferred", ["Heart"]],
      ["All components", ["Star", "Button"]],
    ]);
    fireEvent.change(swap, { target: { value: heart } });
    expect(Object.values(node().overrides)).toEqual([heart]);
    expect(errors).toEqual([]);
    expect(screen.getByTestId("instance-other-changes")).toHaveTextContent("Other changes (0)");
  });

  it("shows a two-value variant as a switch and the parts inside that the author chose", () => {
    const { store, run, doc, component, insert, card } = withCopy((ids) => [
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("instance", "action", [0, 50, 80, 30], { inside: "card", component_ref: parseId(ids.button) }) },
    ]);
    const inner = templateLayerOf(doc(), component(card), "action")!;
    run(showNested(component(card), inner.id.value, true));
    run([{ kind: "UpdateComponent", id: parseId(card), patch: { variant_axes: [{ name: "Wide", values: ["no", "yes"], default_value: "no" }] } }]);
    run(setSwitch(component(card), "Wide", "yes"));
    const copy = insert(card);
    const { errors, node } = mountCopy(store, copy);

    const wide = screen.getByRole("checkbox", { name: "Wide" });
    expect(wide).not.toBeChecked();
    fireEvent.click(wide);
    expect(node().variant).toEqual({ Wide: "yes" });

    const parts = within(screen.getByTestId("instance-shown-parts"));
    const field = parts.getByRole("textbox");
    fireEvent.change(field, { target: { value: "Order" } });
    fireEvent.blur(field);
    expect(Object.entries(node().overrides).map(([key, value]) => [key.split("/").length, value])).toEqual([[2, "Order"]]);
    // It stands with the shown part, not among the other changes.
    expect(screen.getByTestId("instance-other-changes")).toHaveTextContent("Other changes (0)");
    expect(errors).toEqual([]);
  });

  it("shows a value that a swapped part took over by name as the copy's own, with its reset", () => {
    const { store, run, doc, component, insert, star, heart, card } = withCopy((ids) => [
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("instance", "icon", [150, 0, 20, 20], { inside: "card", component_ref: parseId(ids.star) }) },
    ]);
    // Both icons have a text of their own called "Label".
    for (const [icon, key, shape] of [[star, "ps", "star-shape"], [heart, "ph", "heart-shape"]] as const) {
      const root = component(icon).nodes.find((node) => node.id.value === component(icon).root_node_id.value)!;
      const label = component(icon).nodes.find((node) => node.id.value !== root.id.value)!;
      run([{ kind: "UpdateComponent", id: parseId(icon), patch: { nodes: [root, { ...label, kind: "text", ...words(shape) }] } }]);
      run([{ kind: "UpdateComponent", id: parseId(icon), patch: { properties: [{ id: key, name: "Label", type: "text", default: shape, targets: [`${label.id.value}.text.characters`] }] } }]);
    }
    const inner = () => templateLayerOf(doc(), component(card), "icon")!;
    run(addProperty(doc(), component(card), inner(), "instance"));
    run(showNested(component(card), inner().id.value, true));
    const copy = insert(card);
    const { errors, node } = mountCopy(store, copy);

    const part = () => within(screen.getByTestId("instance-shown-parts"));
    fireEvent.change(part().getByRole("textbox"), { target: { value: "Save" } });
    fireEvent.blur(part().getByRole("textbox"));
    fireEvent.change(within(screen.getByTestId("instance-properties")).getByRole("combobox"), { target: { value: heart } });
    expect(part().getByRole("textbox")).toHaveValue("Save");
    // Typing over it writes the value of the shown icon; the reset takes both away.
    fireEvent.change(part().getByRole("textbox"), { target: { value: "Send" } });
    fireEvent.blur(part().getByRole("textbox"));
    expect(Object.values(node().overrides).sort()).toEqual([heart, "Save", "Send"].sort());
    fireEvent.click(part().getByRole("button", { name: /^Reset Label/ }));
    expect(Object.values(node().overrides)).toEqual([heart]);
    expect(part().getByRole("textbox")).toHaveValue("heart-shape");
    expect(part().queryByRole("button", { name: /^Reset Label/ })).toBeNull();
    expect(errors).toEqual([]);
  });

  it("warns about styles in a sentence before the text is changed, and takes a text token", () => {
    const { store, run, doc, component, insert, card } = withCopy(() => [
      { kind: "UpdateNode", page_id: parseId("page-1"), id: parseId("title"), patch: { text: { ...words("Hello").text!, runs: [{ start: 0, end: 2, font_weight: 700 }] } } },
    ]);
    const inside = () => templateLayerOf(doc(), component(card), "title")!;
    run(addProperty(doc(), component(card), inside(), "text"));
    const plain = insert(card);
    run([{ kind: "CreateToken", token: { id: parseId("greeting"), name: "greeting", kind: { kind: "text" }, value: "Welcome", alias: null } }, { kind: "CreateToken", token: { id: parseId("face"), name: "face", kind: { kind: "text" }, value: "Inter", alias: null, scopes: ["typeface"] } }]);
    const { node } = mountCopy(store, plain);

    const group = within(screen.getByTestId("instance-properties"));
    expect(group.getByRole("textbox")).toHaveAccessibleDescription(/styles/);
    const given = group.getByRole("combobox", { name: "Token for title" });
    // A token for typefaces only does not give the words.
    expect([...given.querySelectorAll("option")].map((item) => item.textContent)).toEqual(["Own value", "greeting"]);
    fireEvent.change(given, { target: { value: "greeting" } });
    expect(Object.values(node().overrides)).toEqual([{ token_id: "greeting" }]);
    expect(group.queryByRole("textbox")).toBeNull();
  });

  it("warns about styles before a text of a part inside is changed", () => {
    const { store, run, doc, component, insert, button, card } = withCopy((ids) => [
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("instance", "action", [0, 50, 80, 30], { inside: "card", component_ref: parseId(ids.button) }) },
    ]);
    const caption = templateLayerOf(doc(), component(button), "caption")!;
    run([{ kind: "UpdateComponent", id: parseId(button), patch: { node_patches: [{ id: caption.id, patch: { text: { ...words("Buy").text!, runs: [{ start: 0, end: 2, font_weight: 700 }] } } }] } }]);
    run(showNested(component(card), templateLayerOf(doc(), component(card), "action")!.id.value, true));
    mountCopy(store, insert(card));

    const part = within(screen.getByTestId("instance-shown-parts"));
    expect(part.getByRole("textbox")).toHaveAccessibleDescription(/styles/);
    expect(part.getByText(/This text has styles inside it/)).toBeVisible();
  });

  it("offers a choice and every value goes back with its reset", () => {
    const { store, run, doc, component, insert, card } = withCopy();
    run(addProperty(doc(), component(card), templateLayerOf(doc(), component(card), "title")!, "select"));
    run(addChoice(doc(), component(card), component(card).properties![0]!.id!, "Bye"));
    const { node } = mountCopy(store, insert(card));
    const group = within(screen.getByTestId("instance-properties"));
    fireEvent.change(group.getByRole("combobox"), { target: { value: "Bye" } });
    expect(Object.values(node().overrides)).toEqual(["Bye"]);
    fireEvent.click(group.getByRole("button", { name: "Reset property title" }));
    expect(node().overrides).toEqual({});
  });
});
