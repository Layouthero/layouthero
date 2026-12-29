// 0.3.6: "Layers inside" of an instance: the tree, changed dots, sections, reset and locks.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as React from "react";
import { parseId, PINNED_FONT_ID, type Component, type Document, type Node, type Token } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { InstanceLookPanel } from "./InstanceLookPanel.tsx";

const layer = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  ...(kind === "text" ? { text: { characters: "Hello", font_size: 16, font_id: PINNED_FONT_ID } } : {}),
  ...extra,
});

function makeDocument(overrides: Record<string, unknown> = {}): { document: Document; component: Component; instance: Node } {
  const component: Component = {
    id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
    nodes: [
      layer("card-root", "frame", null, { children: [parseId("box"), parseId("label"), parseId("pic")] }),
      layer("box", "rect", "card-root"),
      layer("label", "text", "card-root"),
      layer("pic", "image", "card-root", { asset_ref: "pic-0" }),
    ],
    overrides_whitelist: ["box.paint", "label.text.characters", "pic.paint", "pic.visible"],
  };
  const instance = layer("inst", "instance", null, { component_ref: parseId("card"), overrides });
  const document: Document = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId("inst")], nodes: [instance] }],
    },
    tokens: [], components: [component],
  };
  return { document, component, instance };
}

function renderPanel(overrides: Record<string, unknown> = {}) {
  const { document, component, instance } = makeDocument(overrides);
  const onSet = vi.fn();
  const onSetMany = vi.fn();
  const onReset = vi.fn();
  render(
    <InstanceLookPanel
      document={document}
      component={component}
      node={instance}
      disabled={false}
      onSet={onSet}
      onSetMany={onSetMany}
      onReset={onReset}
      onError={vi.fn()}
    />,
  );
  return { onSet, onSetMany, onReset };
}

function renderPanelWithReplace() {
  const { document, component, instance } = makeDocument();
  const onReplacePicture = vi.fn(() => Promise.resolve({ ok: true as const }));
  render(
    <InstanceLookPanel
      document={document}
      component={component}
      node={instance}
      disabled={false}
      onSet={vi.fn()}
      onSetMany={vi.fn()}
      onReset={vi.fn()}
      onError={vi.fn()}
      onReplacePicture={onReplacePicture}
    />,
  );
  return { onReplacePicture };
}

