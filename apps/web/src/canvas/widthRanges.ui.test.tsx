// layout.width-overrides.1 inspector: range manager, editing target, overridden values with reset,
// and delete with confirmation. Every change is one command.
import { beforeAll, describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { DocumentStore, parseId, toJson, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { retargetBatch } from "./widthRetarget.ts";
import { setLocale } from "../i18n/index.ts";

function node(id: string, kind: "frame" | "rect", parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 9, y: 11, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

function makeDoc(): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
      breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }],
      pages: [{ id: parseId("pg"), name: "S", ordered_root_ids: [parseId("card")], nodes: [node("card", "frame", null, ["box"]), node("box", "rect", "card", [])] }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

let store: DocumentStore;
function Harness({ selection }: { selection: string[] }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="pg"
      selection={selection}
      onSelectionChange={() => undefined}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

function setup(selection = ["box"]) {
  store = new DocumentStore({ document: makeDoc() });
  render(<Harness selection={selection} />);
  return userEvent.setup();
}

const box = (): Node => store.getDocument().manifest.pages[0]!.nodes[1]!;

describe("width ranges in the inspector", () => {
  beforeAll(() => setLocale("en"));

  it("writes a width edit as an override of the chosen range and resets it", async () => {
    const user = setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
    expect(screen.getByTestId("width-range-editing")).toHaveTextContent("Editing Phone only");
    const width = screen.getByLabelText("Width");
    await user.clear(width);
    await user.type(width, "64{Enter}");
    expect(box().geometry.width).toBe(120);
    expect(box().width_overrides).toEqual([{ range_ids: [parseId("phone")], set: { size: { width: 64 } } }]);
    expect(screen.getByLabelText("Width")).toHaveValue("64");

    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "");
    expect(screen.getByLabelText("Width")).toHaveValue("120");
    expect(screen.getByTestId("width-range-elsewhere")).toHaveTextContent("Phone");

    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
    await user.click(screen.getByRole("button", { name: "Reset Width and height to the base value" }));
    expect(box().width_overrides).toBeUndefined();
    expect(screen.getByLabelText("Width")).toHaveValue("120");
  });

  it("asks before deleting a range with values, and one undo restores both", async () => {
    const user = setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Editing" }), "phone");
    await user.click(screen.getByRole("checkbox", { name: /hidden/i }));
    expect(box().visible).toBe(true);
    expect(box().width_overrides?.[0]?.set).toEqual({ visible: false });
    const before = toJson(store.getDocument()).replace(/"(revision|updated_at)":("[^"]*"|\d+)/g, "");

    await user.click(screen.getByTestId("width-ranges-manage"));
    // The range is a row; its form opens in its place and Escape closes it without a change.
    const row = await screen.findByRole("button", { name: /^Change the range Phone, 0–\d+ px$/ });
    await user.click(row);
    expect(within(screen.getByRole("form")).getByLabelText("Name")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("form")).toBeNull();
    await user.click(screen.getByRole("button", { name: /^Change the range Phone/ }));
    const remove = await screen.findByRole("button", { name: "Delete range Phone" });
    await user.click(remove);
    const dialog = screen.getByRole("dialog", { name: "Delete range Phone?" });
    expect(dialog).toHaveTextContent("Layers with values for this range: 1.");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(store.getDocument().manifest.breakpoints).toHaveLength(1);

    await user.click(remove);
    const revision = store.getDocument().manifest.revision;
    await user.click(screen.getByTestId("width-range-confirm-delete"));
    expect(store.getDocument().manifest.revision).toBe(revision + 1);
    expect(store.getDocument().manifest.breakpoints).toBeUndefined();
    expect(box().width_overrides).toBeUndefined();
    act(() => {
      store.undo();
    });
    expect(toJson(store.getDocument()).replace(/"(revision|updated_at)":("[^"]*"|\d+)/g, "")).toBe(before);
  });

  it("adds a range by keyboard and reports an overlap", async () => {
    const user = setup([]);
    await user.click(screen.getByTestId("width-ranges-manage"));
    expect(screen.queryByRole("form")).toBeNull();
    screen.getByRole("button", { name: "Add range" }).focus();
    await user.keyboard("{Enter}");
    const form = await screen.findByRole("form", { name: "New width range" });
    expect(within(form).getByLabelText("Name")).toHaveFocus();
    await user.type(within(form).getByLabelText("Name"), "Tablet");
    await user.clear(within(form).getByLabelText("From width (px)"));
    await user.type(within(form).getByLabelText("From width (px)"), "700{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("overlaps");
    await user.clear(within(form).getByLabelText("From width (px)"));
    await user.type(within(form).getByLabelText("From width (px)"), "768{Enter}");
    expect(store.getDocument().manifest.breakpoints?.map((r) => r.name)).toEqual(["Phone", "Tablet"]);
    // The form is a row now, and the keyboard goes on from the button that opened it.
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByRole("button", { name: "Add range" })).toHaveFocus();
  });

  it("the list stays open when the first range moves it to the top of the panel", async () => {
    const document = makeDoc();
    delete document.manifest.breakpoints;
    store = new DocumentStore({ document });
    render(<Harness selection={["box"]} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId("width-ranges-manage"));
    const form = await screen.findByRole("form", { name: "New width range" });
    await user.type(within(form).getByLabelText("Name"), "Phone");
    await user.type(within(form).getByLabelText("To width (px, empty = no limit)"), "767{Enter}");
    expect(store.getDocument().manifest.breakpoints?.map((r) => r.name)).toEqual(["Phone"]);
    expect(await screen.findByRole("button", { name: "Add range" })).toHaveFocus();
    expect(screen.getByRole("button", { name: /^Change the range Phone/ })).toBeInTheDocument();
  });

  it("keeps paint and position edits on the base values", () => {
    const document = makeDoc();
    const geometry = { ...document.manifest.pages[0]!.nodes[1]!.geometry, x: 50, width: 64 };
    const batch = retargetBatch(
      document,
      { expected_revision: 1, operations: [{ kind: "UpdateNode", id: parseId("box"), patch: { geometry, name: "n" } }] },
      "phone",
    );
    expect(batch.operations).toEqual([
      { kind: "UpdateNode", id: parseId("box"), patch: { name: "n", geometry: { ...geometry, width: 120 } } },
      { kind: "SetWidthOverride", id: parseId("box"), range_ids: [parseId("phone")], set: { size: { width: 64 } } },
    ]);
  });
});
