import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import {
  createScopedReview,
  createScopedReviewAsync,
  scopedReviewReport,
  type QualityOptions,
  type ScopedReviewState,
} from "@layouthero/quality";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review, type QualityAuditRunner } from "./Review";
import { pl } from "../i18n/index.ts";

afterEach(() => {
  cleanup();
});

function makeNode(overrides: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [10_000, 10_000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...overrides,
  } as Node;
}

function makeDoc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-async-ui"),
      project_id: parseId("proj-async-ui"),
      title: "Async UI",
      created_at: "2026-12-27T00:00:00.000Z",
      updated_at: "2026-12-27T00:00:00.000Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            makeNode({
              id: parseId("frame-1"),
              kind: "frame",
              name: "Screen",
              children: [parseId("text-a"), parseId("btn-small")],
              paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
              geometry: { x: 0, y: 0, width: 400, height: 600, rotation: 0 },
            }),
            makeNode({
              id: parseId("text-a"),
              kind: "text",
              name: "Caption",
              parent_id: parseId("frame-1"),
              paint: { kind: "solid", r: 175, g: 175, b: 175, a: 255 },
              text: { characters: "Low contrast", font_size: 14, font_id: PINNED_FONT_ID },
              geometry: { x: 20, y: 20, width: 160, height: 24, rotation: 0 },
            }),
            makeNode({
              id: parseId("btn-small"),
              kind: "rect",
              name: "Icon",
              parent_id: parseId("frame-1"),
              semantic_role: "button",
              paint: { kind: "solid", r: 20, g: 20, b: 20, a: 255 },
              geometry: { x: 20, y: 60, width: 16, height: 16, rotation: 0 },
            }),
          ],
          ordered_root_ids: [parseId("frame-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(document: Document): LocalProject {
  const commands = new DocumentStore({
    document: structuredClone(document),
    defaultActor: createOwnerActor("owner-1"),
  });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-async-ui" } as LocalProject["opened"],
    commands,
    session,
  };
}

interface DeferredRun {
  document: Document;
  signal: AbortSignal;
  resolve: (result: { scoped: ScopedReviewState; measured: boolean }) => void;
  reject: (err: unknown) => void;
}

function createControlledRunner() {
  const runs: DeferredRun[] = [];
  const runner: QualityAuditRunner = {
    runFull: (document, _assetHashes, signal) =>
      new Promise((resolve, reject) => {
        runs.push({ document, signal, resolve, reject });
      }),
    rerunScope: async (state, document, scopeKey, _assetHashes, signal) => {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const scoped = await createScopedReviewAsync(document, { assetHashes: [] }, { signal });
      void state;
      void scopeKey;
      return { scoped, measured: false };
    },
  };
  return { runner, runs };
}

function NavHelper() {
  const navigate = useNavigate();
  return (
    <button type="button" data-testid="leave-review" onClick={() => navigate("/p/proj-async-ui/design/page-1")}>
      Leave
    </button>
  );
}