describe("InstanceLookPanel", () => {
  it("says how many values changed, also none, so that its row is never empty", () => {
    const { document, component, instance } = makeDocument();
    const { unmount } = render(
      <InstanceLookPanel
        document={document}
        component={component}
        node={instance}
        disabled={false}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        onError={vi.fn()}
      />,
    );
    expect(screen.getByText("Zmienione: 0")).toBeTruthy();
    unmount();
    renderPanel({ "box.paint": { kind: "solid", r: 1, g: 2, b: 3, a: 255 } });
    expect(screen.getByText("Zmienione: 1")).toBeTruthy();
  });

  it("shows the color and the size of letters a token gives in the mode of the place", () => {
    const { document, component, instance } = makeDocument();
    const given = (id: string, kind: string, value: unknown, cold: unknown): Token =>
      ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, collection: parseId("brand"), mode_values: { cold: { value: cold } } }) as Token;
    const style = (font_size: number) => ({ font_family: "Inter", font_size, font_weight: 400, line_height: 24, letter_spacing: 0 });
    document.tokens = [given("ink", "color", { r: 20, g: 40, b: 200, a: 255 }, { r: 1, g: 2, b: 3, a: 255 }), given("body", "typography", style(16), style(22))];
    document.token_collections = [{ id: parseId("brand"), name: "Brand", modes: [{ id: "warm", name: "Warm" }, { id: "cold", name: "Cold" }] }];
    component.nodes[1]!.token_bindings = { fill: parseId("ink") };
    component.nodes[2]!.token_bindings = { typography: parseId("body") };
    const placed = { ...instance, modes: { brand: "cold" } };
    document.manifest.pages[0]!.nodes = [placed];
    render(<InstanceLookPanel document={document} component={component} node={placed} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />);
    const choose = (name: RegExp) => fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name }));
    choose(/^box/);
    expect(screen.getByTestId("instance-look-surface").innerHTML.toLowerCase()).toContain("#010203");
    choose(/^label/);
    expect((screen.getByLabelText("Rozmiar") as HTMLInputElement).value).toBe("22");
  });

  it("lists the pictures by the names people know", () => {
    const { document, component, instance } = makeDocument();
    const file = (sha256: string) => ({ id: `asset-${sha256}`, sha256, mime_type: "image/png", byte_size: 1, url: "data:," });
    render(<InstanceLookPanel document={document} component={component} node={instance} assets={[file("pic-0"), file("pic-1")]} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^pic/ }));
    const list = within(screen.getByTestId("instance-look-picture")).getByRole("combobox") as HTMLSelectElement;
    expect([...list.options].slice(1).map((option) => option.text)).toEqual(["pic", "Obraz 1"]);
  });

  it("keeps a field and what is typed in it while the editor draws itself again", () => {
    const { document, component, instance } = makeDocument();
    const panel = () => (
      <InstanceLookPanel document={{ ...document }} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />
    );
    const view = render(panel());
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^label/ }));
    const field = screen.getByLabelText("Tekst") as HTMLInputElement;
    field.focus();
    fireEvent.change(field, { target: { value: "" } });
    view.rerender(panel());
    expect(screen.getByLabelText("Tekst")).toBe(field);
    expect(field.value).toBe("");
    expect(window.document.activeElement).toBe(field);
  });

  it("lists the layers, marks the changed one, and edits a text layer by override key", () => {
    const { onSet } = renderPanel({ "box.surface.fills": [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }] });
    const tree = screen.getByTestId("instance-look-tree");
    expect(within(tree).getByRole("treeitem", { name: /box, zmieniona/ })).toBeTruthy();
    const labelButton = within(tree).getByRole("treeitem", { name: /^label/ });
    fireEvent.click(labelButton);
    const chars = screen.getByLabelText("Tekst");
    fireEvent.change(chars, { target: { value: "Changed" } });
    fireEvent.keyDown(chars, { key: "Enter" });
    expect(onSet).toHaveBeenCalledWith("label.text.characters", "Changed");
  });

  it("walks the tree with the keyboard and resets a changed list", () => {
    const { onReset } = renderPanel({ "box.surface.fills": [] });
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(screen.getByTestId("instance-look-layer").dataset.path).toBe("card-root/box");
    expect(screen.getByText("Ta lista nie podąża za komponentem.")).toBeTruthy();
    screen.getByRole("button", { name: "Resetuj" }).click();
    expect(onReset).toHaveBeenCalledWith(["box.surface.fills"]);
  });

  it("shows a locked section off", () => {
    const { document, component, instance } = makeDocument();
    component.locked_overrides = ["pic.asset_ref"];
    render(
      <InstanceLookPanel
        document={document}
        component={component}
        node={instance}
        disabled={false}
        onSet={vi.fn()}
        onSetMany={vi.fn()}
        onReset={vi.fn()}
        onError={vi.fn()}
      />,
    );
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^pic/ }));
    expect(screen.getAllByText("Komponent nie pozwala na to.").length).toBeGreaterThan(0);
    expect((screen.getByLabelText("Zamień obrazek") as HTMLSelectElement).disabled).toBe(true);
  });
});

describe("InstanceLookPanel picture file", () => {
  it("offers a file choice beside the picture list and sends the key and file", () => {
    const { onReplacePicture } = renderPanelWithReplace();
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^pic/ }));
    const input = screen.getByTestId("instance-replace-picture-input") as HTMLInputElement;
    expect(input.accept).toContain(".png");
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([1, 2, 3])], "new.png", { type: "image/png" })] } });
    expect(onReplacePicture).toHaveBeenCalledWith("pic.asset_ref", expect.any(File));
  });
});


/** A Card with a nested instance of Chip, so the tree has an expandable row. */
function renderPanelWithNested() {
  const { document, component, instance } = makeDocument();
  const chip: Component = {
    id: parseId("chip"), name: "Chip", root_node_id: parseId("chip-root"),
    nodes: [
      layer("chip-root", "frame", null, { children: [parseId("chip-label")] }),
      layer("chip-label", "text", "chip-root", { text: { characters: "Chip", font_size: 14, font_id: PINNED_FONT_ID } }),
    ],
    overrides_whitelist: ["chip-root.paint"],
  };
  component.nodes = [
    layer("card-root", "frame", null, { children: [parseId("box"), parseId("label"), parseId("pic"), parseId("inner")] }),
    layer("box", "rect", "card-root"),
    layer("label", "text", "card-root"),
    layer("pic", "image", "card-root", { asset_ref: "pic-0" }),
    layer("inner", "instance", "card-root", { component_ref: parseId("chip") }),
  ];
  document.components = [component, chip];
  const onSet = vi.fn();
  render(
    <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={onSet} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
  );
  return { onSet };
}

