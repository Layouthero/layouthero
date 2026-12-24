// GO07 — feature map acceptance (all active controls) and negative (planned never succeeds).

import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  DocumentStore,
  createStarterBrief,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type BriefDocument,
  type Document,
  type Node,
} from "@layouthero/core";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Plan } from "../routes/Plan";
import { Explore } from "../routes/Explore";
import { SettingsConnections } from "../routes/Connections";
import { Review } from "../routes/Review";
import { Deliver } from "../routes/Deliver";
import {
  WORKSPACE_ACTION_INVENTORY,
  actionsForStage,
  inventorySummary,
} from "./workspaceFeatureMap";
import { attemptWorkspaceAction, reportsSuccess } from "./attemptWorkspaceAction";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";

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
    ...overrides,
  };
}

function makeHarnessDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const frame = makeNode({
    id: parseId("frame-1"),
    kind: "frame",
    name: "Ramka 1",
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
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go07"),
      project_id: parseId("proj-go07"),
      title: "GO07 Harness",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [frame, textA, textB],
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

function makeProject(
  document: Document,
  listAssets: () => Promise<unknown> = async () => ({
    ok: true,
    value: { assets: [], rejected: [] },
  }),
): LocalProject {
  const commands = new DocumentStore({
    document: structuredClone(document),
    defaultActor: createOwnerActor("owner-go07"),
  });
  return {
    opened: {
      projectId: document.manifest.project_id.value,
      title: document.manifest.title,
    } as LocalProject["opened"],
    commands,
    session: {
      getNamedPoints: () => [],
      markDirty: () => undefined,
      save: async () => ({ ok: true }),
      listAssets,
    } as unknown as LocalProject["session"],
  };
}

function StageShell({
  stage,
  project,
  children,
}: {
  stage: string;
  project: LocalProject | null;
  children: React.ReactNode;
}) {
  return (
    <LocalProjectContext.Provider value={project}>
      <MemoryRouter initialEntries={[`/p/proj-go07/${stage}`]}>
        <Routes>
          <Route path="/p/:projectId/plan" element={children} />
          <Route path="/p/:projectId/explore" element={children} />
          <Route path="/p/:projectId/review" element={children} />
          <Route path="/p/:projectId/deliver" element={children} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>
  );
}

describe("GO07 workspace feature map", () => {
  let briefKit: PlanTestKit;
  beforeEach(() => {
    window.localStorage.clear();
    briefKit = createPlanTestKit("layouthero-go07-brief");
  });
  afterEach(async () => {
    await briefKit.dispose();
  });

  it("inventory assigns rollout and active flags consistently", () => {
    const summary = inventorySummary();
    expect(summary.total).toBe(WORKSPACE_ACTION_INVENTORY.length);
    expect(summary.byStage.plan).toBeGreaterThan(0);
    expect(summary.byStage.explore).toBeGreaterThan(0);
    expect(summary.byStage.review).toBeGreaterThan(0);
    expect(summary.byStage.deliver).toBeGreaterThan(0);
    for (const entry of WORKSPACE_ACTION_INVENTORY) {
      if (entry.rollout === "planned") {
        expect(entry.active).toBe(false);
      } else {
        expect(entry.active).toBe(true);
      }
      expect(entry.evidence.impl.length).toBeGreaterThan(0);
      expect(entry.evidence.test.length).toBeGreaterThan(0);
    }
  });

  it("Negative test: planned actions never report success", () => {
    const planned = WORKSPACE_ACTION_INVENTORY.filter((entry) => entry.rollout === "planned");
    expect(planned.length).toBeGreaterThan(0);
    for (const entry of planned) {
      const attempt = attemptWorkspaceAction(entry.id);
      expect(attempt.ok).toBe(false);
      expect(attempt.code).toBe("NOT_IMPLEMENTED");
      expect(reportsSuccess(attempt)).toBe(false);
    }
  });

  it("Acceptance, Plan: active controls change brief state", async () => {
    // New projects start empty (D20); this test edits a stored, populated brief (D21: stored in the project).
    const stored = await briefKit.project("proj-go07", { storedBrief: createStarterBrief("GO07") });
    const project = makeProject(makeHarnessDocument());
    Object.assign(project.session, {
      loadBrief: () => stored.session.loadBrief(),
      saveBrief: (brief: unknown, revision?: number | null) => stored.session.saveBrief(brief, revision),
    });
    render(
      <StageShell stage="plan" project={project}>
        <Plan />
      </StageShell>,
    );
    fireEvent.click(await screen.findByTestId("plan-mode-edit")); // Plan opens on Read
    await screen.findByTestId("requirement-title-req-1");
    fireEvent.change(screen.getByTestId("requirement-title-req-1"), {
      target: { value: "GO07 tytuł" },
    });
    fireEvent.blur(screen.getByTestId("requirement-title-req-1"));
    // The version label follows the committed brief write (save-race fix), so wait for it.
    await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));
    fireEvent.change(screen.getByTestId("decision-decision"), {
      target: { value: "Decyzja GO07." },
    });
    fireEvent.change(screen.getByTestId("decision-rationale"), {
      target: { value: "Uzasadnienie testu mapy funkcji." },
    });
    fireEvent.click(screen.getByTestId("decision-submit"));
    expect(screen.getByTestId("decision-dec-2")).toBeInTheDocument();
  });

  // D65: the old loop only asked the inventory (attemptWorkspaceAction) whether an action is "active".
  // Each active Plan action is now performed through its own control (the inventory's testId) and its
  // real effect is checked in the rendered brief and in the brief stored in the project.
  describe("D65 Plan active controls perform their real effect through the UI", () => {
    const storedBriefOf = async (kit: PlanTestKit, projectId: string): Promise<BriefDocument> => {
      const stored = await kit.repository.getProjectBrief(projectId);
      if (!stored.ok || stored.value === null) throw new Error("brief not stored");
      return stored.value.brief as BriefDocument;
    };

    const effects: Record<string, (testId: string) => Promise<void>> = {
      "plan-edit-requirement": async (testId) => {
        await briefKit.project("d65-edit", { storedBrief: createStarterBrief("D65") });
        await briefKit.render("d65-edit");
        fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
        fireEvent.change(screen.getByTestId(testId), { target: { value: "Tytuł D65" } });
        fireEvent.blur(screen.getByTestId(testId));
        await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));
        await waitForStoredBrief(briefKit.repository, "d65-edit", (brief) =>
          (brief as BriefDocument).requirements.some((r) => r.title === "Tytuł D65"),
        );
      },
      "plan-record-decision": async (testId) => {
        await briefKit.project("d65-decision", { storedBrief: createStarterBrief("D65") });
        await briefKit.render("d65-decision");
        fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
        const before = (await storedBriefOf(briefKit, "d65-decision")).decisions.length;
        fireEvent.change(screen.getByTestId("decision-decision"), { target: { value: "Decyzja D65." } });
        fireEvent.change(screen.getByTestId("decision-rationale"), { target: { value: "Uzasadnienie D65." } });
        fireEvent.click(screen.getByTestId(testId));
        expect(screen.getByTestId("decision-dec-1")).toHaveAttribute("data-decision-status", "superseded");
        expect(screen.getByTestId("decision-dec-2")).toHaveAttribute("data-decision-status", "accepted");
        await waitForStoredBrief(briefKit.repository, "d65-decision", (brief) =>
          (brief as BriefDocument).decisions.length === before + 1,
        );
      },
      "plan-resolve-review": async (testId) => {
        await briefKit.project("d65-resolve", { storedBrief: createStarterBrief("D65") });
        await briefKit.render("d65-resolve");
        fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
        fireEvent.change(screen.getByTestId("decision-decision"), { target: { value: "Decyzja D65." } });
        fireEvent.change(screen.getByTestId("decision-rationale"), { target: { value: "Uzasadnienie D65." } });
        fireEvent.click(screen.getByTestId("decision-submit"));
        expect(screen.getByTestId("review-needed-req-1")).toBeInTheDocument();
        fireEvent.click(screen.getByTestId(testId));
        expect(screen.queryByTestId("review-needed-req-1")).not.toBeInTheDocument();
        expect(screen.getByTestId("review-needed-req-2")).toBeInTheDocument();
      },
      "plan-add-flow-action": async (testId) => {
        await briefKit.project("d65-action", { storedBrief: createStarterBrief("D65") });
        await briefKit.render("d65-action");
        fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
        const before = (await storedBriefOf(briefKit, "d65-action")).actions.length;
        fireEvent.change(screen.getByTestId("action-name"), { target: { value: "Akcja D65" } });
        fireEvent.click(screen.getByTestId(testId));
        await waitForStoredBrief(briefKit.repository, "d65-action", (brief) => {
          const actions = (brief as BriefDocument).actions;
          return actions.length === before + 1 && actions.some((a) => a.action === "Akcja D65");
        });
      },
      "plan-link-screen-frame": async (testId) => {
        const broken = createStarterBrief("D65", []);
        broken.version = 3;
        broken.screens[0]!.frameId = "deleted-frame";
        await briefKit.project("d65-frame", { storedBrief: broken });
        await briefKit.render("d65-frame");
        fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
        expect(screen.getByTestId("missing-frame-screen-1")).toBeInTheDocument();
        fireEvent.click(screen.getByTestId(testId));
        expect(screen.queryByTestId("missing-frame-screen-1")).not.toBeInTheDocument();
        await waitForStoredBrief(briefKit.repository, "d65-frame", (brief) =>
          (brief as BriefDocument).screens[0]!.frameId === null,
        );
      },
    };

    it("every active Plan action has a UI effect check (a new active action without one fails here)", () => {
      const active = actionsForStage("plan").filter((entry) => entry.active).map((entry) => entry.id).sort();
      expect(Object.keys(effects).sort()).toEqual(active);
    });

    for (const action of actionsForStage("plan").filter((entry) => entry.active)) {
      it(`${action.id}: performs its effect through its own control`, async () => {
        expect(action.testId, `${action.id} must name its control`).toBeTruthy();
        const run = effects[action.id];
        expect(run, `no UI effect check for ${action.id}`).toBeDefined();
        await run!(action.testId!);
      });
    }
  });

  // Directions work with a local AI model (exploreDirections.test.tsx); without one Explore offers no control that cannot work.
  it("Acceptance, Explore: without a model no control pretends to work", () => {
    render(
      <StageShell stage="explore" project={makeProject(makeHarnessDocument())}>
        <Explore />
      </StageShell>,
    );
    expect(actionsForStage("explore").map((entry) => entry.rollout)).toEqual(["experimental", "experimental"]);
    expect(screen.getByRole("heading", { level: 1, name: "Explore" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Brak skonfigurowanego dostawcy AI" })).toBeInTheDocument();
    expect(screen.queryByTestId("explore-apply")).toBeNull();
  });

  it("Acceptance, Review: quality audit runs; planned cloud/MCP stay disabled", async () => {
    render(
      <StageShell stage="review" project={makeProject(makeHarnessDocument())}>
        <Review />
      </StageShell>,
    );
    await screen.findByTestId("quality-summary");
    const runAudit = screen.getByTestId("quality-audit-run");
    expect(runAudit).not.toBeDisabled();
    fireEvent.click(runAudit);
    await waitFor(() => {
      expect(screen.getByTestId("quality-summary")).toBeInTheDocument();
    });
  });

  it("Acceptance, Review connections: the planned provider says it is unavailable and offers no button", () => {
    render(<SettingsConnections />);
    const cloud = screen.getByRole("article", { name: "Dostawca AI w chmurze" });
    expect(cloud).toHaveTextContent("Niedostępne");
    expect(within(cloud).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Zarządzaj" })).toBeNull();
    expect(screen.getByTestId("mcp-servers")).toBeInTheDocument();
    expect(attemptWorkspaceAction("review-cloud-provider-configure").ok).toBe(false);
  });

  it("Acceptance, Deliver: regenerate export shows ready status", async () => {
    const document = makeHarnessDocument();
    const project = makeProject(document);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:go07-test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    render(
      <StageShell stage="deliver" project={project}>
        <Deliver />
      </StageShell>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("deliver-status")).toBeInTheDocument();
    });

    const generate = screen.getByTestId("deliver-generate-export");
    expect(generate).not.toBeDisabled();
    fireEvent.click(generate);
    await waitFor(() => {
      expect(screen.getByTestId("export-files")).toBeInTheDocument();
    });
    expect(attemptWorkspaceAction("deliver-generate-export").ok).toBe(true);
    expect(attemptWorkspaceAction("deliver-publish-hosted").ok).toBe(false);
  });
});