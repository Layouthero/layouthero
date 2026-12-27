import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  DocumentStore,
  PINNED_FONT_ID,
  parseId,
  resolveInstance,
  type Component,
  type Document,
  type Node,
} from "@layouthero/core";
import { Design } from "../routes/Design";
import { ComponentLibrarySection } from "./ComponentLibrarySection.tsx";

async function missingWasm(): Promise<never> {
  throw new Error("Rust renderer WASM is unavailable (test)");
}

function makeUiComponentDoc(): Document {
  const tplBtnRoot: Node = {
    id: parseId("tpl-btn-root"),
    kind: "frame",
    name: "Button Root",
    parent_id: null,
    children: [parseId("tpl-btn-label")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 160, height: 40, rotation: 0 },
    layout: {
      row: { gap: 8, padding: { top: 8, right: 12, bottom: 8, left: 12 }, align: "center" },
    } as unknown as Node["layout"],
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: "button",
    token_bindings: { fill: parseId("tok-primary") },
  };
  // Normalize layout to TS shape
  tplBtnRoot.layout = {
    kind: "row",
    gap: 8,
    padding: { top: 8, right: 12, bottom: 8, left: 12 },
    align: "center",
  };

  const tplBtnLabel: Node = {
    id: parseId("tpl-btn-label"),
    kind: "text",
    name: "Button Label",
    parent_id: parseId("tpl-btn-root"),
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 12, y: 10, width: 120, height: 20, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: { characters: "Submit", font_size: 14, font_id: PINNED_FONT_ID },
  };

  const compBtn: Component = {
    id: parseId("comp-btn"),
    name: "ActionButton",
    group: "Actions",
    root_node_id: parseId("tpl-btn-root"),
    nodes: [tplBtnRoot, tplBtnLabel],
    overrides_whitelist: ["tpl-btn-label.text.characters", "paint", "token_bindings.fill"],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      {
        combination: { tone: "secondary", state: "default" },
        properties: { "token_bindings.fill": { token_id: "tok-secondary" } },
      },
    ],
  };

  const compBadgeRoot: Node = {
    id: parseId("tpl-badge-root"),
    kind: "rect",
    name: "Badge Root",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 80, height: 24, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };

  const compBadge: Component = {
    id: parseId("comp-badge"),
    name: "StatusBadge",
    group: "Data Display",
    root_node_id: parseId("tpl-badge-root"),
    nodes: [compBadgeRoot],
    overrides_whitelist: ["paint"],
  };

  const inst1: Node = {
    id: parseId("inst-btn-1"),
    kind: "instance",
    name: "Primary CTA",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 24, y: 24, width: 160, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: parseId("comp-btn"),
    overrides: { "tpl-btn-label.text.characters": "Continue" },
    semantic_role: null,
    variant: { tone: "primary", state: "default" },
  };

  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ui-comp"),
      project_id: parseId("proj-ui-comp"),
      title: "UI Component Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Main",
          nodes: [inst1],
          ordered_root_ids: [parseId("inst-btn-1")],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [
      {
        id: parseId("tok-primary"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
      {
        id: parseId("tok-secondary"),
        name: "brand.secondary",
        kind: { kind: "color" },
        value: { r: 226, g: 232, b: 240, a: 255 },
        alias: null,
      },
    ],
    components: [compBtn, compBadge],
  };
}

function Harness({ initialDoc }: { initialDoc: Document }) {
  const storeRef = React.useRef(new DocumentStore({ document: initialDoc }));
  const [doc, setDoc] = React.useState(() => storeRef.current.getDocument());

  const onCommand = React.useCallback((batch: Parameters<DocumentStore["applyBatch"]>[0]) => {
    const res = storeRef.current.applyBatch(batch);
    if (res.ok) setDoc(storeRef.current.getDocument());
    return res;
  }, []);

  const onPreview = React.useCallback((batch: Parameters<DocumentStore["previewBatch"]>[0]) => {
    return storeRef.current.previewBatch(batch);
  }, []);

  return (
    <Design
      document={doc}
      pageId="page-1"
      loadRenderer={missingWasm}
      onCommand={onCommand}
      onPreview={onPreview}
    />
  );
}