it("typing stays local until Enter, and Escape takes it back", () => {
    const { onSet } = renderPanel();
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^label/ }));
    const chars = screen.getByLabelText("Tekst") as HTMLInputElement;
    fireEvent.change(chars, { target: { value: "C" } });
    fireEvent.change(chars, { target: { value: "Ch" } });
    fireEvent.change(chars, { target: { value: "Cha" } });
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.keyDown(chars, { key: "Escape" });
    expect(chars.value).toBe("Hello");
    fireEvent.change(chars, { target: { value: "Changed" } });
    fireEvent.keyDown(chars, { key: "Enter" });
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet).toHaveBeenCalledWith("label.text.characters", "Changed");
  });

it("the plain colour changes the paint and never adds a fill", () => {
    const { onSet } = renderPanel();
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    const surface = screen.getByTestId("instance-look-surface");
    const code = surface.querySelector(".lh-colour-code") as HTMLInputElement;
    expect(code).toBeTruthy();
    for (let i = 1; i <= 10; i++) {
      fireEvent.change(code, { target: { value: `#0000${(i * 10).toString(16).padStart(2, "0")}` } });
      fireEvent.keyDown(code, { key: "Enter" });
    }
    expect(onSet).toHaveBeenCalledTimes(10);
    expect(onSet.mock.calls.every(([key]) => key === "box.paint")).toBe(true);
    expect(onSet.mock.calls[9]?.[1]).toEqual({ solid: { r: 0, g: 0, b: 100, a: 255 } });
    expect(onSet.mock.calls.some(([key]) => key === "box.surface.fills")).toBe(false);
  });

it("a style can be taken off: As in the component resets, None writes no style", () => {
    const { document, component, instance } = makeDocument();
    component.nodes[1]!.style = "brand";
    document.styles = [
      { id: parseId("brand"), name: "Brand", kind: "appearance", fills: [{ id: "sf", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 10, g: 160, b: 60, a: 255 } } }] },
    ];
    const onSet = vi.fn();
    const onReset = vi.fn();
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={onSet} onSetMany={vi.fn()} onReset={onReset} onError={vi.fn()} />,
    );
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    const style = screen.getByLabelText("Styl") as HTMLSelectElement;
    expect(style.value).toBe("__component__");
    fireEvent.change(style, { target: { value: "__none__" } });
    expect(onSet).toHaveBeenCalledWith("box.style", null);
    fireEvent.change(style, { target: { value: "__component__" } });
    expect(onReset).toHaveBeenCalledWith(["box.style"]);
  });

it("a lock on a key a style writes keeps the style select off", () => {
    const { document, component, instance } = makeDocument();
    component.locked_overrides = ["box.surface.fills"];
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    expect((screen.getByLabelText("Styl") as HTMLSelectElement).disabled).toBe(true);
  });

it("every key of the allow list has a control on its layer, and the Changed line stands at the head", () => {
    const { document, component, instance } = makeDocument();
    component.overrides_whitelist = ["box.paint", "box.radius", "box.opacity", "label.text.characters", "label.text.font_size", "pic.paint", "pic.asset_ref", "pic.visible"];
    render(
      <InstanceLookPanel document={document} component={component} node={{ ...instance, overrides: { "box.surface.fills": [] } }} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    expect(screen.getByText("Zmienione: 1")).toBeTruthy();
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^box/ }));
    expect(globalThis.document.querySelector('[data-override-key="box.radius"]')).toBeTruthy();
    expect(globalThis.document.querySelector('[data-override-key="box.opacity"]')).toBeTruthy();
    expect(globalThis.document.querySelector('[data-override-key="box.paint"]')).toBeNull();
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^label/ }));
    expect(screen.getByLabelText("Tekst")).toBeTruthy();
    expect(screen.getByLabelText("Rozmiar")).toBeTruthy();
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^pic/ }));
    expect(screen.getByLabelText("Zamień obrazek")).toBeTruthy();
    expect(globalThis.document.querySelector('[data-override-key="pic.visible"]')).toBeNull();
  });

