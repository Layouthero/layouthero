// V5-F05 (0.3.2): the saved styles in the library.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, within } from "@testing-library/react";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { StyleList, folderKeysFor } from "./StyleList.tsx";
import type { TokenCommandResult } from "./tokenCommand.ts";

const rgb = (r: number, g: number, b: number) => ({ r, g, b, a: 255 });
const node = (id: string, extra: Partial<Node>): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", ...rgb(10, 20, 30) }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function base(): DocumentStore {
  const nodes = [node("card", { style: "panel" }), node("other", {})];
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: nodes.map((item) => item.id), nodes }],
        required_features: ["styles.saved.1"],
      },
      tokens: [],
      components: [],
      styles: [{ id: parseId("panel"), name: "Panel", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] }],
    } as unknown as Document,
  });
}

function open(store: DocumentStore, selected: string | null = null) {
  const shown: string[][] = [];
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const run = (result: TokenCommandResult) => {
      if (!result.ok) return false;
      const applied = store.applyBatch(result.batch);
      if (applied.ok) setDocument(store.getDocument());
      return applied.ok;
    };
    const chosen = document.manifest.pages[0]!.nodes.find((item) => item.id.value === selected) ?? null;
    return <StyleList document={document} pageId="page-1" selectedNode={chosen} run={run} onShowLayers={(ids) => shown.push(ids)} />;
  }
  const view = render(<Harness />);
  const menu = (item: string) => {
    fireEvent.click(view.getByRole("button", { name: "Styl Panel" }));
    fireEvent.click(view.getByRole("menuitem", { name: item }));
  };
  return { view, shown, menu };
}

function folderStore(): DocumentStore {
  const fill = (id: string, red: number) => [{ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: rgb(red, 0, 0) } }];
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [], nodes: [] }],
        required_features: ["styles.saved.1"],
      },
      tokens: [],
      components: [],
      styles: [
        { id: parseId("primary"), name: "Brand/Primary", kind: "appearance", fills: fill("f1", 200) },
        { id: parseId("secondary"), name: "Brand/Secondary", kind: "appearance", fills: fill("f2", 100) },
        { id: parseId("deep"), name: "Brand/Deep/Leaf", kind: "appearance", fills: fill("f3", 50) },
        { id: parseId("plain"), name: "Plain", kind: "appearance", fills: fill("f4", 10) },
        { id: parseId("soft"), name: "Brand/Soft", kind: "effects", blur: { kind: "layer", radius: 2, visible: true } },
      ],
    } as unknown as Document,
  });
}

function openFolders(store: DocumentStore) {
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const run = (result: TokenCommandResult) => {
      if (!result.ok) return false;
      const applied = store.applyBatch(result.batch);
      if (applied.ok) setDocument(store.getDocument());
      return applied.ok;
    };
    return <StyleList document={document} pageId="page-1" selectedNode={null} run={run} onShowLayers={null} />;
  }
  return render(<Harness />);
}

describe("folderKeysFor", () => {
  it("names every folder above the style, in its own kind", () => {
    const leaf = { id: parseId("deep"), name: "Brand/Deep/Leaf", kind: "appearance" as const };
    expect(folderKeysFor(leaf as never)).toEqual(["appearance:Brand", "appearance:Brand/Deep"]);
    expect(folderKeysFor({ id: parseId("s"), name: "Brand/Soft", kind: "effects" as const } as never)).toEqual(["effects:Brand"]);
    expect(folderKeysFor({ id: parseId("p"), name: "Plain", kind: "appearance" as const } as never)).toEqual([]);
  });
});

