import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { componentsBySource, DocumentStore, type ApplyResult, type CommandResult, type Document } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { ComponentSourceContext, useComponentSource } from "./ComponentSource.tsx";
import { cardFromLayers } from "./slot.fixture.ts";
import { slotFrames } from "./slotSourceCommand.ts";
import { SlotSourceSection } from "./SlotSourceSection.tsx";
import { makeNode } from "./dsUi.fixture.tsx";
import type { CanvasBatch } from "./types.ts";

beforeEach(() => setLocale("en"));
afterEach(() => setLocale("pl"));

function mount(store: DocumentStore, ids: string[]) {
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
        <SlotSourceSection nodeIds={ids} disabled={false} />
        {dialog}
      </ComponentSourceContext.Provider>
    );
  };
  const view = render(<Harness />);
  return { ...view, said };
}

const component = (store: DocumentStore) => (store.getDocument() as Document).components[0]!;
const slot = (store: DocumentStore) => component(store).slots![0]!;
const click = (element: HTMLElement) => act(() => void fireEvent.click(element));
const type = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  act(() => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  });
};

/** The card with "Actions" as a slot and one layer of the instance in it. */
function filled() {
  const { document, componentId, instanceId } = cardFromLayers();
  const store = new DocumentStore({ document });
  const view = mount(store, ["actions"]);
  click(screen.getByRole("button", { name: "Make a slot" }));
  view.unmount();
  const result = store.applyBatch({
    expected_revision: (store.getDocument() as Document).manifest.revision,
    operations: [{ kind: "CreateNode", page_id: { value: "page-1" }, node: makeNode("mine", "rect", instanceId, { name: "My layer" }) }],
  });
  expect(result).toMatchObject({ ok: true });
  return { store, componentId, instanceId };
}

const onPage = (store: DocumentStore, id: string) => (store.getDocument() as Document).manifest.pages[0]!.nodes.find((n) => n.id.value === id);

describe("the slot section of a source layer", () => {
  it("makes a slot and edits what it says about itself", () => {
    const store = new DocumentStore({ document: cardFromLayers().document });
    mount(store, ["actions"]);
    click(screen.getByRole("button", { name: "Make a slot" }));
    expect(slot(store).name).toBe("Actions");

    type("Slot name", "Buttons");
    type("Description", "What one can do with the card");
    type("Maximum items", "3");
    click(screen.getByRole("checkbox", { name: "image" }));
    expect(slot(store)).toMatchObject({ name: "Buttons", description: "What one can do with the card", max: 3 });
    expect(slot(store).allowed_kinds).not.toContain("image");

    type("Maximum items", "");
    type("Description", "");
    expect(slot(store)).not.toHaveProperty("max");
    expect(slot(store)).not.toHaveProperty("description");
  });

  it("wraps a layer in a slot", () => {
    const store = new DocumentStore({ document: cardFromLayers().document });
    mount(store, ["title"]);
    click(screen.getByRole("button", { name: "Wrap in a slot" }));
    expect(component(store).slots).toHaveLength(1);
    expect(onPage(store, "title")!.parent_id!.value).not.toBe("card");
  });

  it("says how many instances narrower rules will mark, and takes nothing from them", () => {
    const { store } = filled();
    mount(store, ["actions"]);
    click(screen.getByRole("checkbox", { name: "rectangle" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Instances that will be marked: 1");
    expect(slot(store).allowed_kinds).toContain("rect");
    click(screen.getByTestId("slot-narrow-confirm"));
    expect(slot(store).allowed_kinds).not.toContain("rect");
    expect(onPage(store, "mine")).toBeDefined();
  });

  it("lists what removing a slot takes away before anything changes, and can keep the content", () => {
    const { store, instanceId } = filled();
    mount(store, ["actions"]);
    click(screen.getByRole("button", { name: "Remove slot" }));
    expect(within(screen.getByTestId("slot-losses")).getByRole("listitem")).toHaveTextContent("slot “Actions” loses My layer");
    expect(component(store).slots).toHaveLength(1);

    click(screen.getByTestId("slot-change-keep"));
    expect(component(store).slots ?? []).toHaveLength(0);
    expect(onPage(store, "mine")!.parent_id?.value).not.toBe(instanceId);
  });

  it("asks for no yes while a lock keeps the content where it is", () => {
    const { store, instanceId } = filled();
    store.applyBatch({
      expected_revision: (store.getDocument() as Document).manifest.revision,
      operations: [{ kind: "UpdateNode", id: { value: instanceId }, patch: { locked: true } }],
    });
    mount(store, ["actions"]);
    click(screen.getByRole("button", { name: "Remove slot" }));
    expect(screen.getByTestId("slot-locked")).toHaveTextContent("Unlock first: Card Instance.");
    expect(screen.queryByTestId("slot-change-keep")).toBeNull();
    expect(screen.queryByTestId("slot-change-confirm")).toBeNull();
    click(screen.getByRole("button", { name: "Cancel" }));
    expect(component(store).slots).toHaveLength(1);
  });

  it("removes the content only when told to", () => {
    const { store } = filled();
    mount(store, ["actions"]);
    click(screen.getByRole("button", { name: "Remove slot" }));
    click(screen.getByRole("button", { name: "Cancel" }));
    expect(onPage(store, "mine")).toBeDefined();
    click(screen.getByRole("button", { name: "Remove slot" }));
    click(screen.getByTestId("slot-change-confirm"));
    expect(onPage(store, "mine")).toBeUndefined();
  });
});

describe("the frames of slots, marked in the layer list", () => {
  it("names the slot of the source layer that is its frame", () => {
    const { store } = filled();
    const document = store.getDocument() as Document;
    expect([...slotFrames(document, "page-1", componentsBySource(document))]).toEqual([["actions", "Actions"]]);
  });
});
