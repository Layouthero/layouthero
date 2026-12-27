// V5-F10 (0.3.4): the controls of a set in the inspector, over the real store.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { ComponentSourceContext, useComponentSource, VariantLayersSection } from "./ComponentSource.tsx";
import { createComponentFromNodeCommand, createInstanceCommand } from "./componentCommand.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { InstanceSwapPanel } from "./InstanceSwapPanel.tsx";
import { ComponentSetPanel } from "./ComponentSetPanel.tsx";
import { InstanceMigrationPanel } from "./InstanceMigrationPanel.tsx";
import { createApi, makeNode, StoreHarness, type HarnessApi } from "./dsUi.fixture.tsx";

/** One source on the open page and one on a second page, both variants of one set. */
function onTwoPages(badge = false, onePage = false): HarnessApi {
  const text = { characters: "Buy", font_id: "inter-regular-4.0", font_size: 14 };
  const source = (at: number) => [
    makeNode(`b${at}`, "frame", null, { name: `Button/${at ? "Hover" : "Default"}`, children: [parseId(`t${at}`), ...(badge && at ? [parseId("badge")] : [])] }),
    makeNode(`t${at}`, "text", `b${at}`, { name: "Label", text }),
    ...(badge && at ? [makeNode("badge", "text", "b1", { name: "Badge", text })] : []),
  ];
  const page = (id: string, name: string, nodes: Node[]) => ({ id: parseId(id), name, nodes, ordered_root_ids: [nodes[0]!.id] });
  const document: Document = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Sets",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1,
      pages: onePage
        ? [{ ...page("page-1", "Page 1", source(0)), nodes: [...source(0), ...source(1)], ordered_root_ids: [parseId("b0"), parseId("b1")] }]
        : [page("page-1", "Page 1", source(0)), page("page-2", "Page 2", source(1))],
    },
    tokens: [],
    components: [],
  };
  const api = createApi(document);
  const run = (operations: Operation[]) => {
    const applied = api.store.applyBatch({ expected_revision: api.store.getDocument().manifest.revision, operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
  };
  const ids = [0, 1].map((at) => {
    const built = createComponentFromNodeCommand({ document: api.store.getDocument(), pageId: onePage ? "page-1" : `page-${at + 1}`, sourceNodeId: `b${at}`, name: `Button/${at}` });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    return built.componentId!;
  });
  const set = {
    id: parseId("set"), name: "Button", axes: [{ name: "State", values: ["Default", "Hover"] }],
    members: [{ component_id: parseId(ids[0]!), values: ["Default"] }, { component_id: parseId(ids[1]!), values: ["Hover"] }],
  };
  run([{ kind: "CreateComponentSet", set }]);
  return api;
}

const Inspector: React.FC<{ document: Document; onCommand: Parameters<typeof useComponentSource>[0]["onCommand"] }> = ({ document, onCommand }) => {
  const { actions, dialog } = useComponentSource({
    document, pageId: "page-1", sceneNodes: null, onCommand, notify: () => {}, show: () => {}, open: undefined, select: () => {},
  });
  return (
    <ComponentSourceContext.Provider value={actions}>
      <VariantLayersSection selection={["t0"]} disabled={false} />
      {dialog}
    </ComponentSourceContext.Provider>
  );
};

describe("a layer in every variant", () => {
  it("counts and updates a variant whose source stands on another page", () => {
    const api = onTwoPages();
    const text = { characters: "Go", font_id: "inter-regular-4.0", font_size: 14 };
    expect(api.store.applyBatch({ expected_revision: api.store.getDocument().manifest.revision, operations: [{ kind: "UpdateNode", id: parseId("t1"), patch: { text } }] }).ok).toBe(true);
    render(<StoreHarness api={api}>{(p) => <Inspector document={p.document} onCommand={p.onCommand} />}</StoreHarness>);
    expect(screen.getByTestId("variant-layers")).toHaveTextContent("Ramka źródłowa na innej stronie: Hover");
    fireEvent.click(screen.getByRole("button", { name: "Zaktualizuj wszystkie warianty" }));
    // A change on a page that is not open is one the person does not see here, so it is named first.
    expect(screen.getByTestId("variants-waiting")).toHaveTextContent("Hover: Label");
    fireEvent.click(screen.getByTestId("variants-waiting-confirm"));
    const hover = api.store.getDocument().components[1]!;
    expect(hover.nodes.find((node) => node.name === "Label")!.text?.characters).toBe("Go");
    expect(screen.getByRole("button", { name: "Wszystkie warianty są aktualne" })).toBeDisabled();
  });
});

describe("replacing an instance with another variant of its set", () => {
  it("does not warn about changes that stay, and keeps them", () => {
    const api = onTwoPages();
    const [from] = api.store.getDocument().components;
    const built = createInstanceCommand({ document: api.store.getDocument(), pageId: "page-1", componentId: from!.id.value });
    if (!built.ok) throw new Error(built.message);
    const run = (operations: Operation[]) => expect(api.store.applyBatch({ expected_revision: api.store.getDocument().manifest.revision, operations }).ok).toBe(true);
    run(built.batch.operations);
    const instance = () => api.store.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!;
    const label = from!.nodes.find((node) => node.name === "Label")!.id.value;
    run([{ kind: "SetOverride", instance_id: instance().id, key: `${label}.text.characters`, value: "Mine" }]);
    render(
      <StoreHarness api={api}>
        {(p) => (
          <InstanceSwapPanel
            document={p.document}
            node={instance()}
            component={p.document.components[0]!}
            disabled={false}
            run={(command) => command.ok && p.onCommand(command.batch).ok}
          />
        )}
      </StoreHarness>,
    );
    fireEvent.change(screen.getByLabelText("Zamień na"), { target: { value: api.store.getDocument().components[1]!.id.value } });
    expect(screen.queryByTestId("swap-mismatches")).not.toBeInTheDocument();
    expect(screen.getByTestId("swap-diff")).toHaveTextContent("Inny wariant zestawu Button");
    fireEvent.click(screen.getByRole("button", { name: "Zamień instancję" }));
    expect(instance().component_ref?.value).toBe(api.store.getDocument().components[1]!.id.value);
    expect(Object.values(instance().overrides)).toEqual(["Mine"]);
  });
});

describe("deleting a variant", () => {
  const revision = (api: HarnessApi) => api.store.getDocument().manifest.revision;
  const run = (api: HarnessApi, operations: Operation[]) => {
    const applied = api.store.applyBatch({ expected_revision: revision(api), operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
  };
  const place = (api: HarnessApi, at: number) => {
    const built = createInstanceCommand({ document: api.store.getDocument(), pageId: "page-1", componentId: api.store.getDocument().components[at]!.id.value });
    if (!built.ok) throw new Error(built.message);
    run(api, built.batch.operations);
    return api.store.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!;
  };
  const panel = (api: HarnessApi, componentId: string, said: string[]) =>
    render(
      <StoreHarness api={api}>
        {(p) => <ComponentSetPanel document={p.document} componentId={componentId} onCommand={p.onCommand} onOpen={() => {}} report={(message) => said.push(message)} />}
      </StoreHarness>,
    );

  it("says why the only variant of a set cannot go while it is in use, and offers no move", () => {
    const api = onTwoPages();
    const [first, second] = api.store.getDocument().components;
    run(api, [{ kind: "UpdateComponentSet", id: parseId("set"), patch: { members: [{ component_id: first!.id, values: ["Default"] }], axes: [{ name: "State", values: ["Default"] }] } }]);
    const instance = place(api, 0);
    const said: string[] = [];
    panel(api, first!.id.value, said);
    fireEvent.click(screen.getByRole("button", { name: "Usuń wariant" }));
    expect(screen.queryByRole("button", { name: "Usuń i przenieś instancje" })).not.toBeInTheDocument();
    expect(said).toEqual([`To jedyny wariant zestawu, a jest używany: ${instance.name}. Najpierw odłącz te instancje.`]);
    expect(api.store.getDocument().components.map((component) => component.id.value)).toEqual([first!.id.value, second!.id.value]);
  });

  it("marks an instance that is locked in the list to be confirmed", () => {
    const api = onTwoPages();
    const second = api.store.getDocument().components[1]!;
    const instance = place(api, 1);
    run(api, [{ kind: "UpdateNode", id: instance.id, patch: { locked: true } }]);
    panel(api, second.id.value, []);
    fireEvent.click(screen.getByRole("button", { name: "Usuń wariant" }));
    expect(screen.getByTestId("set-affected-instances")).toHaveTextContent(`${instance.name} w: Page 1 (zablokowana)`);
  });

  it("does not say that instances move when they only lose values kept for the variant", () => {
    const api = onTwoPages(true);
    const [first, second] = api.store.getDocument().components;
    const instance = place(api, 1);
    const badge = second!.nodes.find((node) => node.name === "Badge")!.id.value;
    run(api, [{ kind: "SetOverride", instance_id: instance.id, key: `${badge}.text.characters`, value: "New" }]);
    run(api, [{ kind: "SetInstanceVariant", instance_id: instance.id, variant: { State: "Default" } }]);
    expect(api.store.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!.component_ref?.value).toBe(first!.id.value);
    panel(api, second!.id.value, []);
    fireEvent.click(screen.getByRole("button", { name: "Usuń wariant" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Te instancje przechowują wartości dla innych wariantów. Te wartości przepadną.");
    expect(screen.queryByRole("button", { name: "Usuń i przenieś instancje" })).not.toBeInTheDocument();
  });
});

describe("moving all instances to another variant of the set", () => {
  it("reports no conflict for a value that waits, names it, and keeps it", () => {
    const api = onTwoPages(true);
    const [first, second] = api.store.getDocument().components;
    const run = (operations: Operation[]) => expect(api.store.applyBatch({ expected_revision: api.store.getDocument().manifest.revision, operations }).ok).toBe(true);
    const built = createInstanceCommand({ document: api.store.getDocument(), pageId: "page-1", componentId: second!.id.value });
    if (!built.ok) throw new Error(built.message);
    run(built.batch.operations);
    const instance = () => api.store.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "instance")!;
    const badge = second!.nodes.find((node) => node.name === "Badge")!.id.value;
    run([{ kind: "SetOverride", instance_id: instance().id, key: `${badge}.text.characters`, value: "New" }]);
    render(
      <StoreHarness api={api}>
        {(p) => <InstanceMigrationPanel document={p.document} component={p.document.components[1]!} run={(command) => command.ok && p.onCommand(command.batch).ok} />}
      </StoreHarness>,
    );
    fireEvent.change(screen.getByLabelText("Nowy komponent"), { target: { value: first!.id.value } });
    const item = screen.getByTestId("migration-item");
    expect(item).toHaveTextContent("Wartości zapisane dla innych wariantów: 1");
    expect(item).not.toHaveTextContent(badge);
    expect(screen.queryByTestId("migration-blocked")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zatwierdź przeniesienie instancji (1)" }));
    expect(instance().component_ref?.value).toBe(first!.id.value);
    expect(instance().overrides).toEqual({ [`${badge}.text.characters`]: "New" });
  });
});

describe("the set panel while a release is pinned", () => {
  it("says that instances keep the release", () => {
    const api = onTwoPages();
    const [first] = api.store.getDocument().components;
    const run = (operations: Operation[]) => expect(api.store.applyBatch({ expected_revision: api.store.getDocument().manifest.revision, operations }).ok).toBe(true);
    const panel = () =>
      render(
        <StoreHarness api={api}>
          {(p) => <ComponentSetPanel document={p.document} componentId={first!.id.value} onCommand={p.onCommand} onOpen={() => {}} report={() => {}} />}
        </StoreHarness>,
      );
    run([{ kind: "PublishLibraryRelease", version: "1.0.0" }]);
    const unpinned = panel();
    expect(screen.queryByTestId("set-pinned")).not.toBeInTheDocument();
    unpinned.unmount();
    run([{ kind: "PinLibraryRelease", version: "1.0.0" }]);
    panel();
    expect(screen.getByTestId("set-pinned")).toHaveTextContent("Przypięta jest wersja 1.0.0 biblioteki: instancje zachowują to wydanie, dopóki nie zostanie przypięta nowsza albo przypięcie nie zostanie usunięte.");
  });
});

describe("several layers of the variants chosen", () => {
  it("has the variants and their update above the look of the layers", () => {
    const api = onTwoPages(false, true);
    const Panel: React.FC<{ document: Document; onCommand: NonNullable<Parameters<typeof useComponentSource>[0]["onCommand"]>; onPreview: React.ComponentProps<typeof InspectorPanel>["onPreview"] }> = ({ document, onCommand, onPreview }) => {
      const { actions } = useComponentSource({ document, pageId: "page-1", sceneNodes: null, onCommand, notify: () => {}, show: () => {}, open: undefined, select: () => {} });
      return (
        <ComponentSourceContext.Provider value={actions}>
          <InspectorPanel document={document} pageId="page-1" selection={["t0", "t1"]} onCommand={onCommand} onPreview={onPreview} onSelectionChange={() => {}} onStatus={() => {}} />
        </ComponentSourceContext.Provider>
      );
    };
    render(<StoreHarness api={api}>{(p) => <Panel document={p.document} onCommand={p.onCommand} onPreview={p.onPreview} />}</StoreHarness>);
    const variants = screen.getByTestId("variant-layers");
    const before = (section: string) => variants.compareDocumentPosition(window.document.querySelector(`[data-section="${section}"]`)!) & window.Node.DOCUMENT_POSITION_FOLLOWING;
    for (const section of ["position", "text", "appearance", "fills"]) expect(before(section), section).toBeTruthy();
    expect(screen.getAllByTestId("variant-layers")).toHaveLength(1);
  });
});

describe("what else waits when all variants are updated", () => {
  const change = (api: HarnessApi, id: string, patch: Record<string, unknown>) =>
    expect(api.store.applyBatch({ expected_revision: api.store.getDocument().manifest.revision, operations: [{ kind: "UpdateNode", id: parseId(id), patch }] }).ok).toBe(true);
  const word = { characters: "Go", font_id: "inter-regular-4.0", font_size: 14 };
  const labels = (api: HarnessApi) => api.store.getDocument().components.map((component) => component.nodes.find((node) => node.kind === "text")!.text?.characters);
  const update = (api: HarnessApi) => {
    render(<StoreHarness api={api}>{(p) => <Inspector document={p.document} onCommand={p.onCommand} />}</StoreHarness>);
    fireEvent.click(screen.getByRole("button", { name: "Zaktualizuj wszystkie warianty" }));
  };

  it("runs at once when only the chosen layer changed", () => {
    const api = onTwoPages(false, true);
    for (const id of ["t0", "t1"]) change(api, id, { text: word });
    update(api);
    expect(screen.queryByTestId("variants-waiting")).not.toBeInTheDocument();
    expect(labels(api)).toEqual(["Go", "Go"]);
  });

  it("names every other change by variant and publishes only after a yes", () => {
    const api = onTwoPages(true, true);
    for (const id of ["t0", "t1"]) change(api, id, { text: word });
    change(api, "badge", { text: word });
    update(api);
    const waiting = screen.getByTestId("variants-waiting");
    expect(waiting).toHaveTextContent("Hover: Badge");
    expect(waiting).not.toHaveTextContent("Label");
    expect(waiting).not.toHaveTextContent("Default:");
    expect(labels(api)).toEqual(["Buy", "Buy"]);
    fireEvent.click(screen.getByTestId("variants-waiting-confirm"));
    expect(labels(api)).toEqual(["Go", "Go"]);
  });
});
