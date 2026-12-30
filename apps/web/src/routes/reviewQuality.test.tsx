import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review } from "./Review";
import { pl } from "../i18n/index.ts";

function makeNode(overrides: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
    ...overrides,
  };
}

function makeReviewDocument(): Document {
  const iso = "2026-12-19T12:00:00.000Z";
  const frame = makeNode({
    id: parseId("frame-1"),
    kind: "frame",
    name: "Frame 1",
    geometry: { x: 0, y: 0, width: 300, height: 240, rotation: 0 },
    children: [parseId("text-a"), parseId("text-b")],
  });
  const textA = makeNode({
    id: parseId("text-a"),
    kind: "text",
    name: "Headline",
    parent_id: parseId("frame-1"),
    geometry: { x: 0, y: 0, width: 180, height: 40, rotation: 0 },
    text: { characters: "Headline", font_size: 20, font_id: "inter-regular-4.0" },
  });
  const textB = makeNode({
    id: parseId("text-b"),
    kind: "text",
    name: "Subhead",
    parent_id: parseId("frame-1"),
    geometry: { x: 40, y: 10, width: 180, height: 40, rotation: 0 },
    text: { characters: "Subhead", font_size: 16, font_id: "inter-regular-4.0" },
  });
  const lowContrast = makeNode({
    id: parseId("bad-contrast"),
    kind: "text",
    text: { characters: "Low contrast", font_size: 14, font_id: "inter-regular-4.0" },
    name: "Low contrast",
    geometry: { x: 0, y: 120, width: 80, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
  });
  const warnContrast = makeNode({
    id: parseId("warn-contrast"),
    kind: "text",
    text: { characters: "Mild contrast", font_size: 14, font_id: "inter-regular-4.0" },
    name: "Mild contrast",
    geometry: { x: 0, y: 170, width: 80, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 120, g: 120, b: 120, a: 255 },
  });
  const missingAsset = makeNode({
    id: parseId("missing-asset"),
    kind: "image",
    name: "Missing image",
    geometry: { x: 200, y: 120, width: 80, height: 40, rotation: 0 },
    asset_ref: "sha256:missing",
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-review-quality"),
      project_id: parseId("proj-review-quality"),
      title: "Review Quality",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame, textA, textB, lowContrast, warnContrast, missingAsset],
          ordered_root_ids: [
            parseId("frame-1"),
            parseId("bad-contrast"),
            parseId("warn-contrast"),
            parseId("missing-asset"),
          ],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(document: Document, listAssets: () => Promise<unknown>): LocalProject {
  const commands = new DocumentStore({
    document: structuredClone(document),
    defaultActor: createOwnerActor("owner-1"),
  });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets,
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-review-quality" } as LocalProject["opened"],
    commands,
    session,
  };
}

function LocationEcho() {
  const location = useLocation();
  return (
    <p data-testid="design-location">
      {location.pathname}
      {location.search}
    </p>
  );
}

function renderReview(project: LocalProject) {
  return render(
    <MemoryRouter initialEntries={["/p/proj-review-quality/review"]}>
      <LocalProjectContext.Provider value={project}>
        <Routes>
          <Route path="/p/:projectId/review" element={<Review />} />
          <Route path="/p/:projectId/design/:pageId" element={<LocationEcho />} />
        </Routes>
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
}

describe("Review quality audit (M4-01 / C4-01)", () => {
  it("runs the audit on open, lists severity findings with filters, and links into Design", async () => {
    const project = makeProject(makeReviewDocument(), async () => ({
      ok: true,
      value: { assets: [], rejected: [] },
    }));
    renderReview(project);

    await screen.findByTestId("quality-summary");
    const summary = screen.getByTestId("quality-summary").textContent ?? "";
    expect(summary).toContain("Wersja 1");
    expect(summary).toContain(pl["review.audit.resultFailed"]);

    const findings = screen.getAllByTestId("finding");
    const rules = findings.map((item) => item.getAttribute("data-rule"));
    expect(rules).toContain("TEXT_OVERLAP");
    expect(rules).toContain("CONTRAST_LOW");
    expect(rules).toContain("MISSING_ASSET");
    const errorFinding = findings.find((item) => item.getAttribute("data-rule") === "TEXT_OVERLAP")!;
    expect(within(errorFinding).getByText("Błąd")).toBeInTheDocument();
    expect(errorFinding.textContent).toContain("sha256:");
    // M4-01.01: the extent of the collision is on screen, not only in the report object.
    expect(within(errorFinding).getByTestId("finding-overlap").textContent).toBe("Nakładanie: 140 × 30 px od x 40, y 10");

    // Filter by severity: warning only (mild contrast).
    fireEvent.click(screen.getByTestId("quality-tile-warning"));
    const warningFindings = screen.getAllByTestId("finding");
    expect(warningFindings.length).toBeGreaterThan(0);
    expect(warningFindings.every((item) => item.getAttribute("data-severity") === "warning")).toBe(true);
    expect(warningFindings.some((item) => item.getAttribute("data-rule") === "CONTRAST_LOW")).toBe(true);

    // Filter by rule: no match shows an explicit empty state.
    fireEvent.change(screen.getByLabelText("Reguła"), { target: { value: "TEXT_OVERLAP" } });
    expect(screen.getByTestId("findings-empty").textContent).toContain("Brak wyników dla wybranego filtra");

    // Reset filters and navigate to Design on a node link.
    fireEvent.click(screen.getByTestId("quality-tile-warning"));
    fireEvent.change(screen.getByLabelText("Reguła"), { target: { value: "all" } });
    const nodeLink = screen.getByRole("button", { name: "Pokaż w Design: Headline" });
    nodeLink.focus();
    expect(nodeLink).toHaveFocus();
    fireEvent.click(nodeLink);
    expect(screen.getByTestId("design-location").textContent).toBe(
      "/p/proj-review-quality/design/page-1?node=text-a",
    );
  });

  it("says that the page of the picture has no name", async () => {
    const document = makeReviewDocument();
    document.manifest.pages[0]!.name = "";
    renderReview(makeProject(document, async () => ({ ok: true, value: { assets: [], rejected: [] } })));
    await screen.findByTestId("quality-summary");
    expect(screen.getByRole("heading", { name: "Strona bez nazwy" })).toHaveAttribute("title", "Strona bez nazwy");
  });

  it("marks the report stale after a document change and keeps the last good report on audit error", async () => {
    const listAssets = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ok: true, value: { assets: [], rejected: [] } });
    const project = makeProject(makeReviewDocument(), listAssets);
    renderReview(project);

    await screen.findByTestId("quality-summary");
    const initialCount = screen.getAllByTestId("finding").length;

    // External mutation bumps the revision; the old report must be marked stale.
    const applied = project.commands.applyBatch({
      expected_revision: project.commands.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("text-a"), patch: { name: "Changed" } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(applied.ok).toBe(true);
    // D45: the banner is asserted (it was never checked) and follows the store, not a panel-originated change.
    const banner = await screen.findByTestId("quality-stale");
    expect(banner.textContent).toContain("dotyczy wersji 1, a dokument jest w wersji 2");
    expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 1");
    fireEvent.click(screen.getByRole("button", { name: "Uruchom audyt" }));
    await waitFor(() => expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 2"));
    expect(screen.queryByTestId("quality-stale")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("finding").length).toBeGreaterThan(0);

    // Now fail asset listing on the next run: error is shown, last report remains.
    listAssets.mockResolvedValueOnce({
      ok: false,
      error: { code: "VALIDATION", message: "asset store unavailable" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Uruchom audyt" }));
    await waitFor(() => expect(screen.getByTestId("quality-error")).toBeInTheDocument());
    expect(screen.getByTestId("quality-error").textContent).toContain("asset store unavailable");
    expect(screen.getByTestId("quality-error").textContent).toContain("Poprzedni raport pozostaje widoczny");
    expect(screen.getByTestId("quality-summary").textContent).toContain("Wersja 2");
    expect(screen.getAllByTestId("finding").length).toBeGreaterThanOrEqual(initialCount);
  });

  it("D45: undo of a canvas-style edit also marks the report stale and a fresh audit clears it", async () => {
    const project = makeProject(makeReviewDocument(), async () => ({
      ok: true,
      value: { assets: [], rejected: [] },
    }));
    renderReview(project);
    await screen.findByTestId("quality-summary");
    expect(screen.queryByTestId("quality-stale")).not.toBeInTheDocument();
    const applied = project.commands.applyBatch({
      expected_revision: project.commands.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("text-a"), patch: { name: "Changed" } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(applied.ok).toBe(true);
    await screen.findByTestId("quality-stale");
    fireEvent.click(screen.getByRole("button", { name: "Uruchom audyt" }));
    await waitFor(() => expect(screen.queryByTestId("quality-stale")).not.toBeInTheDocument());
    expect(project.commands.undo().ok).toBe(true);
    await screen.findByTestId("quality-stale");
  });

  it("shows loading state and an error state when the first audit cannot read assets", async () => {
    let resolveAssets: ((value: unknown) => void) | undefined;
    const listAssets = () =>
      new Promise((resolve) => {
        resolveAssets = resolve;
      });
    const project = makeProject(makeReviewDocument(), listAssets);
    renderReview(project);
    expect(screen.getByTestId("quality-loading")).toBeInTheDocument();
    resolveAssets!({ ok: false, error: { code: "VALIDATION", message: "no storage" } });
    await waitFor(() => expect(screen.getByTestId("quality-error")).toBeInTheDocument());
    expect(screen.queryByTestId("quality-summary")).not.toBeInTheDocument();
    expect(screen.queryByTestId("finding")).not.toBeInTheDocument();
  });
  it("H3: the rule code and the full snapshot hash wait in the closed technical part of a finding", async () => {
    const project = makeProject(makeReviewDocument(), async () => ({
      ok: true,
      value: { assets: [], rejected: [] },
    }));
    renderReview(project);
    await screen.findByTestId("quality-summary");
    const row = screen.getAllByTestId("finding")[0]!;
    // P2-B-05: the rule code and the hash of the checked revision are for a report of a fault, not for the reader of a finding.
    const technical = row.querySelector("details")!;
    expect(technical.open).toBe(false);
    expect(technical.textContent).toMatch(/sha256:[0-9a-f]{64}/);
    expect(row.textContent!.replace(technical.textContent!, "")).not.toMatch(/sha256|[0-9a-f]{12}/);
  });

  it("H1: an audit failure is Polish; the developer text sits only in a closed technical disclosure", async () => {
    const listAssets = vi.fn<() => Promise<unknown>>().mockResolvedValue({ ok: false, error: { code: "VALIDATION", message: "asset store unavailable" } });
    renderReview(makeProject(makeReviewDocument(), listAssets));
    const error = await screen.findByTestId("quality-error");
    expect(error.firstChild?.textContent).toBe(pl["review.audit.failed"]);
    const details = error.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(within(error).getByText(pl["state.technicalDetails"])).toBeInTheDocument();
    expect(details.textContent).toContain("asset store unavailable");
    expect(error.textContent!.replace(details.textContent!, "")).not.toMatch(/asset store/);
  });
});