it("the sections stand in layer order and a locked section says so once, at its head", () => {
    const { document, component, instance } = makeDocument();
    component.locked_overrides = ["box.surface.shadows"];
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    const container = globalThis.document.querySelector('[data-testid="instance-look"]')!;
    const blur = container.querySelector('[data-testid="instance-look-effects"]')!;
    const effectStyle = container.querySelector("select[id$='-effect-style']")!;
    const style = [...container.querySelectorAll("select")].find((el) => el.id.endsWith("-style") && !el.id.endsWith("-effect-style"))!;
    expect(blur.compareDocumentPosition(effectStyle) & Node.DOCUMENT_POSITION_CONTAINED_BY).toBeTruthy();
    expect(effectStyle.compareDocumentPosition(style) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const hints = [...container.querySelectorAll("p.lh-inspector-hint")].filter((el) => el.textContent?.includes("Komponent nie pozwala na to."));
    // One note per group that is off, directly under its heading, before its controls.
    expect(hints.length).toBeGreaterThan(0);
    const headings = [...container.querySelectorAll("h3")];
    for (const hint of hints) {
      expect(headings.some((heading) => heading.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    }
  });

it("bare keys of the root layer stand on the root layer", () => {
    const { document, component, instance } = makeDocument();
    component.overrides_whitelist = ["paint", "radius", "token_bindings.fill", "label.text.characters"];
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^card-root/ }));
    expect(globalThis.document.querySelector('[data-override-key="radius"]')).toBeTruthy();
    expect(globalThis.document.querySelector('[data-override-key="token_bindings.fill"]')).toBeTruthy();
    expect(globalThis.document.querySelector('[data-override-key="paint"]')).toBeNull();
  });

it("keeps the chosen layer across a remount", () => {
    const { document, component, instance } = makeDocument();
    const props = { document, component, node: instance, disabled: false, onSet: vi.fn(), onSetMany: vi.fn(), onReset: vi.fn(), onError: vi.fn() };
    const first = render(<InstanceLookPanel {...props} />);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    expect(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }).getAttribute("aria-selected")).toBe("true");
    first.unmount();
    render(<InstanceLookPanel {...props} />);
    expect(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }).getAttribute("aria-selected")).toBe("true");
  });

/** Renders the panel with locks on box lists and the given overrides, choosing box. */
function renderBoxLocked(locks: string[], overrides: Record<string, unknown> = {}) {
  const { document, component, instance } = makeDocument(overrides);
  component.locked_overrides = locks;
  const onSet = vi.fn();
  const onSetMany = vi.fn();
  const onReset = vi.fn();
  render(
    <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={onSet} onSetMany={onSetMany} onReset={onReset} onError={vi.fn()} />,
  );
  fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
  return { onSet, onSetMany, onReset };
}

const LIST_KEYS = ["box.surface.fills", "box.surface.strokes", "box.surface.shadows"];
const listFieldset = (label: string) =>
  screen.getByTestId("instance-look-surface").querySelector(`fieldset[aria-label="${label}"]`) as HTMLFieldSetElement;
it("hides the plain colour under a fill list that comes from the component", () => {
  const { document, component, instance } = makeDocument();
  const box = component.nodes.find((node) => node.id.value === "box")!;
  box.surface = { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }] };
  render(
    <InstanceLookPanel
      document={document}
      component={component}
      node={instance}
      disabled={false}
      onSet={vi.fn()}
      onSetMany={vi.fn()}
      onReset={vi.fn()}
      onError={vi.fn()}
    />,
  );
  const tree = screen.getByTestId("instance-look-tree");
  fireEvent.click(within(tree).getByRole("treeitem", { name: /^box/ }));
  // One colour code: the fill's own. The plain colour stands only when no list is drawn.
  expect(screen.getByTestId("instance-look-surface").querySelectorAll(".lh-colour-code")).toHaveLength(1);
});

// The plain colour is the last row of the fills: take the last colour code, not a fill item's.
const plainColourCode = () => [...screen.getByTestId("instance-look-surface").querySelectorAll(".lh-colour-code")].at(-1) as HTMLInputElement;

