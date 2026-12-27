import * as React from "react";
import { describe, expect, it } from "vitest";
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

/**
 * UX11 through the real Design route (library panel, layer tree, instance inspector):
 * create button -> variants -> label override -> shared colour -> second page -> switch variant
 * -> reset ONE override, plus the negatives (cycle, unavailable variant, missing source).
 */
async function missingWasm(): Promise<never> {
  throw new Error("Rust renderer WASM is unavailable (test)");
}

function node(id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind,
    name: extra.name ?? id,
    parent_id: parent ? parseId(parent) : null,
    children: extra.children ?? [],
    visible: true,
    locked: false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 160, height: 48, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: extra.paint ?? { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: extra.component_ref ?? null,
    overrides: extra.overrides ?? {},
    semantic_role: null,
    ...(extra.text ? { text: extra.text } : {}),
    ...(extra.variant ? { variant: extra.variant } : {}),
  };
}

function makeDoc(extra: { components?: Component[]; page1?: Node[] } = {}): Document {
  const frame = node("btn-frame", "frame", null, { name: "Przycisk", children: [parseId("btn-text")] });
  const text = node("btn-text", "text", "btn-frame", {
    name: "Etykieta",
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    text: { characters: "Kup teraz", font_size: 14, font_id: PINNED_FONT_ID },
  });
  const page1 = extra.page1 ?? [frame, text];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ux11"),
      project_id: parseId("proj-ux11"),
      title: "UX11",
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
      pages: [
        { id: parseId("page-1"), name: "Strona 1", nodes: page1, ordered_root_ids: page1.filter((n) => n.parent_id === null).map((n) => parseId(n.id.value)) },
        { id: parseId("page-2"), name: "Strona 2", nodes: [], ordered_root_ids: [] },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [
      { id: parseId("tok-brand"), name: "Marka", kind: { kind: "color" }, value: { r: 10, g: 20, b: 30, a: 255 }, alias: null },
      { id: parseId("tok-accent"), name: "Akcent", kind: { kind: "color" }, value: { r: 200, g: 210, b: 220, a: 255 }, alias: null },
    ],
    components: extra.components ?? [],
  };
}

function Harness({ store }: { store: DocumentStore }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  const [pageId, setPageId] = React.useState("page-1");
  const onCommand = React.useCallback(
    (batch: Parameters<DocumentStore["applyBatch"]>[0]) => {
      const res = store.applyBatch(batch);
      if (res.ok) setDoc(store.getDocument());
      return res;
    },
    [store],
  );
  const onPreview = React.useCallback((batch: Parameters<DocumentStore["previewBatch"]>[0]) => store.previewBatch(batch), [store]);
  return (
    <div>
      <button type="button" onClick={() => setPageId("page-1")}>Strona 1</button>
      <button type="button" onClick={() => setPageId("page-2")}>Strona 2</button>
      <button type="button" onClick={() => { store.undo(); setDoc(store.getDocument()); }}>Cofnij (test)</button>
      <Design document={doc} pageId={pageId} loadRenderer={missingWasm} onCommand={onCommand} onPreview={onPreview} />
    </div>
  );
}

const inspectorOf = (container: HTMLElement) => within(container.querySelector<HTMLElement>('aside[aria-label="Inspektor"]')!);
const openLayers = (container: HTMLElement) => {
  fireEvent.click(within(container).getByRole("tab", { name: "Warstwy" }));
  return within(within(container).getByRole("tree", { name: "Warstwy" }));
};
const openLibrary = (container: HTMLElement, tab: string) => {
  fireEvent.click(within(container).getByRole("tab", { name: "Biblioteka" }));
  const library = within(screen.getByTestId("library-panel"));
  fireEvent.change(library.getByTestId("library-section"), { target: { value: library.getByRole<HTMLOptionElement>("option", { name: tab }).value } });
  return library;
};
const page = (store: DocumentStore, id: string) => store.getDocument().manifest.pages.find((p) => p.id.value === id)!;
const content = (store: DocumentStore): string => {
  const d = JSON.parse(JSON.stringify(store.getDocument())) as Document;
  d.manifest.revision = 0;
  d.manifest.updated_at = "";
  return JSON.stringify(d);
};
const paintOf = (store: DocumentStore, pageId: string, id: string) =>
  resolveInstance(store.getDocument(), page(store, pageId).nodes.find((n) => n.id.value === id)!, "light").resolved_nodes[0]!.effective_paint;

