// 0.3.6: "Instances may change" on a source layer: a checkbox locks or unlocks a section.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DocumentStore, parseId, type ApplyResult, type CommandResult, type Document, type Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { ComponentSourceContext, useComponentSource } from "./ComponentSource.tsx";
import { InstanceMayChangeSection } from "./InstanceMayChange.tsx";
import { createComponentFromNodeCommand } from "./componentCommand.ts";
import type { CanvasBatch } from "./types.ts";

function start() {
  setLocale("en");
  const store = new DocumentStore({
    document: documentOf("May change", [[
      layer("frame", "card", [10, 10, 200, 100], { rgb: [20, 40, 200] }),
      layer("rect", "box", [0, 0, 60, 40], { inside: "card" }),
      layer("text", "title", [0, 50, 100, 20], { inside: "card", ...words("Hello") }),
    ]]),
  });
  const run = (operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations });
    if (!result.ok) throw new Error(result.error.message);
  };
  const made = createComponentFromNodeCommand({ document: store.getDocument() as Document, pageId: "page-1", sourceNodeId: "card", name: "Card" });
  if (!made.ok) throw new Error(made.message);
  run(made.batch.operations);
  return { store, run, component: () => (store.getDocument() as Document).components[0]! };
}

function mount(store: DocumentStore, nodeId: string) {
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
      notify: () => {},
      show: () => {},
      open: undefined,
    });
    return (
      <ComponentSourceContext.Provider value={actions}>
        <InstanceMayChangeSection nodeId={nodeId} disabled={false} />
        {dialog}
      </ComponentSourceContext.Provider>
    );
  };
  return render(<Harness />);
}

describe("Instances may change", () => {
  it("turning Fill off locks its keys, and on adds the gate key the old list never allowed", () => {
    const { store, component } = start();
    mount(store, "box");
    const fill = screen.getByLabelText("Fill") as HTMLInputElement;
    expect(fill.checked).toBe(true);
    fireEvent.click(fill);
    const boxId = component().nodes.find((item) => item.name === "box")!.id.value;
    expect(component().locked_overrides).toContain(`${boxId}.paint`);
    expect(component().locked_overrides).toContain(`${boxId}.surface.fills`);
    fireEvent.click(fill);
    expect(component().locked_overrides ?? []).not.toContain(`${boxId}.paint`);
  });

  it("says how many instances keep a locked change", () => {
    const { store, run } = start();
    const comp0 = store.getDocument().components[0]!;
    const boxId = comp0.nodes.find((item) => item.name === "box")!.id.value;
    run([{ kind: "CreateInstance", id: parseId("use-1"), component_id: comp0.id, page_id: parseId("page-1"), overrides: { [`${boxId}.surface.fills`]: [] } }]);
    // Lock Fill by hand, as the checkbox would.
    const comp = store.getDocument().components[0]!;
    run([{ kind: "UpdateComponent", id: comp.id, patch: { locked_overrides: [`${boxId}.paint`, `${boxId}.surface.fills`] } }]);
    mount(store, "box");
    expect(screen.getByText("1 instances have changed this. They keep it.")).toBeTruthy();
  });
});