describe("per-list locks of the surface", () => {
  it("a lock of one list switches off only that list, in all eight combinations", () => {
    for (let mask = 0; mask < 8; mask++) {
      const locks = LIST_KEYS.filter((_, i) => (mask & (1 << i)) !== 0);
      const { document, component, instance } = makeDocument();
      component.locked_overrides = locks;
      // The fills list stands as a fieldset only while a fill is present.
      component.nodes[1]!.surface = { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 20, g: 40, b: 200, a: 255 } } }] };
      const { unmount } = render(
        <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
      );
      fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
      expect(listFieldset("Wypełnienia").disabled, `fills locked=${locks.includes("box.surface.fills")}`).toBe(locks.includes("box.surface.fills"));
      expect(listFieldset("Obrysy").disabled, `strokes locked=${locks.includes("box.surface.strokes")}`).toBe(locks.includes("box.surface.strokes"));
      expect(listFieldset("Cienie").disabled, `shadows locked=${locks.includes("box.surface.shadows")}`).toBe(locks.includes("box.surface.shadows"));
      // A drawn fill list hides the plain colour altogether, locked or not.
      expect(screen.getByTestId("instance-look-surface").querySelectorAll(".lh-colour-code")).toHaveLength(1);
      unmount();
    }
  });

  it("a note stands inside the section of the changed list and resets only that list", () => {
    const { onReset } = renderBoxLocked([], {
      "box.surface.fills": [],
      "box.surface.strokes": [],
      "box.surface.shadows": [],
    });
    const notes = screen.getAllByText("Ta lista nie podąża za komponentem.") as HTMLElement[];
    expect(notes).toHaveLength(3);
    within(notes[1]!).getByRole("button", { name: "Resetuj" }).click();
    expect(onReset).toHaveBeenCalledWith(["box.surface.strokes"]);
  });

  it("the plain colour alone gets a note that resets only the paint", () => {
    const { onReset } = renderBoxLocked([], { "box.paint": { kind: "solid", r: 1, g: 2, b: 3, a: 255 } });
    const notes = screen.getAllByText("Ta lista nie podąża za komponentem.");
    expect(notes).toHaveLength(1);
    within(notes[0] as HTMLElement).getByRole("button", { name: "Resetuj" }).click();
    expect(onReset).toHaveBeenCalledWith(["box.paint"]);
  });

  it("a value that exists can be reset in a locked section", () => {
    const { onReset } = renderBoxLocked(["box.surface.fills"], { "box.surface.fills": [] });
    const note = screen.getByText("Ta lista nie podąża za komponentem.") as HTMLElement;
    const reset = within(note).getByRole("button", { name: "Resetuj" }) as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    reset.click();
    expect(onReset).toHaveBeenCalledWith(["box.surface.fills"]);
    expect((screen.getByRole("button", { name: "Resetuj warstwę" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Resetuj" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("each group has a heading, and a locked group's note stands under its heading", () => {
    const { document, component, instance } = makeDocument();
    component.locked_overrides = ["box.surface.shadows", "box.style"];
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    const shadowHeading = screen.getByRole("heading", { name: "Cienie" });
    const hint = screen.getAllByText("Komponent nie pozwala na to.").find((el) => shadowHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(hint).toBeTruthy();
    expect((listFieldset("Cienie") as HTMLFieldSetElement).getAttribute("aria-describedby")).toBe((hint as HTMLElement).id);
    const styleHeading = screen.getByRole("heading", { name: "Styl" });
    expect(styleHeading).toBeTruthy();
    const styleHint = screen.getAllByText("Komponent nie pozwala na to.").find((el) => styleHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(styleHint).toBeTruthy();
    expect(screen.getByLabelText("Styl")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rozmycie" })).toBeTruthy();
  });

  it("carries the chosen layer when the document makes a new node object", () => {
    const { document, component, instance } = makeDocument();
    const props = { document, component, disabled: false, onSet: vi.fn(), onSetMany: vi.fn(), onReset: vi.fn(), onError: vi.fn() };
    const { rerender, unmount } = render(<InstanceLookPanel {...props} node={instance} />);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    // A change of the document makes a new node object: the choice carries along with it.
    const changed = { ...instance, overrides: { "box.surface.fills": [] } };
    rerender(<InstanceLookPanel {...props} node={changed} />);
    expect(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }).getAttribute("aria-selected")).toBe("true");
    unmount();
    render(<InstanceLookPanel {...props} node={changed} />);
    expect(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }).getAttribute("aria-selected")).toBe("true");
  });

  it.each([["with the instance", false], ["after the instance", true]])("goes to the layer in the same place when another variant arrives %s", (_, late) => {
    const { document, component, instance } = makeDocument();
    // The same names and kinds, with ids of its own.
    const other = JSON.parse(JSON.stringify(component).replaceAll('"value":"', '"value":"other-')) as typeof component;
    const props = { disabled: false, onSet: vi.fn(), onSetMany: vi.fn(), onReset: vi.fn(), onError: vi.fn() };
    const both = { ...document, components: [...document.components, other] };
    const { rerender } = render(<InstanceLookPanel {...props} document={both} component={component} node={instance} />);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }));
    const switched = { ...instance, component_ref: other.id };
    if (late) rerender(<InstanceLookPanel {...props} document={both} component={component} node={switched} />);
    rerender(<InstanceLookPanel {...props} document={both} component={other} node={switched} />);
    expect(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^box/ }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("InstanceLookPanel tree", () => {
  it("is a tree with one Tab stop, levels and expanded state", () => {
    renderPanelWithNested();
    const tree = screen.getByTestId("instance-look-tree");
    expect(tree.getAttribute("role")).toBe("tree");
    const box = within(tree).getByRole("treeitem", { name: /^box/ });
    expect(box.getAttribute("aria-level")).toBe("2");
    expect(box.getAttribute("aria-selected")).toBe("false");
    const inner = within(tree).getByRole("treeitem", { name: /^inner/ });
    expect(inner.getAttribute("aria-expanded")).toBe("true");
    const tabbable = within(tree).getAllByRole("treeitem").filter((item) => item.getAttribute("tabindex") === "0");
    expect(tabbable).toHaveLength(1);
    expect(tree.textContent).not.toContain("▸");
    expect(tree.textContent).not.toContain("▾");
  });

  it("opens and closes by ArrowRight and ArrowLeft", () => {
    renderPanelWithNested();
    const tree = screen.getByTestId("instance-look-tree");
    const inner = within(tree).getByRole("treeitem", { name: /^inner/ });
    fireEvent.click(inner);
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(within(tree).queryByRole("treeitem", { name: /^chip-root/ })).toBeNull();
    expect(within(tree).getByRole("treeitem", { name: /^inner/ }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(within(tree).getByRole("treeitem", { name: /^chip-root/ })).toBeTruthy();
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(screen.getByTestId("instance-look-layer").dataset.path).toBe("card-root/inner/chip-root");
  });

  it("counts the step from one row to the next, gap included, so End lands on the last row", async () => {
    const { document, component, instance } = makeDocument();
    component.nodes = [
      layer("card-root", "frame", null, { children: Array.from({ length: 120 }, (_, i) => parseId(`r${i}`)) }),
      ...Array.from({ length: 120 }, (_, i) => layer(`r${i}`, "rect", "card-root")),
    ];
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^card-root/ }));
    fireEvent.scroll(tree, { target: { scrollTop: 300 } });
    // Step is row height 28 plus the 2 px gap: the first drawn row is rows[6], not rows[10].
    expect(tree.querySelector("[data-path]")?.getAttribute("data-path")).toBe("card-root/r5");
    expect((tree.firstElementChild!.firstElementChild as HTMLDivElement).style.height).toBe("180px");
    fireEvent.keyDown(tree, { key: "End" });
    await vi.waitFor(() => expect(globalThis.document.activeElement?.getAttribute("data-path")).toBe("card-root/r119"));
    expect(within(tree).getByRole("treeitem", { name: /^r119/ })).toBeTruthy();
  });

  it("walks 120 layers by arrow keys and keeps the focus on a drawn row", async () => {
    const { document, component, instance } = makeDocument();
    component.nodes = [
      layer("card-root", "frame", null, { children: Array.from({ length: 120 }, (_, i) => parseId(`r${i}`)) }),
      ...Array.from({ length: 120 }, (_, i) => layer(`r${i}`, "rect", "card-root")),
    ];
    const onSet = vi.fn();
    render(
      <InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={onSet} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />,
    );
    const tree = screen.getByTestId("instance-look-tree");
    fireEvent.click(within(tree).getByRole("treeitem", { name: /^card-root/ }));
    for (let i = 0; i < 119; i++) fireEvent.keyDown(tree, { key: "ArrowDown" });
    await vi.waitFor(() => expect(globalThis.document.activeElement?.getAttribute("data-path")).toBe("card-root/r118"));
    expect(screen.getByTestId("instance-look-layer").dataset.path).toBe("card-root/r118");
    for (let i = 0; i < 5; i++) fireEvent.keyDown(tree, { key: "ArrowUp" });
    await vi.waitFor(() => expect(globalThis.document.activeElement?.getAttribute("data-path")).toBe("card-root/r113"));
  });
});

describe("InstanceLookPanel language of the letters", () => {
  const open = (characters: string, extra: { overrides?: Record<string, unknown>; allowed?: boolean } = {}) => {
    const { document, component, instance } = makeDocument(extra.overrides);
    component.nodes[2]!.text!.characters = characters;
    component.overrides_whitelist.push(...["font_size", "align", "line_height", "letter_spacing", ...(extra.allowed === false ? [] : ["language"])].map((key) => `label.text.${key}`));
    const onSet = vi.fn();
    const onReset = vi.fn();
    render(<InstanceLookPanel document={document} component={component} node={instance} disabled={false} onSet={onSet} onSetMany={vi.fn()} onReset={onReset} onError={vi.fn()} />);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^label/ }));
    return { onSet, onReset };
  };
  const select = () => screen.queryByLabelText("Język znaków") as HTMLSelectElement | null;
  const group = () => window.document.querySelector('[data-group="text-size"]')!.textContent;

  it("is not offered for Latin letters", () => {
    open("Hello", { allowed: false });
    expect(select()).toBeNull();
    expect(group()).not.toContain("Komponent nie pozwala na to.");
  });

  it("writes the chosen language and takes it back to the component's", () => {
    const { onSet, onReset } = open("かな");
    expect([...select()!.options].map((option) => option.textContent)).toEqual(["Z komponentu", "Chiński (uproszczony)", "Chiński (tradycyjny)", "Japoński", "Koreański"]);
    fireEvent.change(select()!, { target: { value: "ko" } });
    expect(onSet).toHaveBeenCalledWith("label.text.language", "ko");
    fireEvent.change(select()!, { target: { value: "" } });
    expect(onReset).toHaveBeenCalledWith(["label.text.language"]);
  });

  it("is offered once a language is set, whatever the letters", () => {
    open("Hello", { overrides: { "label.text.language": "ja" } });
    expect(select()!.value).toBe("ja");
  });

  it("stays off where the component does not allow it", () => {
    open("かな", { allowed: false });
    expect(select()!.disabled).toBe(true);
    expect(group()).toContain("Komponent nie pozwala na to.");
  });
});