describe("UX11 scenario in the real Design route", () => {
  it("create button, shared colour, two variants, label override, second page, switch variant, reset one override", async () => {
    const store = new DocumentStore({ document: makeDoc() });
    const { container } = render(<Harness store={store} />);
    await act(async () => {});

    // 1. Create the component from the selected frame; template node names are shown, never generated ids.
    fireEvent.click(openLayers(container).getByRole("treeitem", { name: /Przycisk, ramka/ }));
    let section = within(openLibrary(container, "Komponenty").getByTestId("component-library-section"));
    fireEvent.change(section.getByLabelText("Nazwa komponentu"), { target: { value: "Przycisk CTA" } });
    let rev = store.getRevision();
    fireEvent.click(section.getByRole("button", { name: "Utwórz komponent" }));
    expect(store.getRevision()).toBe(rev + 1);
    const comp = store.getDocument().components[0]!;
    expect(comp.name).toBe("Przycisk CTA");
    const labelKey = comp.overrides_whitelist.find((k) => k.endsWith(".text.characters"))!;
    expect(labelKey).toBeTruthy();
    // The new component opens in the panel on the other side.
    const details = () => within(screen.getByTestId("library-aside"));
    const detail = within(details().getByTestId("component-detail-panel"));
    expect(detail.getByText(/Etykieta — tekst/)).toBeInTheDocument();
    expect(details().getByTestId("component-detail-panel").textContent).not.toMatch(/tpl-/);

    // 2. Shared colour: bind the template fill to the "Marka" token (one transaction).
    fireEvent.change(details().getByLabelText("Kolor z tokenu"), { target: { value: "tok-brand" } });
    rev = store.getRevision();
    fireEvent.click(details().getByRole("button", { name: /Zapisz zmiany/ }));
    expect(store.getRevision()).toBe(rev + 1);
    expect(store.getDocument().components[0]!.nodes[0]!.token_bindings?.fill?.value).toBe("tok-brand");
    // Saving the master without touching the colour fields must not rewrite the fill.
    expect(store.getDocument().components[0]!.nodes[0]!.paint).toEqual({ kind: "solid", r: 88, g: 73, b: 213, a: 255 });

    // 3. Add a second variant in one transaction; the default combination stays defined.
    const beforeVariant = content(store);
    fireEvent.change(details().getByLabelText("Nazwa wariantu"), { target: { value: "Drugorzędny" } });
    fireEvent.change(details().getByLabelText("Kolor wariantu — token"), { target: { value: "tok-accent" } });
    rev = store.getRevision();
    fireEvent.click(details().getByRole("button", { name: "Dodaj wariant" }));
    expect(store.getRevision()).toBe(rev + 1);
    const withVariants = store.getDocument().components[0]!;
    expect(withVariants.variant_axes).toEqual([{ name: "Wariant", values: ["Podstawowy", "Drugorzędny"], default_value: "Podstawowy" }]);
    expect(withVariants.variants).toEqual([
      { combination: { Wariant: "Podstawowy" }, properties: {} },
      { combination: { Wariant: "Drugorzędny" }, properties: { "token_bindings.fill": { token_id: "tok-accent" } } },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Cofnij (test)" }));
    expect(content(store)).toBe(beforeVariant); // undo restores the exact component
    // An empty name is refused with a visible message and no transaction.
    const lib = openLibrary(container, "Komponenty");
    rev = store.getRevision();
    fireEvent.click(within(lib.getByTestId("component-library-list")).getByRole("button", { name: /Przycisk CTA/ }));
    fireEvent.click(details().getByRole("button", { name: "Dodaj wariant" }));
    expect(details().getByRole("alert")).toHaveTextContent("Nazwa wariantu nie może być pusta");
    expect(store.getRevision()).toBe(rev);
    section = within(screen.getByTestId("component-library-section"));
    fireEvent.change(details().getByLabelText("Nazwa wariantu"), { target: { value: "Drugorzędny" } });
    fireEvent.change(details().getByLabelText("Kolor wariantu — token"), { target: { value: "tok-accent" } });
    fireEvent.click(details().getByRole("button", { name: "Dodaj wariant" }));
    expect(store.getDocument().components[0]!.variants).toHaveLength(2);

    // 4. Insert on page 1, override the label: typing is local, blur commits exactly one transaction.
    fireEvent.click(section.getAllByRole("button", { name: "Wstaw instancję" })[0]!);
    const p1Instance = page(store, "page-1").nodes.find((n) => n.kind === "instance")!;
    expect(p1Instance.variant).toEqual({ Wariant: "Podstawowy" });
    let inspector = inspectorOf(container);
    fireEvent.click(within(inspector.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Etykieta/ }));
    const labelField = () => within(inspector.getByTestId("instance-look")).getByLabelText("Tekst") as HTMLInputElement;
    rev = store.getRevision();
    for (const v of ["Z", "Za", "Zapłać"]) fireEvent.change(labelField(), { target: { value: v } });
    expect(store.getRevision()).toBe(rev); // no per-keystroke transactions
    fireEvent.blur(labelField());
    expect(store.getRevision()).toBe(rev + 1);
    expect(page(store, "page-1").nodes.find((n) => n.id.value === p1Instance.id.value)!.overrides[labelKey]).toBe("Zapłać");

    // 5. Change the shared colour "Marka" in the Colors tab: the page-1 instance follows.
    expect(paintOf(store, "page-1", p1Instance.id.value)).toMatchObject({ r: 10, g: 20, b: 30 });
    const colours = openLibrary(container, "Kolory");
    fireEvent.click(colours.getByRole("button", { name: /Marka/ }));
    fireEvent.change(details().getByLabelText("Jasny motyw"), { target: { value: "#112233" } });
    fireEvent.click(details().getByRole("button", { name: "Zapisz kolor" }));
    expect(paintOf(store, "page-1", p1Instance.id.value)).toMatchObject({ r: 0x11, g: 0x22, b: 0x33 });

    // 6. Second page: insert there, switch to the second variant, set the label and a fill override.
    fireEvent.click(screen.getByRole("button", { name: "Strona 2" }));
    section = within(openLibrary(container, "Komponenty").getByTestId("component-library-section"));
    fireEvent.click(section.getAllByRole("button", { name: "Wstaw instancję" })[0]!);
    const p2Instance = page(store, "page-2").nodes.find((n) => n.kind === "instance")!;
    expect(p2Instance).toBeTruthy();
    inspector = inspectorOf(container);
    fireEvent.change(inspector.getByLabelText("Wariant"), { target: { value: "Drugorzędny" } });
    expect(page(store, "page-2").nodes[0]!.variant).toEqual({ Wariant: "Drugorzędny" });
    fireEvent.click(within(inspector.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Etykieta/ }));
    const field2 = within(inspector.getByTestId("instance-look")).getByLabelText("Tekst") as HTMLInputElement;
    fireEvent.change(field2, { target: { value: "Dalej" } });
    fireEvent.blur(field2);
    // The colour token is a bare key of the root layer.
    fireEvent.click(within(inspector.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Przycisk/ }));
    fireEvent.change(inspector.getByLabelText(/^Token koloru/), { target: { value: "tok-brand" } });
    const ov = () => page(store, "page-2").nodes[0]!.overrides;
    expect(Object.keys(ov()).sort()).toEqual([labelKey, "token_bindings.fill"].sort());

    // Switching the variant back and forth keeps both overrides and reports what they hide.
    rev = store.getRevision();
    fireEvent.change(inspector.getByLabelText("Wariant"), { target: { value: "Podstawowy" } });
    fireEvent.change(inspector.getByLabelText("Wariant"), { target: { value: "Drugorzędny" } });
    expect(store.getRevision()).toBe(rev + 2);
    expect(Object.keys(ov()).sort()).toEqual([labelKey, "token_bindings.fill"].sort());
    expect(inspector.getByTestId("instance-override-report")).toHaveTextContent(/token koloru/);
    // The fill override (Marka) wins over the variant colour; clearing it shows the shared "Akcent" token.
    expect(paintOf(store, "page-2", p2Instance.id.value)).toMatchObject({ r: 0x11, g: 0x22, b: 0x33 });

    // 7. Reset exactly ONE override: the fill override goes, the label override stays, one transaction.
    const beforeReset = content(store);
    rev = store.getRevision();
    fireEvent.click(inspector.getByRole("button", { name: "Resetuj token koloru" }));
    expect(store.getRevision()).toBe(rev + 1);
    expect(Object.keys(ov())).toEqual([labelKey]);
    expect(ov()[labelKey]).toBe("Dalej");
    expect(paintOf(store, "page-2", p2Instance.id.value)).toMatchObject({ r: 200, g: 210, b: 220 });
    fireEvent.click(screen.getByRole("button", { name: "Cofnij (test)" }));
    expect(content(store)).toBe(beforeReset); // exact ids and values back
    expect(inspector.queryByTestId("instance-override-report")).toBeInTheDocument();
  });

  it("create-from-selection keeps nested instances intact", async () => {
    // A frame holding an instance of an existing component becomes a component with a live nested instance.
    const first = makeDoc();
    const seed = new DocumentStore({ document: first });
    const comp = (() => {
      const f = first.manifest.pages[0]!.nodes[0]!;
      return {
        id: parseId("comp-inner"),
        name: "Wewnętrzny",
        root_node_id: parseId("tpl-root"),
        nodes: [{ ...f, id: parseId("tpl-root"), children: [] }],
        overrides_whitelist: ["paint"],
      } as Component;
    })();
    const holder = node("holder", "frame", null, { name: "Kontener", children: [parseId("inner-inst")] });
    const inner = node("inner-inst", "instance", "holder", { name: "Wewn", paint: { kind: "none" }, component_ref: parseId("comp-inner") });
    const store = new DocumentStore({ document: makeDoc({ components: [comp], page1: [holder, inner] }) });
    void seed;
    const { container } = render(<Harness store={store} />);
    await act(async () => {});
    fireEvent.click(openLayers(container).getByRole("treeitem", { name: /Kontener, ramka/ }));
    const section = within(openLibrary(container, "Komponenty").getByTestId("component-library-section"));
    fireEvent.change(section.getByLabelText("Nazwa komponentu"), { target: { value: "Zewnętrzny" } });
    fireEvent.click(section.getByRole("button", { name: "Utwórz komponent" }));
    const created = store.getDocument().components.find((c) => c.name === "Zewnętrzny")!;
    const nested = created.nodes.find((n) => n.kind === "instance")!;
    expect(nested.component_ref?.value).toBe("comp-inner");
  });
});