function renderWithRunner(project: LocalProject, runner: QualityAuditRunner) {
  return render(
    <MemoryRouter initialEntries={["/p/proj-async-ui/review"]}>
      <LocalProjectContext.Provider value={project}>
        <Routes>
          <Route
            path="/p/:projectId/review"
            element={
              <>
                <NavHelper />
                <Review auditRunner={runner} />
              </>
            }
          />
          <Route path="/p/:projectId/design/:pageId" element={<p data-testid="design-stage">Design</p>} />
        </Routes>
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
}

describe("Review non-blocking quality audit lifecycle", () => {
  it("shows checking state while running and renders identical findings in the same order", async () => {
    const doc = makeDoc();
    const project = makeProject(doc);
    const { runner, runs } = createControlledRunner();

    renderWithRunner(project, runner);

    await waitFor(() => expect(runs.length).toBe(1));
    expect(screen.getByTestId("quality-loading")).toHaveTextContent(pl["review.audit.loading"]);
    const runBtn = screen.getByTestId("quality-audit-run");
    expect(runBtn).toBeDisabled();
    expect(runBtn).toHaveTextContent(pl["review.audit.running"]);

    const expectedScoped = createScopedReview(doc, { assetHashes: [] });
    await act(async () => {
      runs[0]!.resolve({ scoped: expectedScoped, measured: false });
    });

    await screen.findByTestId("quality-summary");
    expect(screen.queryByTestId("quality-loading")).not.toBeInTheDocument();
    const renderedRules = screen.getAllByTestId("finding").map((el) => el.getAttribute("data-rule"));
    const expectedRules = scopedReviewReport(expectedScoped, doc).issues.map((i) => i.ruleId);
    expect(renderedRules).toEqual(expectedRules);
  });

  it("aborts the old run and checks the edited document instead when it is edited mid-run", async () => {
    const doc = makeDoc();
    const project = makeProject(doc);
    const { runner, runs } = createControlledRunner();

    renderWithRunner(project, runner);
    await waitFor(() => expect(runs.length).toBe(1));
    const first = runs[0]!;
    expect(first.signal.aborted).toBe(false);

    // Edit while run 1 is in flight.
    act(() => {
      const res = project.commands.applyBatch({
        expected_revision: project.commands.getRevision(),
        operations: [{ kind: "UpdateNode", id: parseId("text-a"), patch: { name: "Edited" } }],
        actor: createOwnerActor("owner-1"),
      });
      expect(res.ok).toBe(true);
    });

    await waitFor(() => expect(first.signal.aborted).toBe(true));
    // A new run of the edited document takes its place: the card never stands empty.
    await waitFor(() => expect(runs.length).toBe(2));
    expect(runs[1]!.document.manifest.revision).toBe(2);
    expect(screen.getByTestId("quality-loading")).toBeInTheDocument();

    // Even if the stale run resolves late, it must never write a rev-1 result.
    const staleScoped = createScopedReview(doc, { assetHashes: [] });
    await act(async () => {
      first.resolve({ scoped: staleScoped, measured: false });
    });
    expect(screen.queryByTestId("quality-summary")).not.toBeInTheDocument();
    expect(screen.queryByTestId("finding")).not.toBeInTheDocument();

    await act(async () => {
      runs[1]!.resolve({ scoped: createScopedReview(runs[1]!.document, { assetHashes: [] }), measured: false });
    });
    await waitFor(() => expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 2"));
    expect(screen.queryByTestId("quality-loading")).not.toBeInTheDocument();
    expect(screen.queryByTestId("quality-stale")).not.toBeInTheDocument();
  });

  it("aborts the old run and never writes a result when leaving the stage mid-run", async () => {
    const doc = makeDoc();
    const project = makeProject(doc);
    const { runner, runs } = createControlledRunner();
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      renderWithRunner(project, runner);
      await waitFor(() => expect(runs.length).toBe(1));
      const first = runs[0]!;
      expect(first.signal.aborted).toBe(false);

      fireEvent.click(screen.getByTestId("leave-review"));
      await screen.findByTestId("design-stage");
      expect(first.signal.aborted).toBe(true);

      const staleScoped = createScopedReview(doc, { assetHashes: [] });
      await act(async () => {
        first.resolve({ scoped: staleScoped, measured: false });
      });
      expect(screen.queryByTestId("quality-summary")).not.toBeInTheDocument();
      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it("runs two audits one after the other without stale overwrite", async () => {
    const doc = makeDoc();
    const project = makeProject(doc);
    const { runner, runs } = createControlledRunner();

    renderWithRunner(project, runner);
    await waitFor(() => expect(runs.length).toBe(1));

    const scoped1 = createScopedReview(doc, { assetHashes: [] });
    await act(async () => {
      runs[0]!.resolve({ scoped: scoped1, measured: false });
    });
    await screen.findByTestId("quality-summary");
    expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 1");

    // Apply an edit and run a second audit after the first.
    act(() => {
      project.commands.applyBatch({
        expected_revision: project.commands.getRevision(),
        operations: [
          {
            kind: "UpdateNode",
            id: parseId("text-a"),
            patch: { paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } },
          },
        ],
        actor: createOwnerActor("owner-1"),
      });
    });

    fireEvent.click(screen.getByTestId("quality-audit-run"));
    await waitFor(() => expect(runs.length).toBe(2));
    expect(screen.getByTestId("quality-loading")).toBeInTheDocument();

    const doc2 = project.commands.getSnapshot() as unknown as Document;
    const scoped2 = createScopedReview(doc2, { assetHashes: [] });
    await act(async () => {
      runs[1]!.resolve({ scoped: scoped2, measured: false });
    });

    await waitFor(() => expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 2"));
    expect(screen.queryByTestId("quality-stale")).not.toBeInTheDocument();
    const rules2 = screen.getAllByTestId("finding").map((el) => el.getAttribute("data-rule"));
    expect(rules2).toEqual(scopedReviewReport(scoped2, doc2).issues.map((i) => i.ruleId));
  });

  it("runs a scope again when the document is edited while that scope is checked", async () => {
    const project = makeProject(makeDoc());
    const { runner, runs } = createControlledRunner();
    const scopes: Array<{ key: string; revision: number; signal: AbortSignal }> = [];
    const held: QualityAuditRunner = {
      runFull: runner.runFull,
      rerunScope: (_state, document, key, _assetHashes, signal) => {
        scopes.push({ key, revision: document.manifest.revision, signal });
        return new Promise(() => {});
      },
    };
    const paint = (r: number) =>
      act(() => {
        project.commands.applyBatch({
          expected_revision: project.commands.getRevision(),
          operations: [{ kind: "UpdateNode", id: parseId("text-a"), patch: { paint: { kind: "solid", r, g: 0, b: 0, a: 255 } } }],
          actor: createOwnerActor("owner-1"),
        });
      });

    renderWithRunner(project, held);
    await waitFor(() => expect(runs.length).toBe(1));
    await act(async () => {
      runs[0]!.resolve({ scoped: createScopedReview(runs[0]!.document, { assetHashes: [] }), measured: false });
    });
    await screen.findByTestId("quality-summary");
    paint(10);
    await waitFor(() => expect(screen.getByTestId("quality-stale")).toBeInTheDocument());
    fireEvent.click(screen.getAllByTestId("quality-scope-rerun")[0]!);
    await waitFor(() => expect(scopes.length).toBe(1));

    paint(20);
    await waitFor(() => expect(scopes.length).toBe(2));
    expect(scopes[0]!.signal.aborted).toBe(true);
    expect(scopes[1]).toMatchObject({ key: scopes[0]!.key, revision: 3 });
    expect(runs.length).toBe(1);
  });

  it("keeps work between pauses bounded on the fallback cooperative path", async () => {
    const doc = makeDoc();
    let pauses = 0;
    const options: QualityOptions = { assetHashes: [] };
    const syncScoped = createScopedReview(doc, options);
    const asyncScoped = await createScopedReviewAsync(doc, options, {
      nodeBatch: 2,
      pause: async () => {
        pauses += 1;
      },
    });
    expect(pauses).toBeGreaterThan(5);
    expect(asyncScoped).toEqual(syncScoped);
  });
});