describe("StyleList folders", () => {
  it("shows folders open at first, indented, with only the last part of the name and the whole name in title and menu", () => {
    const view = openFolders(folderStore());
    const toggle = view.getAllByRole("button", { name: "Brand" })[0]!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const primary = view.getByText("Primary");
    expect(primary.getAttribute("title")).toBe("Brand/Primary");
    expect(view.queryByText("Brand/Primary")).toBeNull();
    expect(view.getByRole("button", { name: "Styl Brand/Primary" })).toBeTruthy();
    const nested = view.getByRole("button", { name: "Deep" });
    expect(nested.getAttribute("aria-expanded")).toBe("true");
    expect(view.getByText("Leaf").getAttribute("title")).toBe("Brand/Deep/Leaf");
    expect(view.getByText("Plain")).toBeTruthy();
  });

  it("closes a folder and opens it again", () => {
    const view = openFolders(folderStore());
    fireEvent.click(view.getAllByRole("button", { name: "Brand" })[0]!);
    expect(view.queryByText("Primary")).toBeNull();
    fireEvent.click(view.getAllByRole("button", { name: "Brand" })[0]!);
    expect(view.getByText("Primary")).toBeTruthy();
  });

  it("folder row: the toggle is named by the folder alone, shows a chevron, and its menu stands after it", () => {
    const view = openFolders(folderStore());
    const toggle = view.getAllByRole("button", { name: "Brand" })[0]!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).not.toMatch(/[▾▸]/);
    expect(toggle.querySelector("svg")).toBeTruthy();
    const menu = view.getAllByRole("button", { name: "Folder: Brand" })[0]!;
    expect(toggle.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.closest("li")!.querySelectorAll("button").length).toBeGreaterThanOrEqual(2);
  });

  it("renames a folder by its whole path, and an empty name lifts the styles one level up", () => {
    const store = folderStore();
    const view = openFolders(store);
    fireEvent.click(view.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(view.getByRole("menuitem", { name: "Zmień nazwę folderu" }));
    const input = view.getByRole("textbox", { name: "Nazwa folderu" });
    expect((input as HTMLInputElement).value).toBe("Brand");
    expect(view.getByText("Zostaw puste, aby przenieść style o jeden poziom wyżej.")).toBeTruthy();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.submit(input.closest("form")!);
    expect(store.getDocument().styles!.map((style) => style.name)).toContain("Primary");
    expect(store.getDocument().styles!.map((style) => style.name)).toContain("Deep/Leaf");
    // The rename was asked for the appearance kind: the effects folder of the same name keeps its name.
    expect(store.getDocument().styles!.map((style) => style.name)).toContain("Brand/Soft");
  });

  it("Escape leaves a folder rename alone", () => {
    const store = folderStore();
    const view = openFolders(store);
    fireEvent.click(view.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(view.getByRole("menuitem", { name: "Zmień nazwę folderu" }));
    const input = view.getByRole("textbox", { name: "Nazwa folderu" });
    fireEvent.change(input, { target: { value: "Other" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(store.getDocument().styles![0]!.name).toBe("Brand/Primary");
    expect(view.queryByRole("textbox", { name: "Nazwa folderu" })).toBeNull();
  });
});

describe("StyleList delete folder counts", () => {
  it("says one style, and a few, with the word that fits the count", () => {
    const one = openFolders(new DocumentStore({
      document: {
        manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null, pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [], nodes: [] }] },
        tokens: [], components: [],
        styles: [{ id: parseId("only"), name: "Brand/Only", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] }],
      } as unknown as Document,
    }));
    fireEvent.click(one.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(one.getByRole("menuitem", { name: "Usuń folder" }));
    expect(one.getByRole("dialog").textContent).toContain("Usuwa 1 styl.");
    fireEvent.click(within(one.getByRole("dialog")).getByRole("button", { name: "Anuluj" }));
    one.unmount();

    const three = openFolders(folderStore());
    fireEvent.click(three.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(three.getByRole("menuitem", { name: "Usuń folder" }));
    expect(three.getByRole("dialog").textContent).toContain("Usuwa 3 style.");
  });
});

describe("StyleList delete folder", () => {
  it("asks once for the whole folder, names the used layers, and detaches them all in one undo step", () => {
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("card"), parseId("leafLayer")], nodes: [node("card", { style: "primary" }), node("leafLayer", { style: "deep" })] }],
          required_features: ["styles.saved.1"],
        },
        tokens: [],
        components: [],
        styles: [
          { id: parseId("primary"), name: "Brand/Primary", kind: "appearance", fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] },
          { id: parseId("secondary"), name: "Brand/Secondary", kind: "appearance", fills: [{ id: "f2", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(100, 0, 0) } }] },
          { id: parseId("deep"), name: "Brand/Deep/Leaf", kind: "appearance", fills: [{ id: "f3", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(50, 0, 0) } }] },
          { id: parseId("soft"), name: "Brand/Soft", kind: "effects", blur: { kind: "layer", radius: 2, visible: true } },
        ],
      } as unknown as Document,
    });
    const shown: string[][] = [];
    function Harness() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      const run = (result: TokenCommandResult) => {
        if (!result.ok) return false;
        const applied = store.applyBatch(result.batch);
        if (applied.ok) setDocument(store.getDocument());
        return applied.ok;
      };
      return <StyleList document={document} pageId="page-1" selectedNode={null} run={run} onShowLayers={(ids) => shown.push(ids)} />;
    }
    const view = render(<Harness />);
    fireEvent.click(view.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń folder" }));
    const dialog = view.getByRole("dialog");
    expect(dialog.textContent).toContain("Brand");
    expect(dialog.textContent).toContain("3");
    expect(dialog.textContent).toContain("card");
    expect(dialog.textContent).toContain("leafLayer");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pokaż warstwy" }));
    expect(shown).toEqual([["card", "leafLayer"]]);
    fireEvent.click(view.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń folder" }));
    fireEvent.click(within(view.getByRole("dialog")).getByRole("button", { name: "Usuń folder" }));
    expect(store.getDocument().styles!.map((style) => style.id.value)).toEqual(["soft"]);
    const card = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(card.style).toBeUndefined();
    expect(card.surface!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(200, 0, 0) });
    store.undo();
    expect(store.getDocument().styles!.map((style) => style.id.value)).toEqual(["primary", "secondary", "deep", "soft"]);
  });

  it("names at most eight used layers in the question", () => {
    const layers = Array.from({ length: 9 }, (_, index) => node(`layer-${index}`, { style: "primary" }));
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: layers.map((layer) => layer.id), nodes: layers }],
          required_features: ["styles.saved.1"],
        },
        tokens: [],
        components: [],
        styles: [{ id: parseId("primary"), name: "Brand/Primary", kind: "appearance", fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] }],
      } as unknown as Document,
    });
    const view = openFolders(store);
    fireEvent.click(view.getAllByRole("button", { name: "Folder: Brand" })[0]!);
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń folder" }));
    const dialog = view.getByRole("dialog");
    expect(dialog.textContent).toContain("layer-7");
    expect(dialog.textContent).not.toContain("layer-8");
    expect(dialog.textContent).toContain("layer-7 i jeszcze 1.");
  });

  it("speaks of one style as one in Polish", () => {
    const layers = Array.from({ length: 9 }, (_, index) => node(`layer-${index}`, { style: "primary" }));
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: layers.map((layer) => layer.id), nodes: layers }],
          required_features: ["styles.saved.1"],
        },
        tokens: [],
        components: [],
        styles: [{ id: parseId("primary"), name: "Brand/Primary", kind: "appearance", fills: [{ id: "f1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }] }],
      } as unknown as Document,
    });
    const view = openFolders(store);
    fireEvent.click(view.getByTestId("style-menu-primary"));
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń" }));
    expect(view.getByRole("dialog").textContent).toContain("Używają go: layer-0");
  });

  it("deletes only the nested folder it was asked about", () => {
    const store = folderStore();
    const view = openFolders(store);
    fireEvent.click(view.getByRole("button", { name: "Folder: Brand/Deep" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Usuń folder" }));
    fireEvent.click(within(view.getByRole("dialog")).getByRole("button", { name: "Usuń folder" }));
    expect(store.getDocument().styles!.map((style) => style.id.value)).toEqual(["primary", "secondary", "plain", "soft"]);
  });
});

function orderStore(): DocumentStore {
  const fill = (id: string, red: number) => [{ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: rgb(red, 0, 0) } }];
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [], nodes: [] }],
        required_features: ["styles.saved.1"],
      },
      tokens: [],
      components: [],
      styles: [
        { id: parseId("a"), name: "A", kind: "appearance", fills: fill("fa", 10) },
        { id: parseId("one"), name: "Brand/One", kind: "appearance", fills: fill("f1", 20) },
        { id: parseId("two"), name: "Brand/Two", kind: "appearance", fills: fill("f2", 30) },
        { id: parseId("b"), name: "B", kind: "appearance", fills: fill("fb", 40) },
      ],
    } as unknown as Document,
  });
}

