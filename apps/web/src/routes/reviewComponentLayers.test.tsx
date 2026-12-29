/** A finding can be about a layer inside a component: it is named, not called removed. */
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { createScopedReview, type ScopedReviewState } from "@layouthero/quality";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review, type QualityAuditRunner } from "./Review";

afterEach(cleanup);

const layer = (id: string, name: string): Node =>
  ({
    id: parseId(id), kind: "rect", name, parent_id: null, children: [], visible: true, locked: false,
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10_000, 10_000],
    paint: { kind: "solid", r: 200, g: 220, b: 255, a: 255 }, asset_ref: null, component_ref: null,
    overrides: {}, semantic_role: null, geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
  }) as unknown as Node;

/** The only hand-written color stands on a layer of a component; one token for colors turns the check on. */
function componentOnly(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-comp"), project_id: parseId("proj-comp"), title: "Comp",
      created_at: "2026-12-29T00:00:00.000Z", updated_at: "2026-12-29T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
      active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: { r: 1, g: 2, b: 3, a: 255 }, alias: null }],
    components: [{ id: parseId("cmp"), name: "Tag", root_node_id: parseId("back"), nodes: [layer("back", "Back")], overrides_whitelist: [] }],
  };
}

describe("a finding on a layer inside a component", () => {
  it("names the layer and its component, and offers no way to a page it is not on", async () => {
    const commands = new DocumentStore({ document: componentOnly(), defaultActor: createOwnerActor("owner-1") });
    const session = { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }), listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) };
    const project = { opened: { projectId: "proj-comp" }, commands, session } as unknown as LocalProject;
    const waiting: Array<() => void> = [];
    const runner: QualityAuditRunner = {
      runFull: (document) =>
        new Promise<{ scoped: ScopedReviewState; measured: boolean }>((resolve) => {
          waiting.push(() => resolve({ scoped: createScopedReview(document, {}), measured: false }));
        }),
      rerunScope: async () => {
        throw new Error("not asked");
      },
    };
    render(
      <MemoryRouter>
        <LocalProjectContext.Provider value={project}>
          <Review auditRunner={runner} />
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(waiting).toHaveLength(1));
    await act(async () => waiting.shift()!());
    const row = await screen.findByTestId("finding");
    expect(row.textContent).not.toContain("Warstwa usunięta z dokumentu");
    expect(row.textContent).toContain("Back w: Tag");
    expect(within(row).queryByRole("button", { name: /^Pokaż w Design/ })).toBeNull();
    expect(within(row).queryByRole("link", { name: /^Pokaż w Design/ })).toBeNull();
  });
});