describe("the note that the component does not allow something", () => {
  /** A component that allows nothing, as a file made by hand or an old library may: every section of its frame is off. */
  function renderNothingAllowed() {
    const { document, component, instance } = makeDocument();
    const closed = { ...component, overrides_whitelist: [] };
    render(<InstanceLookPanel document={{ ...document, components: [closed] }} component={closed} node={instance} disabled={false} onSet={vi.fn()} onSetMany={vi.fn()} onReset={vi.fn()} onError={vi.fn()} />);
  }
  const words = "The component does not allow this.";
  beforeEach(() => setLocale("en"));
  const describedBy = (element: Element) => (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => window.document.getElementById(id)?.textContent ?? "");

  it("is said aloud once, though every section of the frame carries it", () => {
    renderNothingAllowed();
    const notes = screen.getAllByText(words);
    expect(notes.length).toBe(5);
    expect(notes.filter((note) => note.getAttribute("role") === "status")).toEqual([notes[0]]);
  });

  it("is the description of the group of every field that is off, once for each", () => {
    renderNothingAllowed();
    const groups = screen.getByTestId("instance-look").querySelectorAll('[role="group"][aria-describedby], fieldset[aria-describedby]');
    expect([...groups].map(describedBy)).toEqual([[words], [words], [words], [words], [words]]);
    for (const note of screen.getAllByText(words)) expect(screen.getByTestId("instance-look").querySelectorAll(`[aria-describedby="${note.id}"]`).length).toBe(1);
  });
});