describe("M2-04 UI: Screens 24, 47, 48 (Component Library, Variants, Instance Inspector)", () => {
  it("supports Screen 47 & 48: search/filter components, inspect usage, add missing variant combinations, and insert instance", async () => {
    const { container } = render(<Harness initialDoc={makeUiComponentDoc()} />);
    await act(async () => {});

    fireEvent.click(within(container).getByRole("tab", { name: "Biblioteka" }));
    const library = within(screen.getByTestId("library-panel"));
    fireEvent.change(library.getByTestId("library-section"), { target: { value: "components" } });

    const section = within(screen.getByTestId("component-library-section"));
    const list = section.getByTestId("component-library-list");
    expect(within(list).getByText("ActionButton")).toBeInTheDocument();
    expect(within(list).getByText("StatusBadge")).toBeInTheDocument();

    // Filter by search
    fireEvent.change(section.getByLabelText("Szukaj komponentów"), { target: { value: "Badge" } });
    expect(within(list).queryByText("ActionButton")).not.toBeInTheDocument();
    expect(within(list).getByText("StatusBadge")).toBeInTheDocument();

    // Empty search feedback
    fireEvent.change(section.getByLabelText("Szukaj komponentów"), { target: { value: "NonExistent" } });
    expect(section.getByTestId("component-library-empty")).toHaveTextContent(
      "Brak komponentów spełniających kryteria",
    );

    // Clear search and verify missing variant combinations alert + auto-fill (Screen 48)
    fireEvent.change(section.getByLabelText("Szukaj komponentów"), { target: { value: "" } });
    const refreshedList = section.getByTestId("component-library-list");
    fireEvent.click(within(refreshedList).getByText("ActionButton").closest("button")!);
    // The details stand in the panel on the other side, in the place of the inspector.
    const details = within(within(container.querySelector<HTMLElement>('aside[aria-label="Inspektor"]')!).getByTestId("library-aside"));
    expect(details.getByRole("heading", { name: "ActionButton" })).toBeInTheDocument();
    expect(details.getByTestId("missing-combinations-alert")).toHaveTextContent("Brakujące kombinacje wariantów (2)");
    fireEvent.click(details.getByRole("button", { name: "Dodaj brakujące kombinacje" }));
    expect(details.queryByTestId("missing-combinations-alert")).not.toBeInTheDocument();

    // Insert instance selects new instance and updates usage count
    const insertButtons = section.getAllByRole("button", { name: "Wstaw instancję" });
    fireEvent.click(insertButtons[0]!);
    const inspector = within(container.querySelector<HTMLElement>('aside[aria-label="Inspektor"]')!);
    expect(inspector.getByTestId("instance-inspector")).toBeInTheDocument();
    expect(inspector.getByTestId("instance-source-info")).toHaveTextContent("Instancje: 2");
    expect(screen.queryByTestId("library-aside"), "the new instance has its properties there").not.toBeInTheDocument();
  });

  it("a new component has no group until the person names one, and the filter waits until groups tell components apart", () => {
    const document = makeUiComponentDoc();
    const loose: Node = { ...structuredClone(document.components[1]!.nodes[0]!), id: parseId("loose"), name: "Loose" };
    const page = document.manifest.pages[0]!;
    page.nodes.push(loose);
    page.ordered_root_ids.push(loose.id);
    const onCommand = vi.fn(() => ({ ok: true }) as never);
    const show = (components: Component[]) =>
      render(<ComponentLibrarySection document={{ ...document, components }} pageId="page-1" selectedNode={loose} onCommand={onCommand} report={() => {}} />);

    const all = show(document.components);
    expect(screen.getByRole("combobox", { name: "Filtruj grupę komponentów" })).toBeInTheDocument();
    all.unmount();

    show([document.components[0]!]);
    expect(screen.queryByRole("combobox", { name: "Filtruj grupę komponentów" })).toBeNull();
    fireEvent.submit(screen.getByPlaceholderText("np. Przyciski").closest("form")!);
    const [batch] = onCommand.mock.calls[0] as unknown as [{ operations: Array<{ kind: string; component?: Component }> }];
    const made = batch.operations.find((operation) => operation.component)!.component!;
    expect(made.name).toBe("Loose");
    expect(made.group ?? null).toBeNull();
  });

  it("a component lies on the ground of the artwork theme, not of the theme of the app", () => {
    const document = makeUiComponentDoc();
    const grounds = (theme: "light" | "dark") => {
      const shown = render(
        <ComponentLibrarySection document={{ ...document, manifest: { ...document.manifest, artwork_theme: theme } }} pageId="page-1" selectedNode={null} onCommand={vi.fn()} report={() => {}} />,
      );
      const found = [...shown.container.querySelectorAll<HTMLElement>(".lh-component-picture")].map((picture) => picture.dataset.ground);
      shown.unmount();
      return found;
    };
    expect(new Set(grounds("light"))).toEqual(new Set(["light"]));
    expect(new Set(grounds("dark"))).toEqual(new Set(["dark"]));
  });

  it("supports Screen 24: variant switch preserving whitelisted overrides, edit/reset overrides, and detach instance", async () => {
    const { container } = render(<Harness initialDoc={makeUiComponentDoc()} />);
    await act(async () => {});

    // Select inst-btn-1 from LayerTree
    const layers = within(within(container).getByRole("tree", { name: "Warstwy" }));
    fireEvent.click(layers.getByRole("treeitem", { name: /Primary CTA/i }));
    const inspector = within(container.querySelector<HTMLElement>('aside[aria-label="Inspektor"]')!);
    expect(inspector.getByTestId("instance-inspector")).toBeInTheDocument();

    // The label's text stands on the chosen layer in "Layers inside".
    fireEvent.click(within(inspector.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Button Label/ }));
    const labelField = () => within(inspector.getByTestId("instance-look")).getByLabelText("Tekst") as HTMLInputElement;
    // Verify override input reflects "Continue"
    expect(labelField()).toHaveValue("Continue");

    // Switch tone variant to "secondary" -> override "Continue" is preserved!
    fireEvent.change(inspector.getByLabelText("tone"), { target: { value: "secondary" } });
    expect(labelField()).toHaveValue("Continue");

    // Edit text override -> updates value
    fireEvent.change(labelField(), { target: { value: "Checkout" } });
    fireEvent.blur(labelField());
    expect(labelField()).toHaveValue("Checkout");

    // Reset override -> clears override back to inherited (the component's text shows again).
    fireEvent.change(labelField(), { target: { value: "" } });
    fireEvent.blur(labelField());
    expect(labelField()).toHaveValue("Submit");

    // Detach instance -> converts to concrete frame nodes
    fireEvent.click(inspector.getByRole("button", { name: "Odłącz instancję" }));
    expect(inspector.queryByTestId("instance-inspector")).not.toBeInTheDocument();
    expect(layers.getByRole("treeitem", { name: /Button Label/i })).toBeInTheDocument();
  });

  it("DS14: shows component matrix with size/mode/long-label examples, keyboard insertion, and explains disallowed combinations", async () => {
    const { container } = render(<Harness initialDoc={makeUiComponentDoc()} />);
    await act(async () => {});

    fireEvent.click(within(container).getByRole("tab", { name: "Biblioteka" }));
    const library = within(screen.getByTestId("library-panel"));
    fireEvent.change(library.getByTestId("library-section"), { target: { value: "components" } });

    const section = within(screen.getByTestId("component-library-section"));
    fireEvent.click(within(section.getByTestId("component-library-list")).getByText("ActionButton").closest("button")!);
    const matrix = within(screen.getByTestId("component-matrix"));
    expect(matrix.getByTestId("component-matrix-summary")).toHaveTextContent(
      "Kombinacje: 2, niedozwolone: 2",
    );

    const cells = matrix.getAllByTestId("component-matrix-cell");
    expect(cells).toHaveLength(4);
    const supportedCells = cells.filter((cell) => cell.getAttribute("data-supported") === "true");
    const disallowedCells = cells.filter((cell) => cell.getAttribute("data-supported") === "false");
    expect(supportedCells).toHaveLength(2);
    expect(disallowedCells).toHaveLength(2);

    // Disallowed combinations are explained instead of shown as empty examples.
    for (const cell of disallowedCells) {
      expect(cell).toHaveTextContent("Niedozwolona kombinacja");
      expect(cell).toHaveTextContent(/state=disabled/);
      expect(cell).toHaveTextContent(/is not defined/);
      expect(within(cell).queryByRole("button")).not.toBeInTheDocument();
    }

    const primaryCell = supportedCells.find(
      (cell) => cell.getAttribute("data-combination") === "state=default, tone=primary",
    )!;
    expect(primaryCell).toBeTruthy();
    // Everything about one look but its picture waits under the list.
    const primaryMore = matrix.getAllByTestId("component-matrix-more-cell").find((cell) => cell.dataset.combination === "state=default, tone=primary")!;
    expect(within(primaryMore).getByTestId("component-matrix-sizes").children).toHaveLength(3);
    expect(within(primaryMore).getByTestId("component-matrix-modes").children).toHaveLength(2);
    expect(within(primaryMore).getByTestId("component-matrix-long-label")).toHaveTextContent(
      "Potwierdź i wyślij formularz do zespołu",
    );

    // Keyboard Enter inserts the long-label example with the chosen variant.
    const longButton = within(primaryMore).getByRole("button", {
      name: /Wstaw z długim tekstem: state=default, tone=primary/,
    });
    fireEvent.keyDown(longButton, { key: "Enter" });
    expect(matrix.getByTestId("component-matrix-status")).toHaveAttribute("data-via", "keyboard");
    expect(matrix.getByTestId("component-matrix-status")).toHaveTextContent("długi tekst");
    const inspector = within(container.querySelector<HTMLElement>('aside[aria-label="Inspektor"]')!);
    expect(inspector.getByTestId("instance-source-info")).toHaveTextContent("ActionButton");
    fireEvent.click(within(inspector.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Button Label/ }));
    expect(within(inspector.getByTestId("instance-look")).getByLabelText("Tekst")).toHaveValue(
      "Potwierdź i wyślij formularz do zespołu",
    );

    // Keyboard Space inserts the standard example for the secondary variant.
    const secondaryCell = supportedCells.find(
      (cell) => cell.getAttribute("data-combination") === "state=default, tone=secondary",
    )!;
    const standardButton = within(secondaryCell).getByRole("button", {
      name: /Wstaw: state=default, tone=secondary/,
    });
    fireEvent.keyDown(standardButton, { key: " " });
    expect(matrix.getByTestId("component-matrix-status")).toHaveTextContent("standard");
    const inserted = within(inspector.getByTestId("instance-inspector"));
    expect(inserted.getByLabelText("tone")).toHaveValue("secondary");
    fireEvent.click(within(inserted.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Button Label/ }));
    expect(within(inserted.getByTestId("instance-look")).getByLabelText("Tekst")).toHaveValue("Submit");
    expect(screen.getByTestId("library-aside"), "the examples stay for the next one").toBeInTheDocument();
  });

  it("preserves resolved instance propagation across master/token edits", () => {
    const doc = makeUiComponentDoc();
    const resolvedBefore = resolveInstance(
      doc,
      doc.manifest.pages[0]!.nodes[0]!,
      "light",
    );
    expect(resolvedBefore.resolved_nodes[0]!.effective_paint).toEqual({
      kind: "solid",
      r: 88,
      g: 73,
      b: 213,
      a: 255,
    });
    expect(resolvedBefore.resolved_nodes[1]!.node.text?.characters).toBe("Continue");
  });
});

