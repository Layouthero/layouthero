// @vitest-environment jsdom
/**
 * K07: a commit that only moves geometry must not re-render the layer tree's rows. Each row
 * renders exactly one visibility icon (`Eye` / `EyeOff`), so counting those counts row renders.
 */
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fromJson, type Document } from "@layouthero/core";
import { selectionBlock, selectionBlockIn } from "./selection.ts";

const rowRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("lucide-react", async (importOriginal) => {
  const original = await importOriginal<typeof import("lucide-react")>();
  const counting = (Icon: React.ElementType) =>
    function CountingIcon(props: Record<string, unknown>) {
      rowRenders.count += 1;
      return React.createElement(Icon, props);
    };
  return { ...original, Eye: counting(original.Eye), EyeOff: counting(original.EyeOff) };
});

import { LayerTree } from "./LayerTree.tsx";

beforeEach(() => {
  rowRenders.count = 0;
});
afterEach(cleanup);

function node(id: string, name: string, parent: string | null, children: string[], y: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    kind: parent === null ? "frame" : "rect",
    name,
    parent_id: parent,
    children,
    visible: true,
    locked: false,
    geometry: { x: 0, y, width: 40, height: 8, rotation: 0 },
    layout: "none",
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { solid: { r: 20, g: 30, b: 40, a: 255 } },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  };
}

function documentOf(count: number, edit?: (id: string) => Record<string, unknown>): Document {
  const ids = Array.from({ length: count }, (_, i) => `layer-${i + 1}`);
  const nodes = [
    node("root", "Root", null, ids, 0),
    ...ids.map((id, i) => node(id, `Layer ${i + 1}`, "root", [], i * 10, edit?.(id) ?? {})),
  ];
  return fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-k07-rows",
        project_id: "proj-k07-rows",
        title: "K07 rows",
        created_at: "2026-12-21T00:00:00Z",
        updated_at: "2026-12-21T00:00:00Z",
        pages: [{ id: "page-1", name: "P", nodes, ordered_root_ids: ["root"] }],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    }),
  );
}

const command = () => ({ ok: true as const, value: {} as never });

function tree(doc: Document, selection: string[] = []) {
  return (
    <LayerTree
      document={doc}
      pageId="page-1"
      selection={selection}
      onSelectionChange={() => undefined}
      onCommand={command as never}
    />
  );
}