function menuFor(view: ReturnType<typeof openFolders>, name: string) {
  fireEvent.click(view.getByRole("button", { name: `Styl ${name}` }));
}

describe("StyleList move", () => {
  it("moves a style past its neighbour in the same folder and keeps the focus on its menu button", () => {
    const store = orderStore();
    const view = openFolders(store);
    menuFor(view, "Brand/Two");
    fireEvent.click(view.getByRole("menuitem", { name: "Przenieś w górę" }));
    expect(store.getDocument().styles!.map((style) => style.id.value)).toEqual(["a", "two", "one", "b"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Styl Brand/Two");
  });

  it("moves a style down past the next style of its folder", () => {
    const store = orderStore();
    const view = openFolders(store);
    menuFor(view, "Brand/One");
    fireEvent.click(view.getByRole("menuitem", { name: "Przenieś w dół" }));
    expect(store.getDocument().styles!.map((style) => style.id.value)).toEqual(["a", "two", "one", "b"]);
  });

  it("is off at the ends of a folder and does not step over a folder", () => {
    const view = openFolders(orderStore());
    menuFor(view, "Brand/One");
    expect((view.getByRole("menuitem", { name: "Przenieś w górę" }) as HTMLButtonElement).disabled).toBe(true);
    expect((view.getByRole("menuitem", { name: "Przenieś w dół" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(document.activeElement!);
    menuFor(view, "Brand/Two");
    expect((view.getByRole("menuitem", { name: "Przenieś w dół" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("moves a root style past the next root style", () => {
    const store = orderStore();
    const view = openFolders(store);
    menuFor(view, "A");
    fireEvent.click(view.getByRole("menuitem", { name: "Przenieś w dół" }));
    // The place of B in the whole list, folder styles included: A lands just after it.
    expect(store.getDocument().styles!.map((style) => style.id.value)).toEqual(["one", "two", "b", "a"]);
  });
});

describe("StyleList duplicate", () => {
  it("duplicates a style in the same folder with a new id, right after the original, and focuses the new row", () => {
    const store = orderStore();
    const view = openFolders(store);
    menuFor(view, "Brand/One");
    fireEvent.click(view.getByRole("menuitem", { name: "Duplikuj" }));
    const styles = store.getDocument().styles!;
    expect(styles.map((style) => style.id.value)).toEqual(["a", "one", styles[2]!.id.value, "two", "b"]);
    expect(styles[2]).toMatchObject({ name: "Brand/One kopia", kind: "appearance" });
    expect(styles[2]!.fills![0]!.id).not.toBe("f1");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Styl Brand/One kopia");
  });
});

describe("StyleList update corners", () => {
  const corners = { radii: [10, 10, 10, 10] as [number, number, number, number], smooth: 0, proportion_lock: true };
  function cornerStore(withStyleCorners: boolean, layerSurface?: { corners: typeof corners }) {
    return new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("other")], nodes: [node("other", layerSurface ? { surface: layerSurface } : {})] }],
          required_features: ["styles.saved.1", "styles.corners.1"],
        },
        tokens: [],
        components: [],
        styles: [{ id: parseId("round"), name: "Round", kind: "appearance", fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgb(200, 0, 0) } }], ...(withStyleCorners ? { corners } : {}) }],
      } as unknown as Document,
    });
  }
  function openWithSelection(store: DocumentStore) {
    function Harness() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      const run = (result: TokenCommandResult) => {
        if (!result.ok) return false;
        const applied = store.applyBatch(result.batch);
        if (applied.ok) setDocument(store.getDocument());
        return applied.ok;
      };
      const chosen = document.manifest.pages[0]!.nodes.find((item) => item.id.value === "other") ?? null;
      return <StyleList document={document} pageId="page-1" selectedNode={chosen} run={run} onShowLayers={null} />;
    }
    return render(<Harness />);
  }
  it("a sharp layer gives corners: null to a style that has corners", () => {
    const store = cornerStore(true);
    const view = openWithSelection(store);
    fireEvent.click(view.getByRole("button", { name: "Styl Round" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Weź wygląd z wybranej warstwy" }));
    expect(store.getDocument().styles![0]!.corners).toBeUndefined();
  });
  it("a round layer does not give corners to a style that has none", () => {
    const store = cornerStore(false, { corners });
    const view = openWithSelection(store);
    fireEvent.click(view.getByRole("button", { name: "Styl Round" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Weź wygląd z wybranej warstwy" }));
    expect(store.getDocument().styles![0]!.corners).toBeUndefined();
  });
});

describe("StyleList", () => {
  it("renames a style", () => {
    const store = base();
    const { view, menu } = open(store);
    menu("Zmień nazwę");
    const input = view.getByRole("textbox", { name: "Nazwa stylu" });
    fireEvent.change(input, { target: { value: "Sheet" } });
    fireEvent.submit(input.closest("form")!);
    expect(store.getDocument().styles![0]!.name).toBe("Sheet");
  });

  it("takes the look of the chosen layer into a style", () => {
    const store = base();
    const { menu } = open(store, "other");
    menu("Weź wygląd z wybranej warstwy");
    expect(store.getDocument().styles![0]!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(10, 20, 30) });
  });

  it("takes the look of the chosen layer into a style and drops its old further blurs", () => {
    const blur = (radius: number) => ({ kind: "layer" as const, radius, visible: true });
    const store = new DocumentStore({
      document: {
        manifest: {
          format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Styles",
          created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
          pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [parseId("other")], nodes: [node("other", { surface: { blur: blur(2) } })] }],
          required_features: ["styles.saved.1"],
        },
        tokens: [],
        components: [],
        styles: [{ id: parseId("soft"), name: "Soft", kind: "effects", blur: blur(3), more_blur: [blur(9)] }],
      } as unknown as Document,
    });
    const { view } = open(store, "other");
    fireEvent.click(view.getByRole("button", { name: "Styl Soft" }));
    fireEvent.click(view.getByRole("menuitem", { name: "Weź wygląd z wybranej warstwy" }));
    const style = store.getDocument().styles![0]!;
    expect(style.blur).toEqual(blur(2));
    expect(style.more_blur).toBeUndefined();
  });

  it("names the layers before it deletes a style that is used, and they keep the look", () => {
    const store = base();
    const { view, shown, menu } = open(store);
    menu("Usuń");
    let dialog = view.getByRole("dialog");
    expect(dialog.textContent).toContain("card");
    fireEvent.click(within(dialog).getByRole("button", { name: "Pokaż warstwy" }));
    expect(shown).toEqual([["card"]]);
    menu("Usuń");
    dialog = view.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Usuń" }));
    expect(store.getDocument().styles).toBeUndefined();
    const card = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(card.style).toBeUndefined();
    expect(card.surface!.fills![0]!.paint).toEqual({ kind: "solid", color: rgb(200, 0, 0) });
  });
});