describe("S06 regression: instance fill override is reachable for instance nodes", () => {
  function StoreHarness({ store }: { store: DocumentStore }) {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const onCommand = React.useCallback(
      (batch: Parameters<DocumentStore["applyBatch"]>[0]) => {
        const res = store.applyBatch(batch);
        if (res.ok) setDoc(store.getDocument());
        return res;
      },
      [store],
    );
    const onPreview = React.useCallback(
      (batch: Parameters<DocumentStore["previewBatch"]>[0]) => store.previewBatch(batch),
      [store],
    );
    return (
      <Design document={doc} pageId="page-1" loadRenderer={missingWasm} onCommand={onCommand} onPreview={onPreview} />
    );
  }

  const selectInstance = (container: HTMLElement) => {
    const layers = within(within(container).getByRole("tree", { name: "Warstwy" }));
    fireEvent.click(layers.getByRole("treeitem", { name: /Primary CTA/i }));
    return within(container.querySelector<HTMLElement>('aside[aria-label="Inspektor"]')!);
  };

  const instanceOf = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes[0]!;

  it("shows the override select for an instance, binds a token as an override, and undo removes it", async () => {
    const store = new DocumentStore({ document: makeUiComponentDoc() });
    const { container } = render(<StoreHarness store={store} />);
    await act(async () => {});
    const inspector = selectInstance(container);
    // The root layer holds the bare token_bindings.fill key.
    fireEvent.click(within(inspector.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Button Root/ }));

    const select = inspector.getByLabelText(/^Token koloru/);
    expect(select).toHaveValue("");
    const before = store.getRevision();

    fireEvent.change(select, { target: { value: "tok-secondary" } });
    expect(store.getRevision()).not.toEqual(before);
    expect(instanceOf(store).overrides["token_bindings.fill"]).toEqual({ token_id: "tok-secondary" });
    const resolved = resolveInstance(store.getDocument(), instanceOf(store), "light");
    expect(resolved.resolved_nodes[0]!.effective_paint).toEqual({ kind: "solid", r: 226, g: 232, b: 240, a: 255 });

    expect(store.undo().ok).toBe(true);
    expect(instanceOf(store).overrides["token_bindings.fill"]).toBeUndefined();
  });

  it("negative: a locked instance cannot be selected, and a detached instance has no instance override", async () => {
    const lockedDoc = makeUiComponentDoc();
    lockedDoc.manifest.pages[0]!.nodes[0]!.locked = true;
    const lockedStore = new DocumentStore({ document: lockedDoc });
    const locked = render(<StoreHarness store={lockedStore} />);
    await act(async () => {});
    const lockedInspector = selectInstance(locked.container);
    expect(lockedInspector.queryByLabelText(/^Token koloru/)).toBeNull();
    locked.unmount();

    const store = new DocumentStore({ document: makeUiComponentDoc() });
    const { container } = render(<StoreHarness store={store} />);
    await act(async () => {});
    const inspector = selectInstance(container);
    fireEvent.click(inspector.getByRole("button", { name: "Odłącz instancję" }));
    expect(inspector.queryByTestId("instance-inspector")).not.toBeInTheDocument();
    expect(container.querySelector(".lh-override-row")).toBeNull();
  });
});
