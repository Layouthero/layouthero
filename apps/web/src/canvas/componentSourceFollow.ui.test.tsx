// 0.3.6 "change once": the source badge says why it waits, and "Update by hand" stops following.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DocumentStore, type ApplyResult, type CommandResult, type Document } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { ComponentSourceContext, ComponentSourceSection, useComponentSource } from "./ComponentSource.tsx";
import { createFollowingStore } from "@layouthero/core";
import { cardFromLayers } from "./slot.fixture.ts";
import type { CanvasBatch } from "./types.ts";

beforeEach(() => setLocale("en"));
afterEach(() => setLocale("pl"));

function mount(store: DocumentStore, nodeId: string) {
  let send: ((batch: CanvasBatch) => CommandResult<ApplyResult>) | undefined;
  const Harness: React.FC = () => {
    const [document, setDocument] = React.useState(store.getDocument() as Document);
    const onCommand = (batch: CanvasBatch): CommandResult<ApplyResult> => {
      const result = store.applyBatch(batch);
      setDocument(store.getDocument() as Document);
      return result;
    };
    send = onCommand;
    const { actions, dialog } = useComponentSource({
      document,
      pageId: "page-1",
      sceneNodes: null,
      onCommand,
      notify: () => {},
      show: () => {},
      open: undefined,
    });
    return (
      <ComponentSourceContext.Provider value={actions}>
        <ComponentSourceSection nodeId={nodeId} />
        {dialog}
      </ComponentSourceContext.Provider>
    );
  };
  const view = render(<Harness />);
  const command = (batch: CanvasBatch) =>
    act(() => void send!({ ...batch, expected_revision: store.getDocument().manifest.revision }));
  return { ...view, command };
}

const moveTitleOperations = [
  { kind: "UpdateNode" as const, id: { value: "title" }, patch: { geometry: { x: 30, y: 10, width: 80, height: 20, rotation: 0 } } },
];

const moveTitle = (store: DocumentStore) => {
  const result = store.applyBatch({
    expected_revision: store.getDocument().manifest.revision,
    operations: moveTitleOperations,
  });
  expect(result.ok).toBe(true);
};

const moveTitleThrough = (mounted: ReturnType<typeof mount>) => mounted.command({ operations: moveTitleOperations });

describe("change once on the source", () => {
  it("starts up to date", () => {
    const { document } = cardFromLayers();
    const store = new DocumentStore({ document });
    mount(store, "title");
    const button = screen.getByTestId("source-update");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Component is up to date");
  });

  it("shows the wait reason when the source moves behind", () => {
    const { document } = cardFromLayers();
    const store = new DocumentStore({ document });
    moveTitle(store);
    const view = mount(store, "title");
    expect(screen.getByTestId("source-update")).toHaveAttribute("data-differs", "true");
    expect(view.container.textContent).toContain("The source has changes that the instances do not show yet.");
  });

  it("stops following when update by hand is turned on", () => {
    const { document } = cardFromLayers();
    const store = new DocumentStore({ document });
    const mounted = mount(store, "title");
    const box = screen.getByTestId("source-update-by-hand");
    expect(box).not.toBeChecked();
    act(() => void fireEvent.click(box));
    expect((store.getDocument() as Document).components[0]!.update_by_hand).toBe(true);
    expect(screen.getByTestId("source-update-by-hand")).toBeChecked();
    moveTitleThrough(mounted);
    expect(screen.getByTestId("source-update")).toHaveAttribute("data-differs", "true");
    expect(screen.getByText("Waiting: updating by hand is on.")).toBeTruthy();
  });

  it("follows in the same edit through FollowingStore", () => {
    const { document } = cardFromLayers();
    const store = createFollowingStore({ document });
    mount(store, "title");
    moveTitle(store);
    const title = (store.getDocument() as Document).components[0]!.nodes.find((node) => node.name === "Title")!;
    expect(title.geometry.x).toBe(30);
  });

  it("says that copies still use a layer that was removed, in the person's language", () => {
    const { document, componentId, instanceId } = cardFromLayers();
    const store = createFollowingStore({ document });
    const title = document.components.find((item) => item.id.value === componentId)!.nodes.find((node) => node.name === "Title")!;
    const own = store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "SetOverride", instance_id: { value: instanceId }, key: `${title.id.value}.paint`, value: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } }],
    });
    expect(own).toMatchObject({ ok: true });
    const gone = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [{ kind: "DeleteNode", id: { value: "title" } }] });
    expect(gone).toMatchObject({ ok: true });
    expect(store.followWaiting.map((item) => item.reason.split(":")[0])).toEqual(["in-use"]);
    const view = mount(store, "card");
    expect(view.container.textContent).toContain("Waiting: instances still use something you removed. “Update component” lists what would be lost.");
    act(() => setLocale("pl"));
    expect(view.container.textContent).toContain("Czeka: instancje nadal korzystają z czegoś, co usunięto. „Zaktualizuj komponent” pokaże, co przepadnie.");
  });
});