describe("UX11 negatives", () => {
  function nestedComp(id: string, name: string, target: string): Component {
    const root = node(`${id}-root`, "frame", null, { children: [parseId(`${id}-in`)] });
    const inner = node(`${id}-in`, "instance", `${id}-root`, { name: `Wewn ${name}`, paint: { kind: "none" }, component_ref: parseId(target) });
    return { id: parseId(id), name, root_node_id: parseId(`${id}-root`), nodes: [root, inner], overrides_whitelist: [] };
  }
  const plain = (id: string): Component => ({
    id: parseId(id),
    name: id,
    root_node_id: parseId(`${id}-root`),
    nodes: [node(`${id}-root`, "frame", null)],
    overrides_whitelist: [],
  });

  it("a cyclic nested reference is rejected before mutation with a readable message; an acyclic one is one transaction", async () => {
    const store = new DocumentStore({
      document: makeDoc({ components: [nestedComp("comp-a", "Alfa", "comp-c"), nestedComp("comp-b", "Beta", "comp-a"), plain("comp-c"), plain("comp-d")] }),
    });
    const { container } = render(<Harness store={store} />);
    await act(async () => {});
    const library = openLibrary(container, "Komponenty");
    const section = within(library.getByTestId("component-library-section"));
    fireEvent.click(within(section.getByTestId("component-library-list")).getByText("Alfa").closest("button")!);
    const details = within(screen.getByTestId("library-aside"));
    const select = details.getByLabelText(/Źródło zagnieżdżonej instancji Wewn Alfa/);

    const before = content(store);
    const rev = store.getRevision();
    fireEvent.change(select, { target: { value: "comp-b" } });
    expect(details.getByRole("alert")).toHaveTextContent(/Cykl komponentów: Alfa → Beta → Alfa/);
    expect(store.getRevision()).toBe(rev);
    expect(content(store)).toBe(before);

    fireEvent.change(select, { target: { value: "comp-d" } });
    expect(store.getRevision()).toBe(rev + 1);
    expect(store.getDocument().components[0]!.nodes[1]!.component_ref?.value).toBe("comp-d");
  });

  it("an unavailable variant is explained, nothing is detached, overrides stay, and the default can be restored", async () => {
    const root = node("c-root", "frame", null);
    const comp: Component = {
      id: parseId("comp-v"),
      name: "Przycisk",
      root_node_id: parseId("c-root"),
      nodes: [root],
      overrides_whitelist: ["visible"],
      variant_axes: [{ name: "Wariant", values: ["Podstawowy", "Drugorzędny"], default_value: "Podstawowy" }],
      variants: [
        { combination: { Wariant: "Podstawowy" }, properties: {} },
        { combination: { Wariant: "Drugorzędny" }, properties: {} },
      ],
    };
    const inst = node("inst-v", "instance", null, {
      name: "Appearance",
      paint: { kind: "none" },
      component_ref: parseId("comp-v"),
      variant: { Wariant: "Usunięty" },
      overrides: { visible: true },
    });
    const store = new DocumentStore({ document: makeDoc({ components: [comp], page1: [inst] }) });
    const { container } = render(<Harness store={store} />);
    await act(async () => {});
    fireEvent.click(openLayers(container).getByRole("treeitem", { name: /Appearance/ }));
    const inspector = inspectorOf(container);
    expect(inspector.getByTestId("instance-variant-recovery")).toHaveTextContent(/nie jest już zdefiniowany/);
    expect(inspector.getByTestId("instance-diagnostics")).toHaveTextContent("Wybranego wariantu nie ma już w komponencie.");
    expect(page(store, "page-1").nodes[0]!.kind).toBe("instance");

    const before = content(store);
    fireEvent.click(inspector.getByRole("button", { name: "Przywróć wariant domyślny" }));
    expect(page(store, "page-1").nodes[0]!.variant).toEqual({ Wariant: "Podstawowy" });
    expect(page(store, "page-1").nodes[0]!.overrides).toEqual({ visible: true });
    expect(inspector.queryByTestId("instance-variant-recovery")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cofnij (test)" }));
    expect(content(store)).toBe(before);
  });

  it("a missing component source shows a recoverable state and re-links without touching variant or overrides", async () => {
    // The store refuses dangling refs, so the state is rendered from a static document.
    const ghost = node("inst-g", "instance", null, {
      name: "Sierota",
      paint: { kind: "none" },
      component_ref: parseId("ghost"),
      overrides: { visible: true },
      variant: { Wariant: "Podstawowy" },
    });
    const document = makeDoc({ components: [plain("comp-ok")], page1: [ghost] });
    const batches: Array<{ operations: unknown[] }> = [];
    const { container } = render(
      <Design
        document={document}
        pageId="page-1"
        loadRenderer={missingWasm}
        onCommand={(batch) => {
          batches.push(batch as { operations: unknown[] });
          return { ok: true, value: { revision: 2, changed_ids: [], undo_ref: 1 } } as never;
        }}
      />,
    );
    await act(async () => {});
    fireEvent.click(openLayers(container).getByRole("treeitem", { name: /Sierota/ }));
    const inspector = inspectorOf(container);
    const missing = within(inspector.getByTestId("instance-missing-source"));
    expect(missing.getByRole("alert")).toHaveTextContent(/ghost/);
    expect(missing.getByText(/nie została odłączona ani usunięta/)).toBeInTheDocument();
    expect(batches).toHaveLength(0); // showing the state mutates nothing
    fireEvent.change(missing.getByLabelText("Przypisz do komponentu"), { target: { value: "comp-ok" } });
    expect(batches).toHaveLength(1);
    expect(batches[0]!.operations).toEqual([{ kind: "UpdateNode", id: { value: "inst-g" }, patch: { component_ref: { value: "comp-ok" } } }]);
  });
});
