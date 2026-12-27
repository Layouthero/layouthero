// 0.3.6 (C029): the inspector's deep detach asks first, with the number of instances that stop following.
import * as React from "react";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseDocumentJson, type ApplyResult, type CommandResult, type Document, type Node } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import type { CanvasBatch } from "./types.ts";

type Wire = Record<string, unknown>;

const layer = (id: string, kind: string, [x, y, width, height]: [number, number, number, number], extra: Wire = {}): Wire => ({
  id, kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

function start() {
  const chip = { id: "chip", name: "Chip", root_node_id: "chip-root", overrides_whitelist: [], nodes: [
    { ...layer("chip-root", "frame", [0, 0, 60, 20]), children: ["chip-dot"] },
    { ...layer("chip-dot", "rect", [0, 0, 8, 8]), parent_id: "chip-root" },
  ] };
  const card = { id: "card", name: "Card", root_node_id: "card-root", overrides_whitelist: [], nodes: [
    { ...layer("card-root", "frame", [0, 0, 200, 100]), children: ["card-chip", "card-box"] },
    { ...layer("card-chip", "instance", [0, 0, 60, 20]), parent_id: "card-root", component_ref: "chip" },
    { ...layer("card-box", "rect", [0, 0, 40, 40]), parent_id: "card-root" },
  ] };
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Detach",
      created_at: "0", updated_at: "0", revision: 1, active_branch: null,
      pages: [{ id: "page", name: "Page", ordered_root_ids: ["use"], nodes: [layer("use", "instance", [0, 0, 200, 100], { component_ref: "card" })] }],
    },
    tokens: [], components: [chip, card],
  }));
  if (!parsed.ok) throw parsed.error;
  return new DocumentStore({ document: parsed.value });
}

function mount(store: DocumentStore) {
  const Harness: React.FC = () => {
    const [document, setDocument] = React.useState(store.getDocument() as Document);
    const pageId = document.manifest.pages[0]!.id.value;
    const node = document.manifest.pages[0]!.nodes[0] as Node;
    const onCommand = (batch: CanvasBatch): CommandResult<ApplyResult> => {
      const result = store.applyBatch(batch);
      setDocument(store.getDocument() as Document);
      return result;
    };
    return (
      <ComponentInstanceInspector
        document={document}
        pageId={pageId}
        node={node}
        disabled={false}
        onCommand={onCommand}
        onError={() => {}}
        onInfo={() => {}}
      />
    );
  };
  render(<Harness />);
}

beforeEach(() => setLocale("en"));
afterEach(() => setLocale("pl"));

describe("deep detach from the inspector", () => {
  it("asks with the number, detaches everything inside, and undo brings the instance back", async () => {
    const store = start();
    mount(store);
    fireEvent.click(screen.getByRole("button", { name: "Detach with everything inside" }));
    expect(screen.getByRole("heading", { name: "Detach from the component?" })).toBeTruthy();
    expect(screen.getByText("2 instances stop following their components.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toHaveAttribute("data-autofocus"));
    expect(document.activeElement).toHaveTextContent("Cancel");
    fireEvent.click(screen.getByRole("button", { name: "Detach" }));
    const after = store.getDocument().manifest.pages[0]!.nodes;
    expect(after[0]).toMatchObject({ id: { value: "use" }, kind: "frame" });
    expect(after.some((node) => node.kind === "instance")).toBe(false);
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes[0]).toMatchObject({ id: { value: "use" }, kind: "instance", component_ref: { value: "card" } });
  });

  it("a plain detach goes without a question", () => {
    const store = start();
    mount(store);
    fireEvent.click(screen.getByRole("button", { name: "Detach instance" }));
    expect(screen.queryByRole("heading", { name: "Detach from the component?" })).toBeNull();
    expect(store.getDocument().manifest.pages[0]!.nodes[0]).toMatchObject({ id: { value: "use" }, kind: "frame" });
  });
});
