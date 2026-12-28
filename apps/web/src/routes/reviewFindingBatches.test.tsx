/** A long list of findings arrives in batches of 50: what is on the page stays there. */
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { createScopedReview, type ScopedReviewState } from "@layouthero/quality";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review, type QualityAuditRunner } from "./Review";

afterEach(cleanup);

const COUNT = 130;

/** Small buttons: one finding each, or more. */
function manyFindings(): Document {
  const nodes = Array.from({ length: COUNT }, (_, index) => ({
    id: parseId(`button-${index}`),
    kind: "rect",
    name: `Button ${index}`,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: "button",
    geometry: { x: index * 40, y: 0, width: 16, height: 16, rotation: 0 },
  })) as unknown as Node[];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-many"),
      project_id: parseId("proj-many"),
      title: "Many",
      created_at: "2026-12-28T00:00:00.000Z",
      updated_at: "2026-12-28T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

async function open() {
  const commands = new DocumentStore({ document: manyFindings(), defaultActor: createOwnerActor("owner-1") });
  const session = { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }), listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) };
  const project = { opened: { projectId: "proj-many" }, commands, session } as unknown as LocalProject;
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
  const answer = () => act(async () => waiting.shift()!());
  return { answer, waiting };
}

const rows = () => screen.queryAllByTestId("finding");
const total = () => createScopedReview(manyFindings(), {}).entries.length;

describe("finding batches", () => {
  it("reach every finding, and the count says how many there are", async () => {
    const { answer } = await open();
    expect(total()).toBeGreaterThanOrEqual(COUNT);
    await answer();
    await waitFor(() => expect(rows()).toHaveLength(total()));
    const counted = ["error", "warning", "info"].reduce((sum, level) => sum + Number(screen.getByTestId(`quality-tile-${level}`).textContent), 0);
    expect(counted).toBe(total());
  });

  it("keep the rows and the focus when a new report of the same list arrives", async () => {
    const { answer, waiting } = await open();
    await answer();
    await waitFor(() => expect(rows()).toHaveLength(total()));
    const row = rows()[110]!;
    const control = within(row).getAllByRole("button")[0]!;
    control.focus();
    expect(document.activeElement).toBe(control);

    fireEvent.click(screen.getByTestId("quality-audit-run"));
    await waitFor(() => expect(waiting).toHaveLength(1));
    await answer();
    expect(row.isConnected).toBe(true);
    expect(document.activeElement).toBe(control);
    expect(rows()).toHaveLength(total());
  });

  it("start over at the first batch for another filter, the way back included", async () => {
    const { answer } = await open();
    await answer();
    await waitFor(() => expect(rows()).toHaveLength(total()));
    const warnings = screen.getByTestId("quality-tile-warning").closest("button")!;
    const errors = screen.getByTestId("quality-tile-error").closest("button")!;
    const all = total();
    fireEvent.click(errors);
    fireEvent.click(errors);
    expect(rows().length).toBeLessThan(all);
    await waitFor(() => expect(rows()).toHaveLength(all));
    fireEvent.click(warnings);
    await waitFor(() => expect(rows()).toHaveLength(Number(screen.getByTestId("quality-tile-warning").textContent)));
  });
});
