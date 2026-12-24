// Stage 3 — Plan/Review wiring on a real document (M6-02.02, M6-03.01, M6-03.02, AI02).
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  snapshotView,
  type Document,
  type Node,
  createStarterBrief,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Review } from "./Review";
import { RequestComparisonView } from "./RequestComparisonView";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";
import { en } from "../i18n/en";
import { pl } from "../i18n/pl";

function node(partial: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...partial,
  };
}

const actor = createOwnerActor("owner-1");

function frameWithFaintText(id: string, x: number): Node[] {
  return [
    node({
      id: parseId(id),
      kind: "frame",
      name: `Ekran ${id}`,
      geometry: { x, y: 0, width: 300, height: 200, rotation: 0 },
      children: [parseId(`${id}-text`)],
    }),
    node({
      id: parseId(`${id}-text`),
      kind: "text",
      name: `Napis ${id}`,
      parent_id: parseId(id),
      geometry: { x: 10, y: 10, width: 120, height: 30, rotation: 0 },
      paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
      text: { characters: "Faint", font_size: 14, font_id: "inter-regular-4.0" },
    }),
  ];
}

function twoFrameDocument(): Document {
  const iso = "2026-12-21T12:00:00.000Z";
  const nodes = [...frameWithFaintText("fa", 0), ...frameWithFaintText("fb", 400)];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-stage3-ui"),
      project_id: parseId("proj-stage3-ui"),
      title: "Stage 3 UI",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: [parseId("fa"), parseId("fb")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function reviewProject(): LocalProject {
  return {
    opened: { projectId: "proj-stage3-ui" } as LocalProject["opened"],
    commands: new DocumentStore({ document: twoFrameDocument(), defaultActor: actor }),
    session: {
      getNamedPoints: () => [],
      markDirty: () => undefined,
      save: async () => ({ ok: true }),
      listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
    } as unknown as LocalProject["session"],
  };
}

function rename(project: LocalProject, id: string, name: string) {
  const result = project.commands.applyBatch({
    expected_revision: project.commands.getRevision(),
    operations: [{ kind: "UpdateNode", id: parseId(id), patch: { name } }],
    actor,
  });
  expect(result.ok).toBe(true);
}

describe("Review: per-frame invalidation (M6-03.02)", () => {
  it("an edit makes only that frame's result stale; re-running it refreshes only it", async () => {
    const project = reviewProject();
    render(
      <MemoryRouter initialEntries={["/p/proj-stage3-ui/review"]}>
        <LocalProjectContext.Provider value={project}>
          <Routes>
            <Route path="/p/:projectId/review" element={<Review />} />
          </Routes>
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await screen.findByTestId("quality-summary");
    const scopeRow = (key: string) =>
      screen.getAllByTestId("quality-scope").find((row) => row.getAttribute("data-scope") === key)!;
    expect(scopeRow("frame:fa")).toHaveAttribute("data-status", "fresh");
    expect(scopeRow("frame:fb")).toHaveAttribute("data-status", "fresh");
    expect(within(scopeRow("frame:fa")).queryByTestId("quality-scope-rerun")).toBeNull();
    expect(screen.queryByTestId("quality-stale")).toBeNull();

    // Edit a layer of frame A (outside the UI: canvas/undo/import all go through the store).
    act(() => rename(project, "fa-text", "Zmieniony napis"));
    await waitFor(() => expect(scopeRow("frame:fa")).toHaveAttribute("data-status", "stale"));
    expect(scopeRow("frame:fb")).toHaveAttribute("data-status", "fresh");
    expect(screen.getByTestId("quality-stale").textContent).toContain("Nieaktualne zakresy: 1 z");
    // Findings of A are marked, findings of B are not.
    const findings = screen.getAllByTestId("finding");
    expect(findings.some((row) => row.getAttribute("data-scope-status") === "stale")).toBe(true);
    expect(findings.some((row) => row.getAttribute("data-scope-status") === "fresh")).toBe(true);
    expect(screen.getAllByTestId("finding-stale").length).toBe(
      findings.filter((row) => row.getAttribute("data-scope-status") === "stale").length,
    );

    // Re-run only A: accessible name names the frame, B was never touched.
    const rerun = within(scopeRow("frame:fa")).getByRole("button", { name: "Uruchom ponownie audyt dla: Ekran fa" });
    fireEvent.click(rerun);
    await waitFor(() => expect(scopeRow("frame:fa")).toHaveAttribute("data-status", "fresh"));
    expect(scopeRow("frame:fb")).toHaveAttribute("data-status", "fresh");
    await waitFor(() => expect(screen.queryByTestId("quality-stale")).toBeNull());
    // Undo goes back through the store and makes A stale again.
    act(() => {
      expect(project.commands.undo().ok).toBe(true);
    });
    await waitFor(() => expect(scopeRow("frame:fa")).toHaveAttribute("data-status", "stale"));
    expect(scopeRow("frame:fb")).toHaveAttribute("data-status", "fresh");
  });
});

describe("Review: comparePreviewToRequest (AI02)", () => {
  it("compares the preview with the prepared request and shows the evidence it used", async () => {
    const project = reviewProject();
    render(
      <MemoryRouter initialEntries={["/p/proj-stage3-ui/review"]}>
        <LocalProjectContext.Provider value={project}>
          <Routes>
            <Route path="/p/:projectId/review" element={<Review />} />
          </Routes>
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await screen.findByTestId("context-summary");
    expect(screen.queryByTestId("context-compare")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: pl["review.consent.grant"] }));
    await waitFor(() => expect(screen.getByTestId("context-consent").textContent).toContain("Zgoda ważna"));
    fireEvent.click(screen.getByRole("button", { name: pl["review.consent.prepare"] }));
    const compare = await screen.findByTestId("context-compare");
    expect(compare).toHaveAttribute("data-ok", "true");
    expect(compare).toHaveAttribute("role", "status");
    expect(screen.getByTestId("context-compare-result").textContent).toBe(pl["review.compare.match"]);
    expect(screen.getByTestId("context-compare-evidence").textContent).toMatch(/wersja 1 · pól \d+ · tekstów \d+ · miniatur 0\./);
    // No image layers in this document, so no thumbnail list; the counts above are what was compared.
    expect(screen.queryByTestId("context-compare-images")).toBeNull();
    // Changing what is sent (a layer toggle) discards the old comparison until the request is prepared again.
    fireEvent.click(screen.getByLabelText(/Ekran fb/));
    await waitFor(() => expect(screen.queryByTestId("context-compare")).toBeNull());
  });
});

describe("RequestComparisonView (AI02)", () => {
  const base = { contextHash: "abcdef0123456789", revision: 7, fields: 3, texts: 2 };
  it("lists mismatches as an alert and the thumbnails that were compared", () => {
    render(
      <RequestComparisonView
        comparison={{ ...base, ok: false, mismatches: ["revision", "text[1]"], images: [{ label: "Hero", hash: "sha256:0123456789abcdef", width: 40, height: 30 }] }}
      />,
    );
    const box = screen.getByTestId("context-compare");
    expect(box).toHaveAttribute("role", "alert");
    expect(box).toHaveAttribute("data-ok", "false");
    expect(screen.getByTestId("context-compare-result").textContent).toBe("Podgląd różni się od żądania (różnice: 2). Nie wysyłaj, dopóki się nie zgadzają.");
    expect(within(screen.getByTestId("context-compare-mismatches")).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["revision", "text[1]"]);
    expect(screen.getByTestId("context-compare-evidence").textContent).toContain("wersja 7");
    expect(screen.getByRole("list", { name: "Miniatury użyte w porównaniu" }).textContent).toContain("Miniatura „Hero”: 40\u00a0×\u00a030");
  });
});

describe("Plan: create frame from requirement and state coverage (M6-02.02, M6-03.01)", () => {
  let kit: PlanTestKit;
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-stage3-plan");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  const frameNames = (project: LocalProject) =>
    snapshotView(project.commands.getSnapshot())
      .manifest.pages.flatMap((page) => page.nodes)
      .filter((entry) => entry.kind === "frame")
      .map((entry) => entry.name);

  it("creates one undoable frame linked to the requirement, once, and coverage follows the document", async () => {
    const entry = await kit.project("proj-s3", { storedBrief: undefined });
    await kit.render("proj-s3");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Koszyk" } });
    fireEvent.change(screen.getByTestId("requirement-new-acceptance"), { target: { value: "Pokazuje produkty" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    const button = await screen.findByTestId("create-frame-req-1");
    expect(button).toHaveAccessibleName("Utwórz ramkę dla wymagania #1: Koszyk");
    expect(frameNames(entry.project)).toEqual([]);
    const revisionBefore = entry.project.commands.getRevision();

    fireEvent.click(button);
    expect(frameNames(entry.project)).toEqual(["Koszyk"]);
    // One command batch = one revision = one undo step.
    expect(entry.project.commands.getRevision()).toBe(revisionBefore + 1);
    expect(screen.getByTestId("create-frame-notice").textContent).toContain("Utworzono ramkę „Koszyk”");
    // The button is replaced by the link: a second click cannot create a second frame.
    await waitFor(() => expect(screen.queryByTestId("create-frame-req-1")).toBeNull());
    expect(screen.getByTestId("requirement-frame-req-1").textContent).toBe("Ramka: Koszyk");
    expect(frameNames(entry.project)).toEqual(["Koszyk"]);

    // Coverage is computed from the document: the frame covers the default state only.
    await waitFor(() => expect(screen.getByTestId("plan-state-coverage-summary").textContent).toContain("Wymagane stany: 1 z 4"));
    const group = screen.getByTestId("plan-coverage-screen-screen-1");
    expect(group).toHaveAttribute("data-frame-exists", "true");
    expect(screen.getByTestId("plan-coverage-state-screen-1:default")).toHaveAttribute("data-covered", "true");
    expect(screen.getByTestId("plan-coverage-state-screen-1:default").textContent).toContain("Pokazuje go ramka „Koszyk”");
    expect(screen.getByTestId("plan-coverage-state-screen-1:empty")).toHaveAttribute("data-covered", "false");

    // A layer named after a state inside the frame covers that state (a Design edit, import or undo lands here the same way).
    const snapshot = snapshotView(entry.project.commands.getSnapshot());
    const page = snapshot.manifest.pages[0]!;
    const frameId = page.nodes.find((n) => n.kind === "frame")!.id.value;
    act(() => {
      const applied = entry.project.commands.applyBatch({
        expected_revision: entry.project.commands.getRevision(),
        operations: [
          {
            kind: "CreateNode",
            node: node({
              id: parseId("layer-empty"),
              kind: "rect",
              name: "Pusto – brak produktów",
              parent_id: parseId(frameId),
              geometry: { x: 10, y: 10, width: 100, height: 40, rotation: 0 },
            }),
            page_id: page.id,
          },
        ],
        actor,
      });
      expect(applied.ok).toBe(true);
    });
    await waitFor(() => expect(screen.getByTestId("plan-state-coverage-summary").textContent).toContain("Wymagane stany: 2 z 4"));
    expect(screen.getByTestId("plan-coverage-state-screen-1:empty").textContent).toContain("Pokazuje go warstwa „Pusto – brak produktów”");
    expect(screen.getByTestId("plan-coverage-state-screen-1:loading")).toHaveAttribute("data-covered", "false");

    // Undo the layer: coverage drops again. Undo the frame: the screen reports no frame and the button comes back.
    act(() => {
      expect(entry.project.commands.undo().ok).toBe(true);
      expect(entry.project.commands.undo().ok).toBe(true);
    });
    expect(frameNames(entry.project)).toEqual([]);
    await waitFor(() => expect(screen.getByTestId("plan-state-coverage-summary").textContent).toContain("Wymagane stany: 0 z 4"));
    expect(screen.getByTestId("plan-coverage-screen-screen-1")).toHaveAttribute("data-frame-exists", "false");
    expect(await screen.findByTestId("create-frame-req-1")).toBeInTheDocument();
  });

  it("a declared state exception is listed with its reason and never counts as coverage", async () => {
    await kit.project("proj-s3x", { storedBrief: undefined });
    await kit.render("proj-s3x");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Koszyk" } });
    fireEvent.change(screen.getByTestId("requirement-new-acceptance"), { target: { value: "Pokazuje produkty" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    fireEvent.click(await screen.findByTestId("create-frame-req-1"));
    await waitFor(() => expect(screen.getByTestId("plan-state-coverage-summary").textContent).toContain("Wymagane stany: 1 z 4"));
    expect(screen.queryByTestId("plan-state-coverage-exceptions")).toBeNull();

    fireEvent.change(screen.getByTestId("plan-coverage-exception-reason-screen-1:empty"), { target: { value: "Koszyk nigdy nie jest pusty" } });
    fireEvent.click(screen.getByTestId("plan-coverage-exception-add-screen-1:empty"));

    const detail = await screen.findByTestId("plan-coverage-exception-screen-1:empty");
    expect(detail.textContent).toContain("wyjątek, nie pokrycie");
    expect(detail.textContent).toContain("Powód: Koszyk nigdy nie jest pusty");
    expect(detail.textContent).toContain("Autor: local-owner");
    // Still not covered, totals unchanged, exception counted separately.
    expect(screen.getByTestId("plan-coverage-state-screen-1:empty")).toHaveAttribute("data-covered", "false");
    expect(screen.getByTestId("plan-state-coverage-summary").textContent).toContain("Wymagane stany: 1 z 4");
    expect(screen.getByTestId("plan-state-coverage-exceptions").textContent).toContain("Wyjątki (nie są pokryciem): 1");

    fireEvent.click(screen.getByTestId("plan-coverage-exception-remove-screen-1:empty"));
    await waitFor(() => expect(screen.queryByTestId("plan-coverage-exception-screen-1:empty")).toBeNull());
    expect(screen.queryByTestId("plan-state-coverage-exceptions")).toBeNull();
  });

  it("creates the frame of a missing state once, from the coverage card (M6-02.02)", async () => {
    const entry = await kit.project("proj-s3s", { storedBrief: undefined });
    await kit.render("proj-s3s");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Koszyk" } });
    fireEvent.change(screen.getByTestId("requirement-new-acceptance"), { target: { value: "Pokazuje produkty" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    // No frame yet: there is nothing to put a state next to.
    await screen.findByTestId("create-frame-req-1");
    expect(screen.queryByTestId("plan-coverage-create-screen-1:empty")).toBeNull();
    fireEvent.click(screen.getByTestId("create-frame-req-1"));

    const button = await screen.findByTestId("plan-coverage-create-screen-1:empty");
    expect(button).toHaveAccessibleName("Utwórz ramkę stanu „Pusto” ekranu Koszyk");
    const revisionBefore = entry.project.commands.getRevision();
    // Two presses before React redraws: the second finds the state covered.
    act(() => {
      button.click();
      button.click();
    });
    expect(frameNames(entry.project)).toEqual(["Koszyk", "Koszyk – Pusto"]);
    expect(entry.project.commands.getRevision()).toBe(revisionBefore + 1);
    await waitFor(() => expect(screen.getByTestId("plan-state-coverage-summary").textContent).toContain("Wymagane stany: 2 z 4"));
    expect(screen.queryByTestId("plan-coverage-create-screen-1:empty")).toBeNull();
    // What was made is one press away.
    expect(screen.getByTestId("plan-coverage-open-screen-1:empty").getAttribute("href")).toContain("/p/proj-s3s/design/");
    expect(screen.getByTestId("requirement-frame-req-1").querySelector("a")!.getAttribute("href")).toContain("?node=");

    // One undo step removes it, and the button comes back.
    act(() => {
      expect(entry.project.commands.undo().ok).toBe(true);
    });
    expect(frameNames(entry.project)).toEqual(["Koszyk"]);
    expect(await screen.findByTestId("plan-coverage-create-screen-1:empty")).toBeInTheDocument();
  });

  it("does not create a frame twice for a requirement that already has an existing frame", async () => {
    const entry = await kit.project("proj-s3b");
    await kit.render("proj-s3b");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Płatność" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    fireEvent.click(await screen.findByTestId("create-frame-req-1"));
    await waitFor(() => expect(screen.queryByTestId("create-frame-req-1")).toBeNull());
    expect(frameNames(entry.project)).toEqual(["Płatność"]);
    // A second requirement gets its own frame next to the first, never on top of it.
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Potwierdzenie" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    fireEvent.click(await screen.findByTestId("create-frame-req-2"));
    expect(frameNames(entry.project)).toEqual(["Płatność", "Potwierdzenie"]);
    const frames = snapshotView(entry.project.commands.getSnapshot()).manifest.pages[0]!.nodes.filter((n) => n.kind === "frame");
    expect(frames[1]!.geometry.x).toBeGreaterThanOrEqual(frames[0]!.geometry.x + frames[0]!.geometry.width);
  });

  it("read view shows the coverage too, without any create button", async () => {
    await kit.render("proj-s3c", { storedBrief: createStarterBrief("Projekt") });
    expect(screen.getByTestId("plan-state-coverage-summary")).toBeInTheDocument();
    expect(screen.queryByTestId(/^(create-frame|plan-coverage-(create|exception-add))-/)).toBeNull();
  });
});

describe("EN catalog for Plan/Review wiring", () => {
  it("has a translated, non-Polish entry for every new key", () => {
    const keys = Object.keys(pl).filter((key) => /^(plan\.(coverage|createFrame|newScreenState|requirementFrame)|review\.(scope|compare))/.test(key));
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) {
      expect(en[key as keyof typeof en], key).toBeDefined();
      expect(en[key as keyof typeof en], key).not.toBe(pl[key as keyof typeof pl]);
      expect(en[key as keyof typeof en], key).not.toMatch(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/);
    }
  });
});
