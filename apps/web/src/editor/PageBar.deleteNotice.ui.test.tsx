// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node, type Page } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { PageBar } from "./PageBar.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function node(id: string, kind: Node["kind"], parent: string | null, extra: Record<string, unknown> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [],
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
    ...extra,
  } as unknown as Node;
}
const pageOf = (id: string, name: string, nodes: Node[]): Page =>
  ({ id: parseId(id), name, nodes, ordered_root_ids: nodes.map((n) => n.id) }) as unknown as Page;

describe("deleting a page that links point to", () => {
  it("says how many links lead there in the notice after the delete", () => {
    const document = {
      manifest: { format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
        pages: [
          pageOf("p1", "Home", [node("home", "frame", null), node("a", "rect", "home", { link: { to: "page:p2" } }), node("b", "rect", "home", { link: { to: "node:target" } })]),
          pageOf("p2", "Second", [node("second", "frame", null), node("target", "rect", "second")]),
        ],
        active_branch: null, revision: 1 },
      tokens: [], components: [],
    } as unknown as Document;
    const onNotify = vi.fn();
    render(
      <PageBar
        document={document}
        activePageId="p2"
        canEdit
        onSelectPage={vi.fn()}
        onApply={vi.fn(() => ({ ok: true, value: null } as never))}
        onNotify={onNotify}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Page actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete page/ }));
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining("Links that lead there: 2."));
  });
});
