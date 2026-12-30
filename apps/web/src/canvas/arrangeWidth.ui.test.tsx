// "Arrange a width": the window. The engine is the real one; the pictures of jsdom have no size, so they are drawn
// at the width of the view.
import * as React from "react";
import fs from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandError, DocumentStore, fromJson, parseId, toJson, type Document, type Node } from "@layouthero/core";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";
import { words } from "../test/realDoc.ts";
import { ArrangeWidthDialog } from "./ArrangeWidthDialog.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import type { CanvasBatch } from "./types.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const engine = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

const padding = (value: number) => ({ top: value, right: value, bottom: value, left: value });
const PHONE = { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 640 };

/** A screen of 1440 px: a large heading, a row of three cards, a long line and a locked row. */
function design(extra: Node[] = [], width = 1440): Document {
  const children = ["heading", "cards", "line", "kept", ...extra.map((node) => node.id.value)];
  const nodes: Node[] = [
    boxNode("Home", null, children, {
      geometry: { x: 0, y: 0, width, height: 900, rotation: 0 },
      size_mode: ["fixed", "hug"],
      layout: { kind: "column", gap: 48, padding: padding(48), align: "start" },
    }),
    boxNode("heading", "Home", [], { kind: "text", geometry: { x: 0, y: 0, width: 800, height: 60, rotation: 0 }, size_mode: ["hug", "hug"], ...words("Everything for your team", 48) }),
    boxNode("cards", "Home", ["a", "b", "c"], { size_mode: ["fill", "hug"], layout: { kind: "row", gap: 24, padding: padding(0), align: "start" } }),
    ...["a", "b", "c"].map((id) => boxNode(id, "cards", [], { geometry: { x: 0, y: 0, width: 300, height: 100, rotation: 0 } })),
    boxNode("line", "Home", [], { geometry: { x: 0, y: 0, width: 600, height: 20, rotation: 0 } }),
    boxNode("kept", "Home", [], { locked: true, geometry: { x: 0, y: 0, width: 900, height: 20, rotation: 0 } }),
    ...extra,
  ];
  const document = boxDocument(nodes);
  document.manifest.breakpoints = [PHONE];
  return fromJson(toJson(document));
}

let store: DocumentStore;
let batches: CanvasBatch[];
let shown: string[];
let closed: number;
let refuse: string | null;
let replaceDocument: (document: Document) => void;

