// layout.out-of-flow.1 inspector: toggle + anchors/offsets. Every edit is one validated SetPlacement.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentStore, parseId, toJson, type Document, type Node } from "@layouthero/core";
import * as React from "react";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { PlacementInspector } from "./PlacementInspector.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";

function node(id: string, kind: "frame" | "rect", parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 9, y: 11, width: 12, height: 12, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

function makeDoc(): Document {
  const nodes = [
    node("card", "frame", null, ["badge"], { layout: { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }),
    node("badge", "rect", "card", []),
  ];
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "S", nodes, ordered_root_ids: [parseId("card")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function setup(selected: string) {
  const store = new DocumentStore({ document: makeDoc() });
  const apply = vi.fn((built: NodeCommandResult) => (built.ok ? store.applyBatch(built.batch).ok : false));
  const onInvalid = vi.fn();
  const view = (doc: Document) => (
    <PlacementInspector document={doc} node={doc.manifest.pages[0]!.nodes.find((n) => n.id.value === selected)!} disabled={false} apply={apply} onInvalid={onInvalid} />
  );
  const utils = render(view(store.getDocument()));
  const refresh = () => utils.rerender(view(store.getDocument()));
  const badge = () => store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "badge")!;
  return { store, apply, onInvalid, refresh, badge };
}

describe("PlacementInspector detach", () => {
  it("keeps the rendered position and stretched size in one undo step", async () => {
    const user = userEvent.setup();
    const doc = makeDoc();
    const [card, badge] = doc.manifest.pages[0]!.nodes as [Node, Node];
    card.layout = { kind: "none" };
    badge.placement = { x: { kind: "stretch", start: 8, end: 8 }, y: { kind: "end", offset: 4 } };
    badge.size_mode = ["fill", "fixed"];
    const store = new DocumentStore({ document: doc });
    const before = toJson(store.getDocument());
    render(
      <PlacementInspector
        document={store.getDocument()}
        node={store.getDocument().manifest.pages[0]!.nodes[1]!}
        disabled={false}
        apply={(built) => built.ok && store.applyBatch(built.batch).ok}
        projectedNodes={[
          { id: "card", x: 100, y: 50, width: 200, height: 80, painted: true },
          { id: "badge", x: 108, y: 114, width: 184, height: 12, painted: true },
        ]}
      />,
    );
    await user.click(screen.getByTestId("placement-toggle"));
    const after = store.getDocument().manifest.pages[0]!.nodes[1]!;
    expect(after.placement).toBeUndefined();
    expect(after.geometry).toMatchObject({ x: 8, y: 64, width: 184, height: 12 });
    expect(after.size_mode).toEqual(["fixed", "fixed"]);
    expect(store.getDocument().manifest.revision).toBe(2);
    store.undo();
    expect(toJson(store.getDocument()).replace(/"(revision|updated_at)":[^,}]+/g, "")).toBe(
      before.replace(/"(revision|updated_at)":[^,}]+/g, ""),
    );
  });
});

describe("PlacementInspector", () => {
  it("toggle pins the layer where it stands (one revision) and unpins it again", async () => {
    const user = userEvent.setup();
    const { store, refresh, badge } = setup("badge");
    expect(screen.queryByTestId("placement-axis-x")).toBeNull();
    await user.click(screen.getByTestId("placement-toggle"));
    expect(store.getDocument().manifest.revision).toBe(2);
    expect(badge().placement).toEqual({ x: { kind: "start", offset: 9 }, y: { kind: "start", offset: 11 } });
    refresh();
    expect(screen.getByTestId("placement-axis-x")).toBeInTheDocument();
    await user.click(screen.getByTestId("placement-toggle"));
    expect(badge().placement).toBeUndefined();
    expect(store.getDocument().manifest.revision).toBe(3);
  });

  it("changes the anchor kind and offsets; stretch shows two insets and sets Fill", async () => {
    const user = userEvent.setup();
    const { store, refresh, badge, apply } = setup("badge");
    await user.click(screen.getByTestId("placement-toggle"));
    refresh();
    await user.selectOptions(screen.getByTestId("placement-kind-x"), "end");
    refresh();
    const offset = screen.getByTestId("placement-x-offset");
    await user.clear(offset);
    await user.type(offset, "12{Enter}");
    expect(badge().placement?.x).toEqual({ kind: "end", offset: 12 });
    refresh();
    await user.selectOptions(screen.getByTestId("placement-kind-y"), "stretch");
    refresh();
    expect(badge().size_mode).toEqual(["fixed", "fill"]);
    const end = screen.getByTestId("placement-y-end");
    await user.clear(end);
    await user.type(end, "6{Enter}");
    expect(badge().placement?.y).toEqual({ kind: "stretch", start: 11, end: 6 });
    // every edit is its own revision and its own undo step
    expect(store.getDocument().manifest.revision).toBe(1 + apply.mock.calls.length);
    const before = toJson(store.getDocument());
    expect(store.undo({ expected_revision: store.getDocument().manifest.revision }).ok).toBe(true);
    expect(toJson(store.getDocument())).not.toBe(before);
    expect(badge().placement?.y).toEqual({ kind: "stretch", start: 11, end: 0 });
  });

  it("an offset past the coordinate limit is rejected and reported, nothing is written", async () => {
    const user = userEvent.setup();
    const { store, refresh, onInvalid } = setup("badge");
    await user.click(screen.getByTestId("placement-toggle"));
    refresh();
    const revision = store.getDocument().manifest.revision;
    const offset = screen.getByTestId("placement-x-offset");
    await user.clear(offset);
    await user.type(offset, "99999999999{Enter}");
    expect(onInvalid).toHaveBeenCalled();
    expect(store.getDocument().manifest.revision).toBe(revision);
  });

  it("a top-level layer has no parent, so there is no such section", () => {
    setup("card");
    expect(screen.queryByTestId("placement-section")).toBeNull();
  });
});

describe("InspectorPanel hosts the Out of flow section", () => {
  it("selecting a child pins it through the real panel and the store gets one revision", async () => {
    const user = userEvent.setup();
    const store = new DocumentStore({ document: makeDoc() });
    function Harness() {
      const [doc, setDoc] = React.useState(() => store.getDocument());
      return (
        <InspectorPanel
          document={doc}
          pageId="pg"
          selection={["badge"]}
          onCommand={(batch) => {
            const res = applyCanvasCommand(store, batch);
            if (res.ok) setDoc(store.getDocument());
            return res;
          }}
          onSelectionChange={() => {}}
        />
      );
    }
    render(<Harness />);
    expect(screen.getByTestId("placement-section")).toBeInTheDocument();
    await user.click(screen.getByTestId("placement-toggle"));
    expect(store.getDocument().manifest.revision).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.placement).toBeDefined();
    expect(await screen.findByTestId("placement-axis-x")).toBeInTheDocument();
  });
});