describe("layer tree rows are memoised (K07)", () => {
  test("a geometry-only commit re-renders no row", () => {
    const { rerender } = render(tree(documentOf(500)));
    expect(screen.getByRole("tree").getAttribute("data-virtualized")).toBe("true");
    expect(rowRenders.count).toBeGreaterThan(0);
    rowRenders.count = 0;

    // Layer 493 is one of the first rows: the list begins with the layer on top. It moves and grows; names, visibility and order do not change.
    const moved = documentOf(500, (id) =>
      id === "layer-493" ? { geometry: { x: 90, y: 90, width: 70, height: 30, rotation: 0 } } : {},
    );
    rerender(tree(moved));
    expect(rowRenders.count).toBe(0);
    expect(screen.getAllByRole("treeitem").length).toBeLessThanOrEqual(24);
  });

  test("renaming one visible layer re-renders only that row", () => {
    const { rerender } = render(tree(documentOf(500)));
    rowRenders.count = 0;
    const renamed = documentOf(500, (id) => (id === "layer-497" ? { name: "Renamed" } : {}));
    rerender(tree(renamed));
    expect(rowRenders.count).toBe(1);
    expect(screen.getByRole("treeitem", { name: /Renamed/ })).toBeTruthy();
  });

  test("hiding one layer re-renders only that row", () => {
    const { rerender } = render(tree(documentOf(500)));
    rowRenders.count = 0;
    rerender(tree(documentOf(500, (id) => (id === "layer-498" ? { visible: false } : {}))));
    expect(rowRenders.count).toBe(1);
  });

  test("selecting a layer re-renders the row that lost and the row that gained the selection", () => {
    const doc = documentOf(500);
    const { rerender } = render(tree(doc, ["layer-2"]));
    rowRenders.count = 0;
    rerender(tree(doc, ["layer-4"]));
    expect(rowRenders.count).toBeLessThanOrEqual(2 + 2); // those two rows, plus the active-row follow
    expect(screen.getByRole("treeitem", { name: /Layer 4,/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("treeitem", { name: /Layer 2,/ }).getAttribute("aria-selected")).toBe("false");
  });

  test("a stable handler still sees the current document: clicking a row after a commit selects it", () => {
    const onSelectionChange = vi.fn();
    const first = documentOf(500);
    const { rerender } = render(
      <LayerTree document={first} pageId="page-1" selection={[]} onSelectionChange={onSelectionChange} onCommand={command as never} />,
    );
    rerender(
      <LayerTree
        document={documentOf(500, (id) => (id === "layer-500" ? { name: "Edited first" } : {}))}
        pageId="page-1"
        selection={[]}
        onSelectionChange={onSelectionChange}
        onCommand={command as never}
      />,
    );
    fireEvent.click(screen.getByRole("treeitem", { name: /Edited first/ }));
    expect(onSelectionChange).toHaveBeenCalledWith(["layer-500"]);
  });
});

describe("rows keyed on node identity (K07 stage 3)", () => {
  /** What a store snapshot looks like after an edit: untouched nodes are the same objects. */
  function sharing(doc: Document, edit: (n: Document["manifest"]["pages"][number]["nodes"][number]) => object | null): Document {
    const page = doc.manifest.pages[0]!;
    const nodes = page.nodes.map((n) => {
      const changed = edit(n);
      return changed ? { ...n, ...changed } : n;
    });
    return { ...doc, manifest: { ...doc.manifest, revision: doc.manifest.revision + 1, pages: [{ ...page, nodes }] } };
  }
  const blocked = () => screen.getAllByRole("treeitem").filter((el) => el.getAttribute("aria-disabled") === "true").length;

  test("locking a parent blocks its children although the child objects are unchanged", () => {
    const first = documentOf(30);
    const { rerender } = render(tree(first));
    expect(blocked()).toBe(0);
    const locked = sharing(first, (n) => (n.id.value === "root" ? { locked: true } : null));
    // Same child objects, new parent object.
    expect(locked.manifest.pages[0]!.nodes[1]).toBe(first.manifest.pages[0]!.nodes[1]);
    rerender(tree(locked));
    expect(blocked()).toBe(31);
    // And back: the verdict must follow the parent, not stick to the child.
    const unlocked = sharing(locked, (n) => (n.id.value === "root" ? { locked: false } : null));
    rerender(tree(unlocked));
    expect(blocked()).toBe(0);
  });

  test("giving a layer a stack order shows its badge, and taking it back hides it", () => {
    const first = documentOf(3);
    const { rerender } = render(tree(first));
    expect(screen.queryByTestId("layer-stack-order-layer-2")).toBeNull();
    rerender(tree(sharing(first, (n) => (n.id.value === "layer-2" ? { stack_order: 2 } : null))));
    expect(screen.getByTestId("layer-stack-order-layer-2")).toHaveTextContent("2");
    rerender(tree(sharing(first, (n) => (n.id.value === "layer-2" ? { stack_order: undefined } : null))));
    expect(screen.queryByTestId("layer-stack-order-layer-2")).toBeNull();
  });

  test("locking one layer under shared siblings blocks only that row; the others keep their verdict", () => {
    const first = documentOf(30);
    const { rerender } = render(tree(first));
    const hidden = sharing(first, (n) => (n.id.value === "layer-5" ? { visible: false } : null));
    rerender(tree(hidden));
    // Hiding marks the row and leaves it open.
    expect(screen.getByRole("treeitem", { name: /Layer 5,.*ukryta/ }).getAttribute("aria-disabled")).toBeNull();
    rerender(tree(sharing(hidden, (n) => (n.id.value === "layer-5" ? { locked: true } : null))));
    expect(blocked()).toBe(1);
    expect(screen.getByRole("treeitem", { name: /Layer 5,/ }).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("selectionBlockIn", () => {
  test("answers exactly what selectionBlock answers for every node, hidden and locked ancestors included", () => {
    const doc = fromJson(
      JSON.stringify({
        manifest: {
          format_version: 1,
          document_id: "d",
          project_id: "p",
          title: "t",
          created_at: "2026-12-21T00:00:00Z",
          updated_at: "2026-12-21T00:00:00Z",
          pages: [
            {
              id: "page-1",
              name: "P",
              ordered_root_ids: ["root"],
              nodes: [
                node("root", "Root", null, ["hid", "lock", "ok"], 0),
                node("hid", "Hidden", "root", ["hid-child"], 0, { visible: false }),
                node("hid-child", "HC", "hid", [], 0),
                node("lock", "Locked", "root", ["lock-child"], 0, { locked: true }),
                node("lock-child", "LC", "lock", [], 0),
                node("ok", "Ok", "root", [], 0),
              ],
            },
          ],
          active_branch: null,
          revision: 1,
        },
        tokens: [],
        components: [],
      }),
    );
    const page = doc.manifest.pages[0]!;
    const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
    const ids = [...page.nodes.map((n) => n.id.value), "nope"];
    const reasons = new Set<string>();
    for (const id of ids) {
      const expected = selectionBlock(page, id);
      expect(selectionBlockIn(byId, id)).toEqual(expected);
      reasons.add(expected.ok ? "ok" : expected.reason);
    }
    expect([...reasons].sort()).toEqual(["hidden", "hidden-ancestor", "locked", "locked-ancestor", "missing", "ok"]);
  });
});