function Harness({ loadRenderer = engine }: { loadRenderer?: typeof engine }) {
  const [document, setDocument] = React.useState(() => store.getDocument());
  const [open, setOpen] = React.useState(false);
  replaceDocument = (next) => setDocument(next);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      {open ? (
        <ArrangeWidthDialog
          document={document}
          pageId="pg"
          rangeId="phone"
          selection={[]}
          assetUrls={{}}
          loadRenderer={loadRenderer}
          onApply={(batch) => {
            batches.push(batch);
            if (refuse) return { ok: false, error: new CommandError("VALIDATION", refuse) };
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
          onApplied={() => setOpen(false)}
          onShowLayer={(id) => {
            shown.push(id);
            setOpen(false);
          }}
          onClose={() => {
            closed += 1;
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

async function open(document = design(), loadRenderer = engine) {
  store = new DocumentStore({ document });
  batches = [];
  shown = [];
  closed = 0;
  refuse = null;
  const user = userEvent.setup();
  render(<Harness loadRenderer={loadRenderer} />);
  await user.click(screen.getByRole("button", { name: "open" }));
  await screen.findByRole("dialog", { name: "Arrange a width" });
  await waitFor(() => expect(screen.queryByText("Arranging…")).toBeNull());
  return user;
}

const applyButton = () => screen.getByTestId("arrange-apply");
const group = (name: string) => screen.getByRole("group", { name });

withWasm("Arrange a width", () => {
  beforeAll(() => setLocale("en"));

  it("lists the changes by layer, in the order of the layers, all ticked, and says the screen", async () => {
    await open();
    expect(screen.getByRole("heading", { name: "Home at 390 px (Phone)" })).toHaveFocus();
    const groups = screen.getAllByRole("group").filter((element) => element.tagName === "FIELDSET");
    expect(groups.map((element) => element.querySelector("legend")!.textContent)).toEqual(["Home", "heading", "cards", "line"]);
    expect(within(group("Home")).getByRole("checkbox", { name: "Padding 48 → 16" })).toBeChecked();
    expect(within(group("Home")).getByRole("checkbox", { name: "Gap 48 → 16" })).toBeChecked();
    expect(within(group("heading")).getByRole("checkbox", { name: "Text 48 → 36" })).toBeChecked();
    expect(within(group("line")).getByRole("checkbox", { name: "Width 600 → fills the room" })).toBeChecked();
    const all = screen.getAllByRole("checkbox");
    expect(applyButton()).toHaveTextContent(`Apply ${all.length} changes`);
    expect(screen.getByText(`${all.length} of ${all.length} changes chosen`)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Now: Home at 390 px" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "After: Home at 390 px" })).toBeInTheDocument();
  });

  it("uses the Now layout to start planning the changes", async () => {
    const sourceLayout = vi.fn();
    const loadRenderer = async () => {
      const renderer = await engine();
      const projectFrame = renderer.projectFrame!;
      renderer.projectFrame = (document, width, height, options) => {
        if (options?.raster === false && document.manifest.pages[0]!.nodes.every((node) => !node.width_overrides)) sourceLayout();
        return projectFrame(document, width, height, options);
      };
      return renderer;
    };

    await open(design(), loadRenderer);
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
    expect(sourceLayout).toHaveBeenCalledTimes(1);
  });

  it("applies what stays ticked as one batch and one undo step", async () => {
    const user = await open();
    const before = toJson(store.getDocument());
    const revision = store.getRevision();
    const all = screen.getAllByRole("checkbox").length;
    await user.click(screen.getByRole("checkbox", { name: "Text 48 → 36" }));
    expect(applyButton()).toHaveTextContent(`Apply ${all - 1} changes`);
    await user.click(applyButton());
    expect(batches).toHaveLength(1);
    expect(batches[0]!.operations.every((op) => op.kind === "SetWidthOverride")).toBe(true);
    expect(batches[0]!.history_label).toBe("Arranged Home for Phone");
    expect(store.getRevision()).toBe(revision + 1);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes.find((n) => n.id.value === "heading")!.width_overrides?.[0]?.set.text).toBeUndefined();
    expect(nodes.find((n) => n.id.value === "Home")!.width_overrides?.[0]?.set.layout).toMatchObject({ padding: padding(16), gap: 16 });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toEqual(fromJson(before).manifest.pages[0]!.nodes);
  });

  it("turns Apply off when nothing is ticked", async () => {
    const user = await open();
    for (const box of screen.getAllByRole("checkbox")) await user.click(box);
    expect(applyButton()).toBeDisabled();
    expect(applyButton()).toHaveTextContent("Apply 0 changes");
    expect(screen.getByText(/^0 of \d+ changes chosen$/)).toBeInTheDocument();
  });

  it("names what it does not arrange, why, and shows the layer", async () => {
    const user = await open();
    const skipped = screen.getByTestId("arrange-skipped");
    expect(skipped).toHaveTextContent("kept");
    expect(skipped).toHaveTextContent("Locked. Unlock it to arrange it.");
    await user.click(within(skipped).getByRole("button", { name: "Show kept" }));
    expect(shown).toEqual(["kept"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("proposes again when the document changes, and keeps the ticks of what is still there", async () => {
    const user = await open();
    await user.click(screen.getByRole("checkbox", { name: "Text 48 → 36" }));
    const added = design([boxNode("banner", "Home", [], { geometry: { x: 0, y: 0, width: 700, height: 20, rotation: 0 } })]);
    act(() => replaceDocument(added));
    expect(await screen.findByRole("group", { name: "banner" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Text 48 → 36" })).not.toBeChecked();
    expect(within(group("banner")).getByRole("checkbox")).toBeChecked();
  });

  it("shows a refused batch in plain words and keeps the ticks", async () => {
    const user = await open();
    await user.click(screen.getByRole("checkbox", { name: "Text 48 → 36" }));
    refuse = "The project changed in another tab.";
    await user.click(applyButton());
    expect(screen.getByRole("alert")).toHaveTextContent("The project changed in another tab.");
    expect(screen.getByRole("checkbox", { name: "Text 48 → 36" })).not.toBeChecked();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes on Escape and gives the focus back to the button it was opened from", async () => {
    const user = await open();
    await user.tab();
    await user.keyboard("{Escape}");
    expect(closed).toBe(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "open" })).toHaveFocus();
  });

  it("ticks with Space and marks the layer of the focused row in both pictures", async () => {
    const user = await open();
    const box = screen.getByRole("checkbox", { name: "Text 48 → 36" });
    act(() => box.focus());
    expect(screen.getByTestId("arrange-now-mark")).toBeInTheDocument();
    expect(screen.getByTestId("arrange-after-mark")).toBeInTheDocument();
    await user.keyboard(" ");
    expect(box).not.toBeChecked();
    act(() => box.blur());
    expect(screen.queryByTestId("arrange-now-mark")).toBeNull();
  });

  it("says that a screen already fits", async () => {
    await open(boxDocumentOfWidth(360));
    expect(screen.getByTestId("arrange-nothing")).toHaveTextContent("This screen already fits this width.");
    expect(screen.queryByTestId("arrange-apply")).toBeNull();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("offers a choice of the screen when the page has several", async () => {
    const document = design();
    const page = document.manifest.pages[0]!;
    const other = boxNode("About", null, [], { kind: "frame", geometry: { x: 1600, y: 0, width: 360, height: 400, rotation: 0 } });
    page.nodes.push(other);
    page.ordered_root_ids.push(other.id);
    const user = await open(document);
    const choice = screen.getByRole("combobox", { name: "Screen" });
    expect(choice).toHaveDisplayValue("Home");
    await user.selectOptions(choice, "About");
    expect(await screen.findByTestId("arrange-nothing")).toBeInTheDocument();
  });

  it("offers the window from the width ranges: a line after a range is added, and a button in each row", async () => {
    const asked: string[] = [];
    store = new DocumentStore({ document: design() });
    function Panel() {
      const [document, setDocument] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={document}
          pageId="pg"
          selection={[]}
          onSelectionChange={() => undefined}
          onArrangeRange={(id) => asked.push(id)}
          onCommand={(batch) => {
            const result = applyCanvasCommand(store, batch);
            if (result.ok) setDocument(store.getDocument());
            return result;
          }}
        />
      );
    }
    const user = userEvent.setup();
    render(<Panel />);
    await user.click(screen.getByTestId("width-ranges-manage"));
    await user.click(screen.getByRole("button", { name: "Arrange screens for the width of Phone" }));
    expect(asked).toEqual(["phone"]);
    await user.click(screen.getByTestId("width-range-add"));
    await user.type(screen.getByTestId("width-range-new-name"), "Tablet");
    await user.click(screen.getByTestId("width-range-new-submit"));
    const line = screen.getByTestId("width-range-added");
    expect(line).toHaveTextContent("Range Tablet added.");
    await user.click(within(line).getByRole("button", { name: "Arrange screens for this width…" }));
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBe(store.getDocument().manifest.breakpoints!.find((range) => range.name === "Tablet")!.id.value);
  });
});

function boxDocumentOfWidth(width: number): Document {
  const document = boxDocument([boxNode("Home", null, [], { geometry: { x: 0, y: 0, width, height: 400, rotation: 0 } })]);
  document.manifest.breakpoints = [PHONE];
  return fromJson(toJson(document));
}
