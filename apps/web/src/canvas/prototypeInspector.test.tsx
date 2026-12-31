// Prototype inspector section and canvas overlay.
import { describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import { withoutLayer } from "../../../../packages/core/src/danglingFixture.ts";
import { PrototypeInspector } from "./PrototypeInspector.tsx";
import { PrototypeOverlay, borderPointToward, prototypeOverlayShapes } from "./prototypeOverlay.tsx";
import { setPrototypeSectionOpen } from "./prototypeUiState.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

function node(id: string, kind: "frame" | "rect", parent: string | null, children: string[], x = 0): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x, y: 0, width: 100, height: 60, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as unknown as Node;
}

function makeDoc(): Document {
  const nodes = [node("fa", "frame", null, ["btn"]), node("btn", "rect", "fa", []), node("fb", "frame", null, [], 300)];
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "S", nodes, ordered_root_ids: [parseId("fa"), parseId("fb")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

/** Applies the built batch to a real store, like the editor does, and re-renders from the result. */
function setup(selected: string) {
  const store = new DocumentStore({ document: makeDoc() });
  const applied: unknown[] = [];
  const apply = vi.fn((built: NodeCommandResult) => {
    if (!built.ok) return false;
    applied.push(built.batch.operations[0]);
    return store.applyBatch(built.batch).ok;
  });
  const view = (doc: Document) => {
    const page = doc.manifest.pages[0]!;
    return <PrototypeInspector document={doc} page={page} node={page.nodes.find((n) => n.id.value === selected)!} disabled={false} apply={apply} />;
  };
  const utils = render(view(store.getDocument()));
  const refresh = () => utils.rerender(view(store.getDocument()));
  return { store, apply, applied, refresh };
}

describe("PrototypeInspector", () => {
  it("adds a click link to the chosen frame as one validated command, then removes it", async () => {
    const user = userEvent.setup();
    const { store, applied, refresh } = setup("btn");
    expect(screen.getByTestId("prototype-no-links")).toBeInTheDocument();
    // Filled fields would look like a link that is already there: they come with the button.
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("prototype-open-form"));
    expect(screen.getByTestId("prototype-action")).toHaveFocus();
    await user.selectOptions(screen.getByTestId("prototype-target"), "fb");
    await user.click(screen.getByTestId("prototype-add"));
    expect(applied[0]).toMatchObject({ kind: "CreatePrototypeLink", source_node_id: { value: "btn" }, trigger: "click", target_frame_id: { value: "fb" } });
    expect(store.getDocument().manifest.pages[0]!.prototype?.links).toHaveLength(1);
    refresh();
    expect(screen.getByTestId("prototype-links")).toHaveTextContent("Kliknięcie → fb");
    const linkId = store.getDocument().manifest.pages[0]!.prototype!.links[0]!.id.value;
    await user.click(screen.getByTestId(`prototype-remove-${linkId}`));
    expect(store.getDocument().manifest.pages[0]!.prototype).toBeUndefined();
  });

  it("adds an overlay link with its settings, and a close link that targets the layer's own frame", async () => {
    const user = userEvent.setup();
    const { store, refresh } = setup("btn");
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.selectOptions(screen.getByTestId("prototype-action"), "open_overlay");
    await user.selectOptions(screen.getByTestId("prototype-target"), "fb");
    await user.selectOptions(screen.getByTestId("prototype-overlay-position"), "bottom");
    await user.click(screen.getByTestId("prototype-overlay-outside"));
    await user.click(screen.getByTestId("prototype-add"));
    refresh();
    // The form closes with the link that it made, and the next one begins with the same button.
    expect(screen.queryByTestId("prototype-add")).not.toBeInTheDocument();
    expect(screen.getByTestId("prototype-open-form")).toHaveFocus();
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.selectOptions(screen.getByTestId("prototype-action"), "close_overlay");
    expect(screen.queryByTestId("prototype-target")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("prototype-add"));
    refresh();
    const links = store.getDocument().manifest.pages[0]!.prototype!.links;
    expect(links[0]).toMatchObject({
      action: "open_overlay",
      target_frame_id: { value: "fb" },
      overlay: { modal: true, position: "bottom", close_on_outside_click: true },
    });
    expect(links[1]).toMatchObject({ action: "close_overlay", target_frame_id: { value: "fa" } });
    expect(links[1]!.overlay).toBeUndefined();
    expect(screen.getByTestId("prototype-links")).toHaveTextContent("Kliknięcie → nakładka: fb");
    expect(screen.getByTestId("prototype-links")).toHaveTextContent("Kliknięcie → zamknij nakładkę");
  });

  it("after_delay needs a delay in range", async () => {
    const user = userEvent.setup();
    const { store, apply } = setup("btn");
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.selectOptions(screen.getByTestId("prototype-trigger"), "after_delay");
    const delay = screen.getByTestId("prototype-delay");
    await user.clear(delay);
    await user.type(delay, "50");
    await user.click(screen.getByTestId("prototype-add"));
    expect(screen.getByRole("alert")).toHaveTextContent("od 100 do 60000 ms");
    expect(apply).not.toHaveBeenCalled();
    await user.clear(delay);
    await user.type(delay, "800");
    await user.click(screen.getByTestId("prototype-add"));
    expect(store.getDocument().manifest.pages[0]!.prototype?.links[0]).toMatchObject({ trigger: "after_delay", delay_ms: 800 });
  });

  it("Escape and Cancel close the form without a link, and give the focus back", async () => {
    const user = userEvent.setup();
    const { apply } = setup("btn");
    for (const close of [() => user.keyboard("{Escape}"), () => user.click(screen.getByRole("button", { name: "Anuluj" }))]) {
      await user.click(screen.getByTestId("prototype-open-form"));
      await close();
      expect(screen.queryByTestId("prototype-add")).not.toBeInTheDocument();
      expect(screen.getByTestId("prototype-open-form")).toHaveFocus();
    }
    expect(apply).not.toHaveBeenCalled();
  });

  it("changes a link in its own row, in one step that one undo takes back", async () => {
    const user = userEvent.setup();
    const { store, apply, refresh } = setup("btn");
    const links = () => store.getDocument().manifest.pages[0]!.prototype!.links;
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.selectOptions(screen.getByTestId("prototype-action"), "open_overlay");
    await user.selectOptions(screen.getByTestId("prototype-target"), "fb");
    await user.selectOptions(screen.getByTestId("prototype-overlay-position"), "bottom");
    await user.selectOptions(screen.getByTestId("prototype-transition"), "dissolve");
    await user.click(screen.getByTestId("prototype-add"));
    refresh();
    const before = structuredClone(links()[0]!);

    await user.click(screen.getByTestId(`prototype-edit-${before.id.value}`));
    // The fields say what the link is now, and the keyboard is in the first of them.
    expect(screen.getByTestId("prototype-action")).toHaveFocus();
    expect(screen.getByTestId("prototype-action")).toHaveValue("open_overlay");
    expect(screen.getByTestId("prototype-target")).toHaveValue("fb");
    expect(screen.getByTestId("prototype-overlay-position")).toHaveValue("bottom");
    expect(screen.getByTestId("prototype-transition")).toHaveValue("dissolve");
    expect(screen.getByRole("group", { name: "Zmień link" })).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId("prototype-action"), "navigate");
    await user.click(screen.getByRole("button", { name: "Zapisz link" }));
    refresh();
    expect(links()).toHaveLength(1);
    expect(links()[0]).toMatchObject({ target_frame_id: { value: "fb" }, trigger: "click", transition: before.transition });
    expect(links()[0]!.overlay).toBeUndefined();
    expect(apply).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId(`prototype-edit-${links()[0]!.id.value}`)).toHaveFocus();

    expect(store.undo().ok).toBe(true);
    expect(links()).toEqual([before]);
  });

  it("Escape leaves the link as it was and goes back to its row", async () => {
    const user = userEvent.setup();
    const { store, apply, refresh } = setup("btn");
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.click(screen.getByTestId("prototype-add"));
    refresh();
    const link = store.getDocument().manifest.pages[0]!.prototype!.links[0]!.id.value;
    await user.click(screen.getByTestId(`prototype-edit-${link}`));
    await user.selectOptions(screen.getByTestId("prototype-target"), "fb");
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("prototype-add")).not.toBeInTheDocument();
    expect(screen.getByTestId(`prototype-edit-${link}`)).toHaveFocus();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("offers 'Set as start screen' only on a frame and toggles it", async () => {
    const user = userEvent.setup();
    const { store, refresh } = setup("fa");
    await user.click(screen.getByTestId("prototype-start-toggle"));
    expect(store.getDocument().manifest.pages[0]!.prototype?.start_frame_id?.value).toBe("fa");
    refresh();
    expect(screen.getByTestId("prototype-is-start")).toBeInTheDocument();
    await user.click(screen.getByTestId("prototype-start-toggle"));
    expect(store.getDocument().manifest.pages[0]!.prototype).toBeUndefined();
  });

  it("has no start-frame button on a layer that is not a frame", () => {
    setup("btn");
    expect(screen.queryByTestId("prototype-start-toggle")).not.toBeInTheDocument();
  });

  it("shows a dangling target with an error and keeps the link removable", () => {
    const doc = makeDoc();
    const page = doc.manifest.pages[0]!;
    page.prototype = {
      links: [{ id: parseId("l1"), source_node_id: parseId("btn"), trigger: "click", target_frame_id: parseId("gone") }],
    };
    render(<PrototypeInspector document={doc} page={page} node={page.nodes[1]!} disabled={false} apply={() => true} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Ekran docelowy został usunięty");
    expect(screen.getByTestId("prototype-remove-l1")).toBeEnabled();
    expect(screen.getByTestId("prototype-edit-l1")).toBeEnabled();
  });
});

describe("PrototypeInspector, a link with a gone end", () => {
  it("says it in words, never by an id", () => {
    const doc = makeDoc();
    const page = doc.manifest.pages[0]!;
    page.prototype = {
      links: [
        { id: parseId("l1"), source_node_id: parseId("btn"), trigger: "click", target_frame_id: parseId("zz-gone-frame") },
        { id: parseId("l2"), source_node_id: parseId("btn"), trigger: "hover", target_frame_id: parseId("fa"), action: "set_variant", variant_change: { instance_node_id: parseId("zz-gone-instance"), values: { state: "on" } } },
      ],
    };
    render(<PrototypeInspector document={doc} page={page} node={page.nodes[1]!} disabled={false} apply={() => true} />);
    const list = screen.getByTestId("prototype-links");
    expect(list).not.toHaveTextContent("zz-gone");
    expect(list).toHaveTextContent("Kliknięcie → usunięta ramka");
    expect(list).toHaveTextContent("wariant usunięta warstwa: state = on");
  });
});

describe("PrototypeOverlay", () => {
  const page = () => {
    const p = makeDoc().manifest.pages[0]!;
    p.prototype = {
      links: [
        { id: parseId("l1"), source_node_id: parseId("btn"), trigger: "click", target_frame_id: parseId("fb") },
        { id: parseId("l2"), source_node_id: parseId("btn"), trigger: "hover", target_frame_id: parseId("gone") },
      ],
    };
    return p;
  };
  const boxes: Record<string, { x: number; y: number; width: number; height: number }> = {
    btn: { x: 10, y: 10, width: 40, height: 20 },
    fb: { x: 300, y: 0, width: 100, height: 60 },
  };
  const boxForNode = (id: string) => boxes[id] ?? null;

  it("draws only while the Prototype section is open, with an arrow per live link and a dangling mark", () => {
    const camera = { x: 0, y: 0, zoom: 2 };
    render(<PrototypeOverlay page={page()} camera={camera} boxForNode={boxForNode} selection={["btn"]} />);
    expect(screen.queryByTestId("prototype-overlay")).not.toBeInTheDocument();
    act(() => setPrototypeSectionOpen(true));
    const overlay = screen.getByTestId("prototype-overlay");
    const hotspots = overlay.querySelectorAll("[data-link-hotspot]");
    expect(hotspots).toHaveLength(2);
    expect(hotspots[0]).toHaveAttribute("x", "20");
    expect(hotspots[0]).toHaveAttribute("width", "80");
    expect(overlay.querySelectorAll("[data-link-arrow]")).toHaveLength(1);
    expect(overlay.querySelector('[data-link-id="l2"]')).toHaveAttribute("data-dangling", "true");
    act(() => setPrototypeSectionOpen(false));
    expect(screen.queryByTestId("prototype-overlay")).not.toBeInTheDocument();
  });

  it("geometry helpers", () => {
    expect(prototypeOverlayShapes(page(), boxForNode).map((s) => [s.linkId, s.target === null])).toEqual([["l1", false], ["l2", true]]);
    expect(borderPointToward({ x: 0, y: 0, width: 100, height: 50 }, { x: 300, y: 25 })).toEqual({ x: 100, y: 25 });
  });
});

describe("PrototypeInspector variant changes and transitions", () => {
  function setupState() {
    const base = makeDoc();
    const page = base.manifest.pages[0]!;
    const instance = { ...node("sw", "rect", "fa", []), kind: "instance", component_ref: parseId("toggle") } as Node;
    // The instance sits in a frame nested in screen "fa": still inside the screen.
    const inner = node("inner", "frame", "fa", ["sw"]);
    instance.parent_id = parseId("inner");
    page.nodes[0]!.children.push(parseId("inner"));
    page.nodes.push(inner, instance);
    const root = node("toggle-root", "frame", null, []);
    base.components = [{
      id: parseId("toggle"), name: "Toggle", root_node_id: parseId("toggle-root"), nodes: [root], overrides_whitelist: [],
      variant_axes: [{ name: "state", values: ["off", "on"], default_value: "off" }],
      variants: [{ combination: { state: "off" }, properties: {} }, { combination: { state: "on" }, properties: {} }],
    }];
    const store = new DocumentStore({ document: base });
    const apply = vi.fn((built: NodeCommandResult) => built.ok && store.applyBatch(built.batch).ok);
    const view = () => {
      const doc = store.getDocument();
      const current = doc.manifest.pages[0]!;
      return <PrototypeInspector document={doc} page={current} node={current.nodes.find((n) => n.id.value === "btn")!} disabled={false} apply={apply} />;
    };
    const utils = render(view());
    return { store, apply, refresh: () => utils.rerender(view()) };
  }

  it("adds a variant change with the 200 ms dissolve default and validates the duration", async () => {
    const user = userEvent.setup();
    const { store, apply, refresh } = setupState();
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.selectOptions(screen.getByTestId("prototype-action"), "set_variant");
    expect(screen.queryByTestId("prototype-target")).not.toBeInTheDocument();
    expect(screen.getByTestId("prototype-variant-axis-state")).toHaveValue("on");
    await user.selectOptions(screen.getByTestId("prototype-transition"), "dissolve");
    const duration = screen.getByTestId("prototype-transition-duration");
    expect(duration).toHaveValue("200");
    await user.clear(duration);
    await user.type(duration, "50");
    await user.click(screen.getByTestId("prototype-add"));
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("od 100 do 1000 ms");
    await user.clear(duration);
    await user.type(duration, "300");
    await user.click(screen.getByTestId("prototype-add"));
    expect(store.getDocument().manifest.pages[0]!.prototype!.links[0]).toMatchObject({
      action: "set_variant",
      target_frame_id: { value: "fa" },
      variant_change: { instance_node_id: { value: "sw" }, values: { state: "on" } },
      transition: { kind: "dissolve", duration_ms: 300, easing: "ease_in_out" },
    });
    refresh();
    expect(screen.getByTestId("prototype-links")).toHaveTextContent("Kliknięcie → wariant sw: state = on (przenikanie 300 ms)");
  });

  it("asks for a value; a deleted instance takes its link, and a file that holds such a link reports it", async () => {
    const user = userEvent.setup();
    const { store, apply, refresh } = setupState();
    await user.click(screen.getByTestId("prototype-open-form"));
    await user.selectOptions(screen.getByTestId("prototype-action"), "set_variant");
    await user.selectOptions(screen.getByTestId("prototype-variant-axis-state"), "");
    await user.click(screen.getByTestId("prototype-add"));
    expect(apply).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Wybierz co najmniej jedną wartość wariantu.");
    await user.selectOptions(screen.getByTestId("prototype-variant-axis-state"), "on");
    await user.click(screen.getByTestId("prototype-add"));
    act(() => {
      store.applyBatch({
        expected_revision: store.getDocument().manifest.revision,
        operations: [{ kind: "DeleteNode", id: parseId("sw") }],
      });
      refresh();
    });
    expect(screen.queryByTestId("prototype-links")).not.toBeInTheDocument();
    expect(store.getDocument().manifest.pages[0]!.prototype).toBeUndefined();
    // A file written before removing a layer took its links with it.
    store.undo();
    const written = withoutLayer(store.getDocument(), "sw");
    cleanup();
    const page = written.manifest.pages[0]!;
    render(<PrototypeInspector document={written} page={page} node={page.nodes.find((n) => n.id.value === "btn")!} disabled={false} apply={() => true} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Instancja do zmiany już nie istnieje.");
  });
});

// V5-F08: the frames that links connect are arranged from here as well as from the command palette.
describe("PrototypeInspector, arrange by links", () => {
  const view = (doc: Document, onArrange: () => void) => {
    const page = doc.manifest.pages[0]!;
    return <PrototypeInspector document={doc} page={page} node={page.nodes[1]!} disabled={false} apply={() => false} onArrange={onArrange} />;
  };

  it("has the button only when the page has a link", async () => {
    const user = userEvent.setup();
    const onArrange = vi.fn();
    const doc = makeDoc();
    const { rerender } = render(view(doc, onArrange));
    expect(screen.queryByTestId("prototype-arrange")).not.toBeInTheDocument();
    doc.manifest.pages[0]!.prototype = { links: [{ id: parseId("l1"), source_node_id: parseId("btn"), trigger: "click", target_frame_id: parseId("fb") }] };
    rerender(view({ ...doc }, onArrange));
    await user.click(screen.getByTestId("prototype-arrange"));
    expect(onArrange).toHaveBeenCalledOnce();
  });
});
