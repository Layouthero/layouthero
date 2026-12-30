// GO14 — executes the route acceptance matrix against the real components.
// Writes evidence only when GO14_WRITE=1 (docs/production-plan/evidence/GO14).

import * as React from "react";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import {
  DocumentStore,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  canonicalJson,
  createOwnerActor,
  createStarterBrief,
  parseId,
  resolveInstance,
  resolveNodePaint,
  type Component,
  type Document,
  type Node,
  type Token,
} from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { buttonComponent, cardComponent, linkComponent, makeDsDoc, makeNode as makeDsNode } from "../canvas/dsUi.fixture";
import { ImportWizard } from "../components/ImportWizard";
import { AssetPanel } from "../components/AssetPanel";
import { HelpDrawer } from "../components/HelpDrawer";
import { ONBOARDING_STORAGE_KEY } from "../components/OnboardingHints";
import { StarterTemplatePicker, type StarterSelection } from "../components/StarterTemplatePicker";
import { instantiateStarterKit } from "../kits/starterKits";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas";
import { Plan } from "../routes/Plan";
import { Play, type PlayRasterize } from "../routes/Play";
import { playBrief, playDocument } from "../play/playFixture.test.util";
import { createPlanTestKit, waitForStoredBrief } from "../test/planProject";
import { PREFERENCES_STORAGE_KEY } from "../preferences";
import { SettingsConnections } from "../routes/Connections";
import { Review, SettingsPreferences } from "../routes/Review";
import { Deliver } from "../routes/Deliver";
import { Design, type DesignAssetPersistence } from "../routes/Design";
import { Projects, NewProject } from "../routes/Projects";
import { ProjectDesign } from "../routes/ProjectDesign";
import { createCheckpointRepository, createProjectSession, type IndexedDbCheckpointRepository } from "../storage/index";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb";
import { attemptWorkspaceAction } from "./attemptWorkspaceAction";
import { greenFrameOperations, installFakeAi, resetFakeAi } from "../ai/aiTest.fixture";
import {
  EXTRA_DECLARATIONS,
  ROUTE_DECLARATIONS,
  SURFACE_DECLARATIONS,
  evaluateRoute,
  matrixProblems,
  renderMatrixMarkdown,
  summarizeResults,
  type MatrixFile,
  type ProbeObservation,
  type RouteDeclaration,
  type RouteResult,
} from "./routeAcceptance";
import { catchFiles, effect, stageProbes, takeEffects } from "./go14.probes.fixture";

// --- helpers -----------------------------------------------------------------

// vitest runs with cwd = apps/web
const REPO_ROOT = `${resolve(process.cwd(), "../..")}/`;

function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing: ${what}`);
  return value;
}

function expectOk(condition: unknown, what: string): void {
  if (!condition) throw new Error(`not observed: ${what}`);
}

function makeNode(
  o: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">,
): Node {
  return {
    parent_id: o.parent_id ?? null,
    children: o.children ?? [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: o.paint ?? { kind: "none" },
    asset_ref: o.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(o.text !== undefined ? { text: o.text } : {}),
    ...o,
  };
}

function makeDocument(withMissingAsset = false): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const children = [parseId("text-a")];
  const nodes: Node[] = [
    makeNode({
      id: parseId("frame-1"),
      kind: "frame",
      name: "Ramka 1",
      geometry: { x: 0, y: 0, width: 300, height: 240, rotation: 0 },
      children,
    }),
    makeNode({
      id: parseId("text-a"),
      kind: "text",
      name: "Headline",
      parent_id: parseId("frame-1"),
      geometry: { x: 0, y: 0, width: 180, height: 40, rotation: 0 },
      text: { characters: "Headline", font_size: 20, font_id: "inter-regular-4.0" },
    }),
  ];
  const roots = [parseId("frame-1")];
  if (withMissingAsset) {
    nodes.push(
      makeNode({
        id: parseId("missing-asset"),
        kind: "image",
        name: "Missing image",
        geometry: { x: 200, y: 120, width: 80, height: 40, rotation: 0 },
        asset_ref: "sha256:missing",
      }),
    );
    roots.push(parseId("missing-asset"));
  }
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14"),
      project_id: parseId("proj-go14"),
      title: "GO14 harness",
      created_at: iso,
      updated_at: iso,
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: roots }],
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
    defaultActor: createOwnerActor("owner-go14"),
  });
  return {
    opened: { projectId: "proj-go14", title: document.manifest.title } as LocalProject["opened"],
    commands,
    session: {
      getNamedPoints: () => [],
      markDirty: () => undefined,
      save: async () => ({ ok: true }),
      listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
    } as unknown as LocalProject["session"],
  };
}

function testRepository(): { repository: IndexedDbCheckpointRepository; env: MockIndexedDbEnvironment; bus: ReturnType<typeof createMockBroadcastChannelBus> } {
  const env = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  const repository = createCheckpointRepository({
    dbName: "layouthero-go14",
    tabId: "tab-go14",
    indexedDB: env.factory,
    broadcastChannelFactory: bus,
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
  return { repository, env, bus };
}

/** UX01: create navigates to Design; this stands in for the route so the probe asserts the destination. */
function GO14DesignLanding() {
  return <h1>Widok Design</h1>;
}

function renderProjects(repository: IndexedDbCheckpointRepository, initial = "/projects") {
  const router = createMemoryRouter(
    [
      { path: "/projects", element: <Projects repository={repository} /> },
      { path: "/projects/new", element: <NewProject repository={repository} /> },
      { path: "/p/:projectId/plan", element: <Plan /> },
      { path: "/p/:projectId/design/:pageId", element: <GO14DesignLanding /> },
    ],
    { initialEntries: [initial] },
  );
  return render(<RouterProvider router={router} />);
}

function makeLayerDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const nodes: Node[] = [
    makeNode({
      id: parseId("layer-a"),
      kind: "frame",
      name: "Layer A",
      geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 },
    }),
    makeNode({
      id: parseId("layer-b"),
      kind: "rect",
      name: "Layer B",
      geometry: { x: 220, y: 0, width: 120, height: 80, rotation: 0 },
      paint: { kind: "solid", r: 40, g: 100, b: 200, a: 255 },
    }),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-layers"),
      project_id: parseId("proj-go14-layers"),
      title: "GO14 layers",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: [parseId("layer-a"), parseId("layer-b")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeLayoutDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const nodes: Node[] = [
    makeNode({
      id: parseId("frame-1"),
      kind: "frame",
      name: "Ramka 1",
      geometry: { x: 0, y: 0, width: 300, height: 240, rotation: 0 },
      children: [parseId("rect-a"), parseId("rect-b")],
    }),
    makeNode({
      id: parseId("rect-a"),
      kind: "rect",
      name: "Rect A",
      parent_id: parseId("frame-1"),
      geometry: { x: 0, y: 0, width: 180, height: 40, rotation: 0 },
      paint: { kind: "solid", r: 40, g: 100, b: 200, a: 255 },
    }),
    makeNode({
      id: parseId("rect-b"),
      kind: "rect",
      name: "Rect B",
      parent_id: parseId("frame-1"),
      geometry: { x: 0, y: 40, width: 180, height: 40, rotation: 0 },
      paint: { kind: "solid", r: 200, g: 100, b: 40, a: 255 },
    }),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-layout"),
      project_id: parseId("proj-go14-layout"),
      title: "GO14 layout",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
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

function makeProposalDocument(): Document {
  const doc = makeDocument();
  return {
    ...doc,
    tokens: [
      {
        id: parseId("token-existing"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
    ],
  };
}

function makeVectorDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const curve = {
    id: "c1",
    p0: { x: 0, y: 0 },
    c1: { x: 20, y: 80 },
    c2: { x: 80, y: -20 },
    p1: { x: 100, y: 10 },
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-vector"),
      project_id: parseId("proj-go14-vector"),
      title: "GO14 vector",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            makeNode({
              id: parseId("path-1"),
              kind: "rect",
              name: "Vector Path",
              geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
              paint: { kind: "solid", r: 60, g: 120, b: 220, a: 255 },
              surface: { curves: [curve] },
            }),
          ],
          ordered_root_ids: [parseId("path-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeTokenDocument(options: { emptyTokens?: boolean; locked?: boolean } = {}): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const root = makeNode({
    id: parseId("root-frame"),
    kind: "frame",
    name: "Card",
    locked: options.locked ?? false,
    geometry: { x: 0, y: 0, width: 320, height: 180, rotation: 0 },
    children: [parseId("override-rect"), parseId("title-text")],
    layout: {
      kind: "column",
      gap: 8,
      padding: { top: 8, right: 8, bottom: 8, left: 8 },
      align: "start",
    },
    paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 },
    token_bindings: options.emptyTokens
      ? undefined
      : {
          fill: parseId("tok-surface"),
          gap: parseId("tok-gap"),
          radius: parseId("tok-radius"),
        },
  });
  const overrideRect = makeNode({
    id: parseId("override-rect"),
    kind: "rect",
    name: "Override Box",
    parent_id: parseId("root-frame"),
    geometry: { x: 8, y: 8, width: 100, height: 40, rotation: 0 },
    paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
    overrides: {
      paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
    },
    token_bindings: options.emptyTokens ? undefined : { fill: parseId("tok-surface") },
  });
  const titleText = makeNode({
    id: parseId("title-text"),
    kind: "text",
    name: "Heading",
    parent_id: parseId("root-frame"),
    geometry: { x: 8, y: 56, width: 200, height: 32, rotation: 0 },
    paint: { kind: "solid", r: 17, g: 24, b: 39, a: 255 },
    text: { characters: "Sample Heading", font_size: 16, font_id: PINNED_FONT_ID },
    token_bindings: options.emptyTokens ? undefined : { typography: parseId("tok-heading") },
  });
  const tokens: Token[] = options.emptyTokens
    ? []
    : [
        {
          id: parseId("tok-palette"),
          name: "palette.indigo",
          kind: { kind: "color" },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: null,
        },
        {
          id: parseId("tok-accent"),
          name: "brand.accent",
          kind: { kind: "color" },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: parseId("tok-palette"),
        },
        {
          id: parseId("tok-surface"),
          name: "surface.card",
          kind: { kind: "color" },
          value: { r: 255, g: 255, b: 255, a: 255 },
          alias: null,
          modes: {
            light: { r: 255, g: 255, b: 255, a: 255 },
            dark: { r: 32, g: 36, b: 49, a: 255 },
          },
        },
        {
          id: parseId("tok-heading"),
          name: "type.heading",
          kind: { kind: "typography" },
          value: { font_family: "Inter", font_size: 24, line_height: 32, font_weight: 700 },
          alias: null,
        },
        {
          id: parseId("tok-gap"),
          name: "space.gap",
          kind: { kind: "spacing" },
          value: 16,
          alias: null,
        },
        {
          id: parseId("tok-radius"),
          name: "radius.card",
          kind: { kind: "radius" },
          value: 12,
          alias: null,
        },
      ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-tokens"),
      project_id: parseId("proj-go14-tokens"),
      title: "GO14 tokens",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [root, overrideRect, titleText],
          ordered_root_ids: [parseId("root-frame")],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens,
    components: [],
  };
}

function makeComponentLibraryDocument(): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  const tplBtnRoot = makeNode({
    id: parseId("tpl-btn-root"),
    kind: "frame",
    name: "Button Root",
    children: [parseId("tpl-btn-label")],
    geometry: { x: 0, y: 0, width: 160, height: 40, rotation: 0 },
    layout: {
      kind: "row",
      gap: 8,
      padding: { top: 8, right: 12, bottom: 8, left: 12 },
      align: "center",
    },
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    semantic_role: "button",
    token_bindings: { fill: parseId("tok-primary") },
  });
  const tplBtnLabel = makeNode({
    id: parseId("tpl-btn-label"),
    kind: "text",
    name: "Button Label",
    parent_id: parseId("tpl-btn-root"),
    geometry: { x: 12, y: 10, width: 120, height: 20, rotation: 0 },
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    text: { characters: "Submit", font_size: 14, font_id: PINNED_FONT_ID },
  });
  const compBtn: Component = {
    id: parseId("comp-btn"),
    name: "ActionButton",
    group: "Actions",
    root_node_id: parseId("tpl-btn-root"),
    nodes: [tplBtnRoot, tplBtnLabel],
    overrides_whitelist: ["tpl-btn-label.text.characters", "paint", "token_bindings.fill"],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      {
        combination: { tone: "secondary", state: "default" },
        properties: { "token_bindings.fill": { token_id: "tok-secondary" } },
      },
    ],
  };
  const compBadge: Component = {
    id: parseId("comp-badge"),
    name: "StatusBadge",
    group: "Data Display",
    root_node_id: parseId("tpl-badge-root"),
    nodes: [
      makeNode({
        id: parseId("tpl-badge-root"),
        kind: "rect",
        name: "Badge Root",
        geometry: { x: 0, y: 0, width: 80, height: 24, rotation: 0 },
        paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
      }),
    ],
    overrides_whitelist: ["paint"],
  };
  const inst1 = makeNode({
    id: parseId("inst-btn-1"),
    kind: "instance",
    name: "Primary CTA",
    geometry: { x: 24, y: 24, width: 160, height: 40, rotation: 0 },
    component_ref: parseId("comp-btn"),
    overrides: { "tpl-btn-label.text.characters": "Continue" },
    variant: { tone: "primary", state: "default" },
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-comp"),
      project_id: parseId("proj-go14-comp"),
      title: "GO14 components",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Main",
          nodes: [inst1],
          ordered_root_ids: [parseId("inst-btn-1")],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [
      {
        id: parseId("tok-primary"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
      {
        id: parseId("tok-secondary"),
        name: "brand.secondary",
        kind: { kind: "color" },
        value: { r: 226, g: 232, b: 240, a: 255 },
        alias: null,
      },
    ],
    components: [compBtn, compBadge],
  };
}

function makeMultiSelectDocument(lockFrameC = false): Document {
  const iso = "2026-12-19T18:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-go14-multi"),
      project_id: parseId("proj-go14-multi"),
      title: "GO14 multi",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            makeNode({
              id: parseId("frame-a"),
              kind: "frame",
              name: "Frame A",
              geometry: { x: 10, y: 20, width: 200, height: 120, rotation: 0 },
            }),
            makeNode({
              id: parseId("frame-b"),
              kind: "frame",
              name: "Frame B",
              geometry: { x: 40, y: 20, width: 200, height: 120, rotation: 0 },
            }),
            makeNode({
              id: parseId("frame-c"),
              kind: "frame",
              name: "Frame C",
              locked: lockFrameC,
              geometry: { x: 60, y: 20, width: 200, height: 120, rotation: 0 },
            }),
            makeNode({
              id: parseId("frame-locked"),
              kind: "frame",
              name: "Locked Frame",
              locked: true,
              geometry: { x: 80, y: 20, width: 200, height: 120, rotation: 0 },
            }),
          ],
          ordered_root_ids: [parseId("frame-a"), parseId("frame-b"), parseId("frame-c"), parseId("frame-locked")],
          sections: [
            {
              id: parseId("sec-multi"),
              name: "Pair",
              frame_ids: [parseId("frame-a"), parseId("frame-b")],
            },
            {
              id: parseId("sec-locked"),
              name: "With Locked",
              frame_ids: [parseId("frame-c"), parseId("frame-locked")],
            },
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

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

async function renderEditorProject(initialDocument?: Document) {
  const { repository } = testRepository();
  const created = await repository.createProject({
    title: "GO14 editor",
    ...(initialDocument ? { initialDocument } : {}),
  });
  if (!created.ok) throw new Error(created.error.message);
  const session = createProjectSession({
    repository,
    projectId: created.value.projectId,
    initialProject: created.value,
    autosaveDebounceMs: 0,
  });
  const commands = new DocumentStore({ document: created.value.document });
  const pageId = created.value.document.manifest.pages[0]!.id.value;
  vi.stubGlobal("fetch", () => Promise.reject(new Error("wasm unavailable in test")));
  const view = render(
    <LocalProjectContext.Provider value={{ opened: created.value, commands, session }}>
      <MemoryRouter initialEntries={[`/p/${created.value.projectId}/design/${pageId}`]}>
        <Routes>
          <Route path="/p/:projectId/design/:pageId" element={<ProjectDesign />} />
        </Routes>
      </MemoryRouter>
    </LocalProjectContext.Provider>,
  );
  await screen.findByRole("application", { name: "Płótno projektu" });
  return {
    repository,
    session,
    commands,
    created: created.value,
    /** The document differs now from the one the probe started with (more than its counters). */
    changed: () => effect("document", created.value.document, commands.getDocument()),
    async close() {
      view.unmount();
      session.dispose();
      await repository.close();
      vi.unstubAllGlobals();
    },
  };
}

function svgFile(name: string, text: string): File {
  const file = new File([text], name, { type: "image/svg+xml" });
  const bytes = new TextEncoder().encode(text);
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });
  return file;
}

// --- probes ------------------------------------------------------------------

type Probe = () => Promise<ProbeObservation>;

const probes = new Map<string, Probe>();

probes.set("newProjectStarter", async () => {
  const { repository, env, bus } = testRepository();
  const view = renderProjects(repository, "/projects/new");
  const entry = screen.getByRole("heading", { name: /Nowy projekt/i }) ? "heading Nowy projekt at /projects/new" : null;
  fireEvent.change(screen.getByLabelText(/Nazwa projektu/i), { target: { value: "GO14 Landing" } });
  fireEvent.click(screen.getByTestId("starter-option-example-landing"));
  fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
  await waitFor(() => expectOk(screen.queryByRole("heading", { name: /Widok Design/i }), "navigation to design (UX01)"), { timeout: 5000 });
  const listed = await act(async () => repository.listProjects());
  expectOk(listed.ok && listed.value.length === 1, "one project stored");
  const summary = need(listed.ok ? listed.value[0] : null, "summary");
  const reload = createCheckpointRepository({
    dbName: "layouthero-go14",
    tabId: "tab-go14-reload",
    indexedDB: env.factory,
    broadcastChannelFactory: bus,
  });
  const reopened = await act(async () => reload.open(summary.projectId));
  expectOk(reopened.ok, "project reopens from storage");
  if (!reopened.ok) throw new Error("reopen failed");
  const page = need(reopened.value.document.manifest.pages[0], "page");
  expectOk(page.name === "Strona główna" && page.nodes.length > 0, "starter page content");
  const stored = await reload.listProjectAssets(reopened.value.projectId);
  expectOk(stored.ok && stored.value.assets.length > 0, "starter assets stored");
  effect("database", [], listed.ok ? listed.value : []);
  view.unmount();
  return {
    entry,
    change: `project "${summary.title}" persisted and reopened with page ${page.name}`,
    output: `${page.nodes.length} nodes, ${stored.ok ? stored.value.assets.length : 0} assets after reload`,
  };
});

probes.set("projectsHome", async () => {
  const { repository } = testRepository();
  const created = await repository.createProject({ title: "GO14 Alfa" });
  if (!created.ok) throw new Error(created.error.message);
  renderProjects(repository);
  const entry = screen.getByRole("heading", { name: /^Projekty$/i }) ? "heading Projekty at /projects" : null;
  const title = await screen.findByTestId("project-title");
  expectOk(title.textContent === "GO14 Alfa", "seeded title");
  const link = screen.getByTestId("open-project-link") as HTMLAnchorElement;
  expectOk(link.getAttribute("href")?.includes(`/p/${created.value.projectId}`), "open link targets project");
  return {
    entry,
    change: "none: listing of repository content (seeded one project)",
    output: `card "${title.textContent}" links to ${link.getAttribute("href")}`,
  };
});

probes.set("projectsSearch", async () => {
  const { repository } = testRepository();
  for (const title of ["Alfa", "Żółty żółw", "Beta"]) {
    const created = await repository.createProject({ title });
    if (!created.ok) throw new Error(created.error.message);
  }
  renderProjects(repository);
  await waitFor(() => expectOk(screen.getAllByTestId("project-title").length === 3, "3 cards"));
  const titles = () => screen.getAllByTestId("project-title").map((node) => node.textContent);
  fireEvent.change(screen.getByRole("searchbox", { name: "Szukaj projektów" }), { target: { value: "zolw" } });
  expectOk(titles().join() === "Żółty żółw", "search narrows to one");
  fireEvent.change(screen.getByRole("searchbox", { name: "Szukaj projektów" }), { target: { value: "" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Sortowanie projektów" }), { target: { value: "title-asc" } });
  expectOk(titles().join() === "Alfa,Beta,Żółty żółw", "sorted ascending");
  return {
    entry: "searchbox and sort at /projects",
    change: "view state only: query and sort order",
    output: `search 'zolw' → 1 of 3; sort title-asc → ${titles().join(" / ")}`,
  };
});

probes.set("templates", async () => {
  function Harness() {
    const [selected, setSelected] = React.useState<StarterSelection>("blank");
    return <StarterTemplatePicker selected={selected} onSelect={setSelected} />;
  }
  render(<Harness />);
  expectOk(!screen.queryByTestId("starter-preview-panel"), "no preview for blank");
  fireEvent.click(screen.getByTestId("starter-option-example-mobile"));
  const panel = screen.getByTestId("starter-preview-panel");
  const text = panel.textContent ?? "";
  expectOk(/Autor/.test(text) && /licencja/.test(text) && /Ekrany/.test(text) && /W środku/.test(text), "preview fields");
  const first = instantiateStarterKit("example-mobile");
  const second = instantiateStarterKit("example-mobile");
  expectOk(first.manifest.document_id.value !== second.manifest.document_id.value, "copies get new ids");
  return {
    entry: "starter picker radiogroup",
    change: "none (preview only); two instantiations got distinct document ids",
    output: text.slice(0, 120),
  };
});

probes.set("planBrief", async () => {
  window.localStorage.clear();
  const kit = createPlanTestKit("layouthero-go14-plan-brief");
  try {
    const first = await kit.render("proj-go14-brief");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd
    const entry = screen.getByRole("heading", { level: 1, name: "Plan" }) ? "heading Plan at /p/:id/plan" : null;
    // New projects start with an empty brief (D20): add a requirement first, then edit it.
    expectOk(screen.queryByTestId("brief-empty") !== null, "empty brief state shown");
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "GO14 start" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    fireEvent.change(screen.getByTestId("requirement-title-req-1"), { target: { value: "GO14 wymaganie" } });
    fireEvent.blur(screen.getByTestId("requirement-title-req-1"));
    // The version label follows the committed brief write (save-race fix): wait for the store, then the label.
    const before = null; // a new project has no brief in the database
    const saved = await waitForStoredBrief(kit.repository, "proj-go14-brief", (brief) => (brief as { version: number }).version === 3);
    effect("database", before, saved);
    await waitFor(() => expectOk(screen.getByTestId("brief-version").textContent?.includes("Wersja briefu: 3"), "version 3"));
    first.unmount();
    await kit.render("proj-go14-brief");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd
    expectOk((screen.getByTestId("requirement-title-req-1") as HTMLInputElement).value === "GO14 wymaganie", "title persisted");
    return {
      entry,
      change: "requirement added then title edited, brief version 1 → 3",
      output: "title and version 3 restored after remount from the project (IndexedDB)",
    };
  } finally {
    await kit.dispose();
  }
});

probes.set("prototypePlay", async () => {
  window.localStorage.clear();
  const kit = createPlanTestKit("layouthero-go14-play");
  try {
    const entry = await kit.project("proj-go14-play", { storedBrief: playBrief({ home: "fa", detail: "fb", ghost: "f-gone" }) });
    const frames = [
      { id: "fa", name: "Ramka A" },
      { id: "fb", name: "Ramka B" },
    ];
    const project: LocalProject = { ...entry.project, commands: { getDocument: () => playDocument(frames), getSnapshot: () => playDocument(frames) } as unknown as DocumentStore };
    const rasterize: PlayRasterize = async (frameId) => ({
      ok: true,
      raster: { frameId, src: "data:image/png;base64,iVBORw0KGgo=", width: 200, height: 120, scale: 2 },
    });
    const Where = () => {
      const location = useLocation();
      return <p data-testid="where">{location.pathname + location.search}</p>;
    };
    const returnTo = "/p/proj-go14-play/design/page-1?node=fa";
    render(
      <LocalProjectContext.Provider value={project}>
        <MemoryRouter initialEntries={[{ pathname: "/p/proj-go14-play/play", search: "?choose", state: { returnTo } }]}>
          <Routes>
            <Route path="/p/:projectId/play" element={<><Play rasterize={rasterize} /><Where /></>} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </LocalProjectContext.Provider>,
    );
    // Entry: the chooser lists the frames linked by the brief; opening one starts the preview on that frame.
    const chooser = await screen.findByTestId("play-chooser");
    fireEvent.click(within(chooser).getByRole("link", { name: /Lista/ }));
    await waitFor(() => expectOk(screen.getByTestId("play-frame-img").getAttribute("data-frame-id") === "fa", "frame fa drawn"));
    expectOk(screen.getByTestId("where").textContent?.endsWith("?frame=fa"), "url carries the start frame");
    // Change: activating a transition moves the preview to the target frame.
    fireEvent.click(screen.getByRole("button", { name: "Otwórz szczegóły → Szczegóły" }));
    await waitFor(() => expectOk(screen.getByTestId("play-frame-img").getAttribute("data-frame-id") === "fb", "frame fb drawn"));
    expectOk(screen.getByTestId("play-frame-name").textContent === "Ramka: Ramka B", "frame heading changed to B");
    // Back restores the previous frame; Escape leaves for the page the preview was opened from.
    fireEvent.click(screen.getByTestId("play-back"));
    await waitFor(() => expectOk(screen.getByTestId("play-frame-img").getAttribute("data-frame-id") === "fa", "Back restores fa"));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expectOk(screen.getByTestId("where").textContent === returnTo, "Escape returns to the opening page"));
    return {
      entry: "/p/proj-go14-play/play chooser → ?frame=fa",
      change: "transition activated: frame fa → fb; Back: fb → fa",
      output: `frame image ids fa → fb → fa; Escape navigated to ${returnTo}`,
    };
  } finally {
    await kit.dispose();
  }
});

probes.set("planTraceability", async () => {
  window.localStorage.clear();
  const kit = createPlanTestKit("layouthero-go14-plan-trace");
  try {
    const broken = createStarterBrief("Demo", []);
    broken.version = 3;
    broken.screens[0]!.frameId = "deleted-frame";
    await kit.render("proj-go14-trace", { storedBrief: broken });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd
    expectOk(screen.getByTestId("brief-issue-list").querySelector('[data-code="MISSING_FRAME"]'), "MISSING_FRAME reported");
    fireEvent.click(screen.getByTestId("repair-frame-screen-1"));
    expectOk(!screen.queryByTestId("missing-frame-screen-1"), "missing frame cleared");
    fireEvent.change(screen.getByTestId("requirement-acceptance-req-1"), { target: { value: "" } });
    expectOk(screen.getByTestId("brief-issue-list").querySelector('[data-code="EMPTY_ACCEPTANCE"]'), "EMPTY_ACCEPTANCE reported");
    const saved = await waitForStoredBrief(kit.repository, "proj-go14-trace", (brief) => {
      const stored = brief as typeof broken;
      return stored.screens[0]!.frameId !== "deleted-frame" && stored.requirements[0]!.acceptance.length === 0;
    });
    effect("database", broken, saved);
    return {
      entry: "requirements and screens at /p/:id/plan",
      change: "frame link repaired; acceptance cleared",
      output: "issue list reports MISSING_FRAME before repair and EMPTY_ACCEPTANCE after clearing",
    };
  } finally {
    await kit.dispose();
  }
});

probes.set("planAudienceScenario", async () => {
  window.localStorage.clear();
  const kit = createPlanTestKit("layouthero-go14-plan-aud");
  try {
    const first = await kit.render("proj-go14-aud");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd
    fireEvent.change(screen.getByTestId("audience-new-name"), { target: { value: "Freelancerzy" } });
    fireEvent.click(screen.getByTestId("audience-add"));
    fireEvent.change(screen.getByTestId("scenario-new-title"), { target: { value: "Wysyła ofertę" } });
    fireEvent.click(screen.getByTestId("scenario-add"));
    expectOk((screen.getByTestId("audience-name-aud-1") as HTMLInputElement).value === "Freelancerzy", "audience added");
    expectOk((screen.getByTestId("scenario-title-sc-1") as HTMLInputElement).value === "Wysyła ofertę", "scenario added");
    const saved = await waitForStoredBrief(kit.repository, "proj-go14-aud", (brief) => {
      const b = brief as { audience: unknown[]; scenarios: unknown[] };
      return b.audience.length === 1 && b.scenarios.length === 1;
    });
    effect("database", null, saved);
    first.unmount();
    await kit.render("proj-go14-aud");
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    expectOk((screen.getByTestId("audience-name-aud-1") as HTMLInputElement).value === "Freelancerzy", "audience persisted");
    return {
      entry: "audience and scenario forms at /p/:id/plan (Edycja)",
      change: "audience aud-1 and scenario sc-1 added to the project brief",
      output: "both survive a remount from the project store (IndexedDB)",
    };
  } finally {
    await kit.dispose();
  }
});

probes.set("planDecisions", async () => {
  window.localStorage.clear();
  const kit = createPlanTestKit("layouthero-go14-plan-dec");
  try {
    // New projects start with an empty brief (D20); decisions need a stored, populated brief.
    await kit.render("proj-go14-dec", { storedBrief: createStarterBrief("GO14") });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd
    fireEvent.change(screen.getByTestId("decision-decision"), { target: { value: "Eksport po zatwierdzeniu." } });
    fireEvent.change(screen.getByTestId("decision-rationale"), { target: { value: "Audyt zmian." } });
    fireEvent.click(screen.getByTestId("decision-submit"));
    expectOk(screen.getByTestId("decision-dec-1").getAttribute("data-decision-status") === "superseded", "old superseded");
    expectOk(screen.getByTestId("decision-dec-2").getAttribute("data-decision-status") === "accepted", "new accepted");
    expectOk(screen.queryByTestId("review-needed-req-1"), "review marker set");
    const saved = await waitForStoredBrief(kit.repository, "proj-go14-dec", (brief) => (brief as { decisions: unknown[] }).decisions.length === 2);
    effect("database", createStarterBrief("GO14"), saved);
    return {
      entry: "decision form at /p/:id/plan",
      change: "decision dec-2 accepted, dec-1 superseded, review-needed markers set",
      output: screen.getByTestId("decision-dec-2").textContent?.slice(0, 80) ?? "",
    };
  } finally {
    await kit.dispose();
  }
});

probes.set("responsiveLab", async () => {
  const doc = instantiateStarterKit("kit-saas", "GO14 widths");
  const pageId = need(doc.manifest.pages[0], "page").id.value;
  const store = new DocumentStore({ document: doc });
  const base = store.getRevision();
  const scene = (d: Document, width: number, height: number): RendererScene => ({
    revision: d.manifest.revision,
    width,
    height,
    layoutContentHash: `go14-${width}`,
    nodes: [],
    diagnostics: [],
    png: new Uint8Array(0),
    rgba: new Uint8Array(width * height * 4),
  });
  const renderer = {
    project: scene,
    projectWire: (_w: unknown, width: number, height: number) => scene(doc, width, height),
    projectShapes: scene,
    projectShapesWire: (_w: unknown, width: number, height: number) => scene(doc, width, height),
    hitTest: () => null,
    dispose: () => {},
  } as unknown as RustRenderer;
  const assets: DesignAssetPersistence = {
    load: async () => ({ ok: true, value: { assets: [], rejected: [] } }),
    save: async () => ({ ok: false, error: { code: "VALIDATION", message: "unused" } }),
    remove: async () => ({ ok: false, error: { code: "VALIDATION", message: "unused" } }),
  } as DesignAssetPersistence;
  function Harness() {
    const [d, setD] = React.useState(store.getDocument());
    return (
      <Design
        document={d}
        pageId={pageId}
        loadRenderer={async () => renderer}
        assetPersistence={assets}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const r = applyCanvasCommand(store, batch);
          if (r.ok) setD(store.getDocument());
          return r;
        }}
      />
    );
  }
  render(<Harness />);
  const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
  await waitFor(() => expectOk(screen.queryByText("Płótno gotowe."), "renderer ready"));
  const seen: string[] = [];
  for (const [key, width] of [["2", "390"], ["3", "768"], ["4", "Ramki"]] as const) {
    fireEvent.keyDown(canvas, { key });
    await waitFor(() =>
      expectOk(
        screen.getByRole("button", { name: width, exact: true }).getAttribute("aria-pressed") === "true",
        `width ${width} pressed`,
      ),
    );
    seen.push(width);
    expectOk(store.getRevision() === base, "base revision unchanged");
  }
  return {
    entry: "Design canvas at /p/:id/design/:pageId",
    change: `no document change (revision stayed ${base}) while width switched`,
    output: `preview widths ${seen.join("/")} selected via keys 2/3/4`,
  };
});

probes.set("preferences", async () => {
  window.localStorage.clear();
  render(<SettingsPreferences />);
  const stored = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
  const before = screen.getByTestId("preferences-status").textContent;
  fireEvent.click(screen.getByRole("button", { name: "Zwarta" }));
  const after = screen.getByTestId("preferences-status").textContent;
  expectOk(before !== after, "density status text changes");
  effect("settings", stored, window.localStorage.getItem(PREFERENCES_STORAGE_KEY));
  return {
    entry: "/settings/preferences",
    change: "density preference toggled and stored",
    output: `${before} → ${after}`,
  };
});

probes.set("storageRecovery", async () => {
  const { repository } = testRepository();
  const created = await repository.createProject({ title: "GO14 recovery" });
  if (!created.ok) throw new Error(created.error.message);
  renderProjects(repository);
  await screen.findByTestId("project-title");
  const files = catchFiles();
  // Stage 3 moved Recovery export into the card's "Więcej" menu (role menuitem); locator only.
  fireEvent.click(screen.getByTestId("project-menu-button"));
  fireEvent.click(screen.getByRole("menuitem", { name: /Pobierz kopię odzyskiwania/i }));
  await waitFor(() => expectOk(files.names.length > 0, "download triggered"));
  const [name] = files.names;
  const text = await files.text();
  files.end();
  expectOk(/layouthero-recovery.*\.json$/.test(name!), "recovery file name");
  expectOk(text.includes("GO14 recovery") && text.includes(created.value.document.manifest.document_id.value), "the file holds the project");
  effect("file", null, JSON.parse(text));
  return { entry: "recovery command on project card", change: "file with the project and its document downloaded", output: name! };
});

probes.set("deleteConfirm", async () => {
  const { repository } = testRepository();
  const created = await repository.createProject({ title: "GO14 delete" });
  if (!created.ok) throw new Error(created.error.message);
  renderProjects(repository);
  await screen.findByTestId("project-title");
  fireEvent.click(screen.getByTestId("project-menu-button")); // Stage 3: Delete lives in the card menu
  fireEvent.click(screen.getByRole("menuitem", { name: /Przenieś do kosza/i }));
  fireEvent.click(screen.getByRole("button", { name: /Anuluj/ }));
  expectOk(screen.queryByTestId("project-card"), "cancel keeps the project");
  const kept = await repository.listProjects();
  fireEvent.click(screen.getByTestId("project-menu-button")); // Stage 3: Delete lives in the card menu
  fireEvent.click(screen.getByRole("menuitem", { name: /Przenieś do kosza/i }));
  fireEvent.click(within(screen.getByRole("dialog", { name: /Przenieś do kosza/ })).getByTestId("delete-confirm"));
  await waitFor(() => expectOk(!screen.queryByTestId("project-card"), "card removed"));
  const left = await repository.listProjects();
  effect("database", kept.ok && kept.value, left.ok && left.value);
  return {
    entry: "delete dialog on project card",
    change: "project removed from list only after confirm (cancel kept it)",
    output: "card absent after confirm",
  };
});

probes.set("helpDrawer", async () => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const onClose = vi.fn();
  window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
  render(<HelpDrawer isOpen onClose={onClose} />, {
    // HelpDrawer links to /starter-materials (GO09), so it needs a router.
    wrapper: ({ children }) => (
      <MemoryRouter>
        <div style={{ position: "relative" }}>{children}</div>
      </MemoryRouter>
    ),
  });
  expectOk(screen.getByRole("dialog", { name: /Pomoc i skróty klawiszowe/i }), "dialog");
  expectOk(screen.getByText(/Narzędzia/i) && screen.getByText(/Edycja/i), "shortcut groups");
  fireEvent.click(screen.getByRole("button", { name: /Pokaż podpowiedzi startowe ponownie/i }));
  expectOk(onClose.mock.calls.length === 1, "drawer closes after restoring hints");
  effect("settings", "1", window.localStorage.getItem(ONBOARDING_STORAGE_KEY));
  vi.unstubAllGlobals();
  return {
    entry: "HelpDrawer",
    change: "restore-hints button clears dismissal and closes",
    output: "shortcut groups Narzędzia/Edycja listed",
  };
});

probes.set("projectSettings", async () => {
  const { repository } = testRepository();
  const created = await repository.createProject({ title: "GO14 settings" });
  if (!created.ok) throw new Error(created.error.message);
  const first = renderProjects(repository);
  await screen.findByTestId("project-title");
  fireEvent.click(within(screen.getByTestId("project-card")).getByTestId("project-menu-button"));
  fireEvent.click(within(screen.getByTestId("project-card")).getByTestId("project-settings-button"));
  const dialog = await screen.findByRole("dialog", { name: "Ustawienia projektu" });
  const themeSelect = within(dialog).getByTestId("project-settings-theme") as HTMLSelectElement;
  await waitFor(() => expectOk(themeSelect.value === "light", "drawer shows default light theme"));
  fireEvent.change(themeSelect, { target: { value: "dark" } });
  fireEvent.click(within(dialog).getByTestId("project-settings-save"));
  await waitFor(() => expectOk(!screen.queryByRole("dialog", { name: "Ustawienia projektu" }), "drawer closes after save"));
  const stored = await repository.open(created.value.projectId);
  expectOk(stored.ok && stored.value.document.manifest.artwork_theme === "dark", "theme persisted in project manifest");
  effect("database", created.value.document, stored.ok ? stored.value.document : null);
  first.unmount();
  renderProjects(repository);
  await screen.findByTestId("project-title");
  fireEvent.click(within(screen.getByTestId("project-card")).getByTestId("project-menu-button"));
  fireEvent.click(within(screen.getByTestId("project-card")).getByTestId("project-settings-button"));
  const reopened = await screen.findByRole("dialog", { name: "Ustawienia projektu" });
  const reopenedTheme = within(reopened).getByTestId("project-settings-theme") as HTMLSelectElement;
  await waitFor(() => expectOk(reopenedTheme.value === "dark", "reloaded drawer shows dark"));
  fireEvent.click(within(reopened).getByTestId("project-settings-cancel"));
  return {
    entry: "project-settings-button on /projects card",
    change: "artwork theme light → dark saved through settings drawer",
    output: "reopened document artwork_theme=dark; drawer after reload shows dark",
  };
});

probes.set("canvasFrame", async () => {
  const harness = await renderEditorProject();
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "Design canvas at /p/:id/design/:pageId"
      : null;
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.click(screen.getByRole("button", { name: "Ramka (F)", exact: true }));
    fireEvent.keyDown(canvas, { key: "Enter" });
    const item = await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
    expectOk(harness.commands.getRevision() === 2, "revision 2 after frame create");
    fireEvent.click(item);
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Ramka 1 (ramka)."), "inspector shows selected frame"));
    const frame = harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.kind === "frame");
    expectOk(frame?.name === "Ramka 1", "frame present in document");
    harness.changed();
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    await waitFor(() => expectOk(!screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i }), "undo removes frame"));
    expectOk(harness.commands.getRevision() === 3, "revision 3 after undo");
    return {
      entry,
      change: "frame created at revision 1 → 2, selected in tree, undo removed it at revision 3",
      output: "treeitem Ramka 1 and inspector text Selected Ramka 1 (frame) observed; undo restored empty page",
    };
  } finally {
    await harness.close();
  }
});

probes.set("layerTree", async () => {
  const harness = await renderEditorProject(makeLayerDocument());
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "layer tree at /p/:id/design/:pageId"
      : null;
    const tree = screen.getByRole("tree", { name: "Warstwy" });
    const row = await screen.findByRole("treeitem", { name: /Layer A, ramka/i });
    fireEvent.click(row);
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Layer A (ramka)."), "inspector selection"));
    const revBefore = harness.commands.getRevision();
    fireEvent.change(screen.getByLabelText("Nazwa"), { target: { value: "Karta" } });
    await waitFor(() =>
      expectOk(
        harness.commands.getDocument().manifest.pages[0]!.nodes.some((node) => node.name === "Karta"),
        "rename stored in document",
      ),
    );
    expectOk(screen.getByRole("treeitem", { name: /Karta, ramka/i }), "tree shows renamed row");
    expectOk(harness.commands.getRevision() > revBefore, "rename advanced revision");
    fireEvent.keyDown(tree, { key: "ArrowUp", altKey: true });
    await waitFor(() =>
      expectOk(
        harness.commands.getDocument().manifest.pages[0]!.ordered_root_ids[1]?.value === "layer-a",
        "layer-a reordered after layer-b",
      ),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Zablokowana" }));
    await waitFor(() =>
      expectOk(
        harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "layer-a")?.locked === true,
        "locked flag stored",
      ),
    );
    expectOk(screen.getByRole("treeitem", { name: /Karta, ramka, zablokowana/i }), "tree shows locked flag");
    harness.changed();
    return {
      entry,
      change: "Layer A renamed to Karta, reordered forward with Alt+ArrowUp, locked",
      output: `root order ${harness.commands
        .getDocument()
        .manifest.pages[0]!.ordered_root_ids.map((id) => id.value)
        .join(" → ")}; tree row flags locked`,
    };
  } finally {
    await harness.close();
  }
});

probes.set("autoLayout", async () => {
  const harness = await renderEditorProject(makeLayoutDocument());
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "Inspector Auto layout at /p/:id/design/:pageId"
      : null;
    fireEvent.click(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i }));
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Ramka 1 (ramka)."), "inspector selection"));
    const revBefore = harness.commands.getRevision();
    fireEvent.click(screen.getByRole("radio", { name: "Wiersz" }));
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "frame-1")!;
      expectOk(node.layout.kind === "row", "layout row stored");
    });
    fireEvent.change(screen.getByLabelText("Odstęp"), { target: { value: "16" } });
    fireEvent.blur(screen.getByLabelText("Odstęp"));
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "frame-1")!;
      expectOk(node.layout.kind === "row" && node.layout.gap === 16, "gap 16 stored");
    });
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    harness.changed();
    const diags = screen.getByRole("list", { name: "Diagnostyka układu" });
    expectOk(diags.querySelector("[data-diagnostic=OVERFLOW_HORIZONTAL]") !== null, "overflow diagnostic recomputed");
    const revBeforeUndo = harness.commands.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    await waitFor(() => expectOk(harness.commands.getRevision() > revBeforeUndo, "undo advanced revision"));
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "frame-1")!;
      expectOk(node.layout.kind === "none", "undo restored layout none");
    });
    return {
      entry,
      change: "layout none → row with gap 16 recomputed overflow diagnostic; undo restored none",
      output: `layout diagnostics: ${(diags.textContent ?? "").slice(0, 100)}`,
    };
  } finally {
    await harness.close();
  }
});

probes.set("textInspector", async () => {
  const harness = await renderEditorProject(makeDocument());
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "Text inspector at /p/:id/design/:pageId"
      : null;
    fireEvent.click(await screen.findByRole("treeitem", { name: /Headline, tekst/i }));
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Headline (tekst)."), "text node selected"));
    const revBefore = harness.commands.getRevision();
    fireEvent.change(screen.getByLabelText("Treść tekstu"), { target: { value: "Nowy nagłówek" } });
    fireEvent.click(screen.getByRole("button", { name: "Zastosuj tekst" }));
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "text-a");
      expectOk(node?.text?.characters === "Nowy nagłówek", "updated text stored");
    });
    fireEvent.change(screen.getByLabelText("Rozmiar tekstu"), { target: { value: "28" } });
    fireEvent.keyDown(screen.getByLabelText("Rozmiar tekstu"), { key: "Enter" });
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "text-a");
      expectOk(node?.text?.font_size === 28, "updated font size stored");
    });
    fireEvent.change(screen.getByLabelText("Kierunek akapitu"), { target: { value: "rtl" } });
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "text-a");
      expectOk(node?.surface?.text_composition?.direction === "rtl", "paragraph direction stored");
    });
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    expectOk((screen.getByLabelText("Krój pisma") as HTMLSelectElement).value === "Inter", "font shown");
    fireEvent.change(screen.getByLabelText("Grubość"), { target: { value: "600" } });
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "text-a");
      expectOk(node?.text?.font_id === "inter-semibold-4.0", "weight stored");
    });
    harness.changed();
    return {
      entry,
      change: `text updated to "Nowy nagłówek", font_size 20 → 28, direction rtl, weight 400 → 600 (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: "inspector displays updated characters, size 28, font Inter and the weight 600",
    };
  } finally {
    await harness.close();
  }
});

probes.set("vectorShape", async () => {
  const harness = await renderEditorProject(makeVectorDocument());
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "Shape tool and VectorInspector at /p/:id/design/:pageId"
      : null;
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.click(screen.getByRole("button", { name: "Prostokąt (R)", exact: true }));
    fireEvent.keyDown(canvas, { key: "Enter" });
    const rectItem = await screen.findByRole("treeitem", { name: /Prostokąt 2, prostokąt/i });
    fireEvent.click(rectItem);
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Prostokąt 2 (prostokąt)."), "created rect selected"));
    fireEvent.change(screen.getByLabelText("Szerokość"), { target: { value: "210" } });
    fireEvent.keyDown(screen.getByLabelText("Szerokość"), { key: "Enter" });
    await waitFor(() => {
      const rect = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.name === "Prostokąt 2");
      expectOk(rect?.geometry.width === 210, "rect width updated to 210");
    });
    fireEvent.click(await screen.findByRole("treeitem", { name: /Vector Path, prostokąt/i }));
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Vector Path (prostokąt)."), "vector path selected"));
    const revBeforeSplit = harness.commands.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Krzywa 1: podziel" }));
    await waitFor(() => {
      const path = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "path-1");
      const ids = path?.surface?.curves?.map((curve) => curve.id).join(",");
      expectOk(ids === "c1-a,c1-b", "curve split into c1-a and c1-b");
    });
    expectOk(harness.commands.getRevision() === revBeforeSplit + 1, "curve split advanced revision by 1");
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    await waitFor(() => {
      const path = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "path-1");
      expectOk(path?.surface?.curves?.map((curve) => curve.id).join(",") === "c1", "undo restored original curve c1");
    });
    harness.changed();
    return {
      entry,
      change: "Prostokąt 2 created via Prostokąt (R) and resized to width 210; curve c1 split into c1-a/c1-b and undone",
      output: "treeitem Prostokąt 2 (width 210) and curve split/undo observed in document",
    };
  } finally {
    await harness.close();
  }
});

probes.set("componentInstance", async () => {
  const harness = await renderEditorProject(makeDsDoc());
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "ComponentInstanceInspector at /p/:id/design/:pageId"
      : null;
    fireEvent.click(await screen.findByRole("treeitem", { name: /Primary CTA, instancja/i }));
    await waitFor(() => expectOk(screen.getByText("Zaznaczono Primary CTA (instancja)."), "instance selected"));
    const group = within(screen.getByTestId("instance-properties"));
    const revBefore = harness.commands.getRevision();
    fireEvent.click(group.getByLabelText(/showIcon/));
    fireEvent.change(group.getByLabelText(/^label/), { target: { value: "Send invoice" } });
    fireEvent.blur(group.getByLabelText(/^label/));
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "inst-btn-1")!;
      expectOk(node.overrides?.showIcon === false && node.overrides?.label === "Send invoice", "overrides stored");
    });
    const resolved = resolveInstance(
      harness.commands.getDocument(),
      harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "inst-btn-1")!,
      "light",
    );
    expectOk(resolved.property_values.label === "Send invoice" && resolved.property_values.showIcon === false, "resolved overrides");
    fireEvent.click(group.getByRole("button", { name: "Resetuj właściwość label" }));
    await waitFor(() => {
      const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "inst-btn-1")!;
      expectOk(!("label" in node.overrides) && node.overrides.showIcon === false, "label reset while showIcon kept");
    });
    expectOk((group.getByLabelText(/^label/) as HTMLInputElement).value === "Continue", "label input reverted to default");
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    harness.changed();
    return {
      entry,
      change: `overrides showIcon=false and label="Send invoice" applied; label reset to default (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: `resolved label="${(group.getByLabelText(/^label/) as HTMLInputElement).value}" with showIcon override preserved`,
    };
  } finally {
    await harness.close();
  }
});

probes.set("versionHistory", async () => {
  const harness = await renderEditorProject();
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "HistoryDialog at /p/:id/design/:pageId"
      : null;
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.click(screen.getByRole("button", { name: "Ramka (F)", exact: true }));
    fireEvent.keyDown(canvas, { key: "Enter" });
    await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
    await waitFor(async () => {
      const saved = await harness.repository.open(harness.created.projectId);
      expectOk(saved.ok && saved.value.document.manifest.revision === 2, "revision 2 saved to IndexedDB");
    });
    fireEvent.click(screen.getByRole("button", { name: "Historia" }));
    const dialog = await screen.findByRole("dialog", { name: "Historia" });
    fireEvent.change(within(dialog).getByLabelText("Nazwa punktu"), { target: { value: "Punkt A" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Nazwij bieżący punkt" }));
    await waitFor(() => expectOk(within(dialog).getByRole("list", { name: "Wersje" }).textContent?.includes("Punkt A"), "named point listed"));
    fireEvent.click(within(dialog).getByRole("button", { name: /Wersja 1:/ }));
    const compareText = within(dialog).getByLabelText("Porównanie wersji").textContent ?? "";
    expectOk(compareText.includes("Znikną: Ramka 1"), "comparison lists Ramka 1");
    fireEvent.click(within(dialog).getByRole("button", { name: "Przywróć zaznaczony punkt" }));
    await screen.findByText("Przywrócono wersję 1 jako nową wersję 3.");
    expectOk(harness.commands.getRevision() === 3, "restored as revision 3");
    expectOk(!screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i }), "Ramka 1 absent after restore");
    await waitFor(async () => {
      const saved = await harness.repository.open(harness.created.projectId);
      expectOk(
        saved.ok && saved.value.history?.past.map((item) => item.target_revision).join(",") === "1,2",
        "history preserves revisions 1 and 2",
      );
    });
    const stored = await harness.repository.open(harness.created.projectId);
    effect("database", harness.created.history, stored.ok ? stored.value.history : null);
    fireEvent.click(within(dialog).getByRole("button", { name: "Zamknij historię" }));
    return {
      entry,
      change: "named checkpoint Punkt A; restored revision 1 as revision 3 while keeping history [1, 2]",
      output: `comparison: "${compareText.slice(0, 80)}"; Ramka 1 removed at revision 3`,
    };
  } finally {
    await harness.close();
  }
});

probes.set("commandPalette", async () => {
  const harness = await renderEditorProject();
  try {
    const entry = screen.getByRole("heading", { level: 1, name: "Design" })
      ? "CommandPalette at /p/:id/design/:pageId"
      : null;
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    fireEvent.click(screen.getByRole("button", { name: "Ramka (F)", exact: true }));
    fireEvent.keyDown(canvas, { key: "Enter" });
    await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i });
    const withFrame = harness.commands.getDocument();
    const openBtn = screen.getByRole("button", { name: "Polecenia" });
    openBtn.focus();
    fireEvent.click(openBtn);
    const search = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
    fireEvent.change(search, { target: { value: "ctrl+z" } });
    const option = screen.getByRole("option", { name: /Cofnij/ });
    expectOk(option.getAttribute("aria-selected") === "true", "Cofnij selected by shortcut search");
    fireEvent.keyDown(search, { key: "Enter" });
    await screen.findByText("Cofnięto. Nowa wersja 3.");
    expectOk(!screen.queryByRole("dialog", { name: "Polecenia" }), "palette closed after run");
    expectOk(harness.commands.getRevision() === 3, "undo via palette advanced revision to 3");
    expectOk(!screen.queryByRole("treeitem", { name: /Ramka 1, ramka/i }), "Ramka 1 removed by Undo command");
    expectOk(document.activeElement === openBtn, "focus restored to Polecenia trigger");
    effect("document", withFrame, harness.commands.getDocument());
    return {
      entry,
      change: "searched ctrl+z and executed Cofnij from CommandPalette (revision 2 → 3)",
      output: "Cofnięto. Nowa wersja 3.; Ramka 1 removed; focus restored to Polecenia",
    };
  } finally {
    await harness.close();
  }
});

probes.set("proposalReview", async () => {
  installProposalAi();
  const project = makeProject(makeProposalDocument());
  const before = project.commands.getDocument();
  render(
    <MemoryRouter>
      <LocalProjectContext.Provider value={project}>
        <Review />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
  const entry = screen.getByRole("button", { name: "Zaproponuj zmianę" })
    ? "proposal panel in /p/:id/review"
    : null;
  fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
  // The proposal now comes from an async provider call; allow the same 5 s as the other probes.
  const proposal = await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
  expectOk(within(proposal).getAllByTestId(/^proposal-op-/).length === 3, "3 proposed operations");
  fireEvent.click(screen.getByRole("button", { name: "Odrzuć operację 2" }));
  await waitFor(() => expectOk(screen.getByTestId("op-status-1").getAttribute("data-status") === "rejected", "op 2 rejected"));
  expectOk((screen.getByRole("button", { name: "Zatwierdź operację 3" }) as HTMLButtonElement).disabled, "dependent op 3 blocked");
  fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
  await waitFor(() => expectOk(project.commands.getRevision() === 2, "op 1 applied at rev 2"));
  const appliedPaint = project.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")?.paint;
  expectOk(appliedPaint?.kind === "solid" && appliedPaint.r === 16 && appliedPaint.g === 185 && appliedPaint.b === 129, "frame-1 paint applied");
  effect("document", before, project.commands.getDocument());
  expectOk(screen.getByTestId("op-status-0").getAttribute("data-status") === "accepted", "op 1 status accepted");
  fireEvent.click(screen.getByRole("button", { name: "Cofnij operację 1" }));
  await waitFor(() => expectOk(project.commands.getRevision() === 3, "op 1 undone at rev 3"));
  const revertedPaint = project.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")?.paint;
  expectOk(revertedPaint?.kind === "none", "frame-1 paint reverted");
  expectOk(screen.getByTestId("op-status-0").getAttribute("data-status") === "pending", "op 1 back to pending");
  return {
    entry,
    change: "rejected op 2 (blocking op 3), applied op 1 (rev 1 → 2), undone op 1 (rev 2 → 3)",
    output: "op statuses rejected/blocked/accepted/pending observed; frame-1 paint applied and reverted",
  };
});

probes.set("libraryOverview", async () => {
  const harness = await renderEditorProject(makeTokenDocument());
  try {
    fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
    const stats = screen.getByTestId("library-overview-counts");
    expectOk(within(stats).getByText("Tokeny kolorów").parentElement?.textContent?.includes("3"), "3 color tokens");
    expectOk(within(stats).getByText("Tokeny typografii").parentElement?.textContent?.includes("1"), "1 typography token");
    expectOk(within(stats).getByText("Tokeny odstępów").parentElement?.textContent?.includes("1"), "1 spacing token");
    expectOk(within(stats).getByText("Tokeny zaokrągleń").parentElement?.textContent?.includes("1"), "1 radius token");
    fireEvent.click(within(screen.getByTestId("library-panel")).getByRole("button", { name: /surface\.card/i }));
    const usageText = screen.getByText(/Powiązane warstwy:/).textContent ?? "";
    expectOk(usageText.includes("Powiązane warstwy: 2"), "usage lists 2 bound nodes");
    const revBefore = harness.commands.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Grafika ciemna" }));
    await waitFor(
      () => expectOk(harness.commands.getDocument().manifest.artwork_theme === "dark", "artwork theme persisted dark"),
      { timeout: 5000 },
    );
    expectOk(harness.commands.getRevision() > revBefore, "theme switch advanced revision");
    fireEvent.click(screen.getByRole("button", { name: /Pokaż plik do wymiany \(Ciemny\)/ }));
    const dtcgField = screen.getByLabelText("Plik do wymiany (format DTCG)") as HTMLTextAreaElement;
    expectOk(dtcgField.value.includes("surface"), "DTCG export populated");
    expectOk(screen.getByLabelText("Uwagi do pliku wymiany").textContent?.includes("THEME_MODES_SUBSET"), "DTCG warnings shown");
    harness.changed();
    return {
      entry: "Library tab Overview at /p/:id/design/:pageId",
      change: `artwork_theme light → dark (rev ${revBefore} → ${harness.commands.getRevision()}); DTCG subset exported`,
      output: `counts color=3/type=1/spacing=1/radius=1; ${usageText.trim()}; DTCG warnings shown`,
    };
  } finally {
    await harness.close();
  }
});

probes.set("colorTokens", async () => {
  const harness = await renderEditorProject(makeTokenDocument());
  try {
    fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
    fireEvent.change(within(screen.getByTestId("library-panel")).getByTestId("library-section"), { target: { value: "colors" } });
    fireEvent.click(screen.getByRole("button", { name: /surface\.card/i }));
    const contrastText = screen.getByTestId("color-contrast-preview").textContent ?? "";
    expectOk(/Jasny motyw\d/.test(contrastText), "contrast preview shown");
    const revBefore = harness.commands.getRevision();
    fireEvent.change(screen.getByLabelText("Jasny motyw"), { target: { value: "#112233" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz kolor" }));
    await waitFor(
      () => expectOk(within(screen.getByTestId("library-aside")).getByText(/Zapisano token koloru/), "color token saved"),
      { timeout: 5000 },
    );
    const updatedDoc = harness.commands.getDocument();
    const rootNode = updatedDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "root-frame")!;
    const overrideNode = updatedDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "override-rect")!;
    expectOk(
      JSON.stringify(resolveNodePaint(updatedDoc, rootNode, "light")) ===
        JSON.stringify({ kind: "solid", r: 17, g: 34, b: 51, a: 255 }),
      "bound node propagated to #112233",
    );
    expectOk(
      JSON.stringify(resolveNodePaint(updatedDoc, overrideNode, "light")) ===
        JSON.stringify({ kind: "solid", r: 220, g: 38, b: 38, a: 255 }),
      "local override preserved",
    );
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    harness.changed();
    return {
      entry: "Library → Colors tab at /p/:id/design/:pageId",
      change: `surface.card Light hex #ffffff → #112233 (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: "bound Card resolved to rgb(17,34,51); Override Box stayed rgb(220,38,38); contrast preview shown",
    };
  } finally {
    await harness.close();
  }
});

probes.set("componentLibrary", async () => {
  const harness = await renderEditorProject(makeComponentLibraryDocument());
  try {
    fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
    const library = within(screen.getByTestId("library-panel"));
    fireEvent.change(library.getByTestId("library-section"), { target: { value: "components" } });
    const section = within(screen.getByTestId("component-library-section"));
    const list = section.getByTestId("component-library-list");
    expectOk(within(list).getByText("ActionButton") && within(list).getByText("StatusBadge"), "both components listed");
    fireEvent.change(section.getByLabelText("Szukaj komponentów"), { target: { value: "Badge" } });
    expectOk(!within(list).queryByText("ActionButton") && within(list).getByText("StatusBadge"), "search filtered to StatusBadge");
    fireEvent.change(section.getByLabelText("Szukaj komponentów"), { target: { value: "" } });
    fireEvent.click(within(section.getByTestId("component-library-list")).getByText("ActionButton").closest("button")!);
    const revBefore = harness.commands.getRevision();
    const countBefore = harness.commands.getDocument().manifest.pages[0]!.nodes.filter((n) => n.kind === "instance").length;
    fireEvent.click(section.getAllByRole("button", { name: "Wstaw instancję" })[0]!);
    await waitFor(
      () => expectOk(screen.getByTestId("instance-source-info").textContent?.includes("Instancje: 2"), "usage updated to 2"),
      { timeout: 5000 },
    );
    const instances = harness.commands.getDocument().manifest.pages[0]!.nodes.filter((n) => n.kind === "instance");
    expectOk(instances.length === countBefore + 1, "new instance added");
    expectOk(instances.every((inst) => inst.component_ref?.value === "comp-btn"), "inserted instance references comp-btn");
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    harness.changed();
    return {
      entry: "Library → Components tab at /p/:id/design/:pageId",
      change: `searched Badge, cleared, inserted ActionButton instance (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: "instances count 1 → 2 with component_ref=comp-btn; inspector reports Instancje: 2",
    };
  } finally {
    await harness.close();
  }
});

probes.set("componentVariants", async () => {
  const harness = await renderEditorProject(makeComponentLibraryDocument());
  try {
    fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
    const library = within(screen.getByTestId("library-panel"));
    fireEvent.change(library.getByTestId("library-section"), { target: { value: "components" } });
    const section = within(screen.getByTestId("component-library-section"));
    fireEvent.click(within(section.getByTestId("component-library-list")).getByText("ActionButton").closest("button")!);
    const matrix = within(screen.getByTestId("component-matrix"));
    const summaryBefore = matrix.getByTestId("component-matrix-summary").textContent ?? "";
    expectOk(summaryBefore.includes("Kombinacje: 2, niedozwolone: 2"), "initial matrix counts");
    expectOk(screen.getByTestId("missing-combinations-alert").textContent?.includes("(2)"), "2 missing combinations reported");
    const revBefore = harness.commands.getRevision();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj brakujące kombinacje" }));
    await waitFor(
      () => expectOk(!screen.queryByTestId("missing-combinations-alert"), "missing combinations cleared"),
      { timeout: 5000 },
    );
    const comp = harness.commands.getDocument().components.find((c) => c.id.value === "comp-btn")!;
    expectOk((comp.variants?.length ?? 0) === 4, "4 variant combinations stored");
    const summaryAfter = matrix.getByTestId("component-matrix-summary").textContent ?? "";
    expectOk(summaryAfter.includes("Kombinacje: 4"), "matrix updated to 4 supported");
    fireEvent.click(screen.getByRole("tab", { name: "Warstwy" }));
    fireEvent.click(screen.getByRole("treeitem", { name: /Primary CTA/i }));
    await waitFor(() => expectOk(screen.getByTestId("instance-inspector"), "instance inspector opened"), { timeout: 5000 });
    // The label's text stands on the chosen layer in "Layers inside".
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^Button Label/ }));
    const labelField = () => within(screen.getByTestId("instance-look")).getByLabelText("Tekst") as HTMLInputElement;
    expectOk(labelField().value === "Continue", "initial override");
    fireEvent.change(screen.getByLabelText("tone"), { target: { value: "secondary" } });
    await waitFor(
      () => expectOk(labelField().value === "Continue", "override preserved after variant switch"),
      { timeout: 5000 },
    );
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    harness.changed();
    return {
      entry: "ComponentMatrixSection and InstanceInspector at /p/:id/design/:pageId",
      change: `filled 2 missing variant combinations (2 → 4); switched tone primary → secondary keeping override (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: "matrix updated from 2 supported / 2 disallowed to 4 supported; override \"Continue\" preserved",
    };
  } finally {
    await harness.close();
  }
});

probes.set("providerSettings", async () => {
  let resolveFetch: ((response: Response) => void) | undefined;
  const fetchMock = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  try {
    const before = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    render(<SettingsConnections />);
    fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: "Local Qwen" } });
    fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: "http://127.0.0.1:11434/v1" } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "qwen2.5-coder" } });
    fireEvent.change(screen.getByLabelText("Dozwolone adresy (po przecinku)"), { target: { value: "127.0.0.1:11434" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
    expectOk(screen.getByTestId("saved-ai-profile-local-qwen").textContent?.includes("Local Qwen"), "profile created");
    expectOk(fetchMock.mock.calls.length === 1 && fetchMock.mock.calls[0]![0] === "http://127.0.0.1:11434/v1/capabilities", "loopback capabilities GET");
    resolveFetch!(
      jsonResponse({
        model: "qwen2.5-coder",
        supports_text: true,
        supports_images: false,
        tools: ["read", "propose"],
        streaming: true,
        max_context_tokens: 8192,
      }),
    );
    const caps = (await screen.findByTestId("local-capabilities", {}, { timeout: 5000 })).textContent ?? "";
    expectOk(screen.getByTestId("saved-ai-profile-local-qwen").textContent?.includes("qwen2.5-coder") && caps.includes("odczyt projektu, propozycje zmian") && caps.includes("8192 tokenów"), "capabilities detected");
    effect("settings", before, window.localStorage.getItem(PREFERENCES_STORAGE_KEY));
    return {
      entry: "/settings/connections local model form",
      change: "local profile Local Qwen created and GET /v1/capabilities probed (stubbed network)",
      output: "capabilities shown: qwen2.5-coder, text, tools read/propose, 8192 tokens, images blocked",
    };
  } finally {
    vi.unstubAllGlobals();
  }
});

probes.set("connectionLogs", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(jsonResponse({ error: "secret-internal-detail" }, 500))
    .mockResolvedValueOnce(
      jsonResponse({
        model: "qwen2.5-coder",
        supports_text: true,
        supports_images: false,
        tools: ["read"],
        streaming: true,
        max_context_tokens: 4096,
      }),
    );
  vi.stubGlobal("fetch", fetchMock);
  try {
    render(<SettingsConnections />);
    expectOk(screen.getByTestId("connection-log-empty"), "empty log initially");
    fireEvent.click(screen.getByText("Ostatnie próby połączenia"));
    expectOk((screen.getByRole("button", { name: "Wyczyść listę" }) as HTMLButtonElement).disabled, "clear disabled when empty");
    fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: "Local Qwen" } });
    fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: "http://127.0.0.1:11434/v1" } });
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "qwen2.5-coder" } });
    fireEvent.change(screen.getByLabelText("Dozwolone adresy (po przecinku)"), { target: { value: "127.0.0.1:11434" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
    await waitFor(() => expectOk(screen.queryByTestId("log-entry-1"), "first log entry"), { timeout: 5000 });
    const entry1 = screen.getByTestId("log-entry-1");
    expectOk(entry1.getAttribute("data-outcome") === "error" && entry1.textContent?.includes("status_500"), "sanitized error logged");
    expectOk(!entry1.textContent?.includes("secret-internal-detail"), "response body not leaked into log");
    fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
    await waitFor(() => expectOk(screen.queryByTestId("log-entry-2"), "second log entry"), { timeout: 5000 });
    expectOk(screen.getByTestId("log-entry-2").getAttribute("data-outcome") === "ok", "ok entry logged");
    fireEvent.click(screen.getByRole("button", { name: "Wyczyść listę" }));
    expectOk(screen.getByTestId("connection-log-empty") && !screen.queryByTestId("connection-log"), "log cleared");
    return {
      entry: "/settings/connections connection log",
      change: "appended error (status_500) and ok probe log entries, then cleared log",
      output: "log-entry-1=error (sanitized), log-entry-2=ok, cleared back to empty state",
    };
  } finally {
    vi.unstubAllGlobals();
  }
});

probes.set("blankCanvasQuickInsert", async () => {
  const harness = await renderEditorProject();
  try {
    const canvas = screen.getByRole("application", { name: "Płótno projektu" });
    expectOk(harness.commands.getDocument().manifest.pages[0]!.nodes.length === 0, "blank canvas starts with 0 nodes");
    expectOk(!screen.queryByRole("treeitem"), "layer tree empty");
    fireEvent.keyDown(canvas, { key: "f" });
    fireEvent.keyDown(canvas, { key: "Enter" });
    await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i }, {}, { timeout: 5000 });
    expectOk(harness.commands.getRevision() === 2, "frame quick-insert rev 2");
    fireEvent.keyDown(canvas, { key: "r" });
    fireEvent.keyDown(canvas, { key: "Enter" });
    await screen.findByRole("treeitem", { name: /Prostokąt 1, prostokąt/i }, {}, { timeout: 5000 });
    expectOk(harness.commands.getRevision() === 3, "rect quick-insert rev 3");
    expectOk(harness.commands.getDocument().manifest.pages[0]!.nodes.length === 2, "2 nodes inserted via keyboard");
    harness.changed();
    return {
      entry: "blank Design canvas at /p/:id/design/:pageId",
      change: "keyboard f+Enter created Ramka 1 (rev 1 → 2), r+Enter created Prostokąt 1 (rev 2 → 3)",
      output: "layer tree shows Ramka 1 and Prostokąt 1 from initial empty page",
    };
  } finally {
    await harness.close();
  }
});

probes.set("multiSelectInspector", async () => {
  const harness = await renderEditorProject(makeMultiSelectDocument());
  try {
    fireEvent.click(screen.getByRole("button", { name: "Wybierz ramki sekcji Pair" }));
    await waitFor(() => expectOk(screen.getByText("Zaznaczone warstwy: 2."), "multi-select active"), { timeout: 5000 });
    const xInput = screen.getByLabelText("X") as HTMLInputElement;
    const widthInput = screen.getByLabelText("Szerokość") as HTMLInputElement;
    expectOk(xInput.getAttribute("data-mixed") === "true" && xInput.placeholder === "Różne", "mixed X state");
    expectOk(widthInput.getAttribute("data-mixed") === "false" && widthInput.value === "200", "shared width 200");
    const revBefore = harness.commands.getRevision();
    fireEvent.change(widthInput, { target: { value: "260" } });
    fireEvent.keyDown(widthInput, { key: "Enter" });
    await waitFor(
      () => {
        const nodes = harness.commands.getDocument().manifest.pages[0]!.nodes;
        const a = nodes.find((n) => n.id.value === "frame-a")!;
        const b = nodes.find((n) => n.id.value === "frame-b")!;
        expectOk(a.geometry.width === 260 && b.geometry.width === 260, "both frames updated to width 260");
      },
      { timeout: 5000 },
    );
    expectOk(harness.commands.getRevision() === revBefore + 1, "single batch revision bump");
    harness.changed();
    return {
      entry: "section multi-select and MultiSelectionInspector at /p/:id/design/:pageId",
      change: `selected Frame A + Frame B, updated shared width 200 → 260 in one command (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: "X showed mixed (Różne), both frames updated to width 260",
    };
  } finally {
    await harness.close();
  }
});

probes.set("tokenBindingOverrides", async () => {
  const harness = await renderEditorProject(makeTokenDocument());
  try {
    fireEvent.click(await screen.findByRole("treeitem", { name: /Heading, tekst/i }, {}, { timeout: 5000 }));
    const inspector = within(screen.getByLabelText("Inspektor"));
    await waitFor(() => expectOk(inspector.getByLabelText("Token typografii"), "typography token select"), { timeout: 5000 });
    expectOk((inspector.getByLabelText("Token typografii") as HTMLSelectElement).value === "tok-heading", "heading bound");
    const revBefore = harness.commands.getRevision();
    fireEvent.change(inspector.getByLabelText("Token typografii"), { target: { value: "" } });
    await waitFor(
      () => {
        const textNode = harness.commands.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "title-text")!;
        expectOk(!textNode.token_bindings?.typography, "typography binding detached");
      },
      { timeout: 5000 },
    );
    expectOk((inspector.getByLabelText("Treść tekstu") as HTMLInputElement | HTMLTextAreaElement).value === "Sample Heading", "characters preserved after detach");

    fireEvent.click(await screen.findByRole("treeitem", { name: /Card, ramka/i }, {}, { timeout: 5000 }));
    await waitFor(() => expectOk(inspector.getByLabelText(/Token koloru/), "color token select"), { timeout: 5000 });
    fireEvent.change(inspector.getByLabelText(/Token koloru/), { target: { value: "tok-accent" } });
    await waitFor(
      () => {
        const card = harness.commands.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "root-frame")!;
        expectOk(card.token_bindings?.fill?.value === "tok-accent", "alias token bound");
      },
      { timeout: 5000 },
    );
    expectOk(screen.getByText("Bierze kolor z: palette.indigo"), "alias trail displayed");
    fireEvent.click(inspector.getByRole("button", { name: "Odepnij" }));
    await waitFor(
      () => {
        const card = harness.commands.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "root-frame")!;
        expectOk(!card.token_bindings?.fill, "fill token unbound");
      },
      { timeout: 5000 },
    );
    expectOk(harness.commands.getRevision() > revBefore, "revision advanced");
    harness.changed();
    return {
      entry: "Inspector token binding controls at /p/:id/design/:pageId",
      change: `detached typography token from Heading, bound alias tok-accent → tok-palette on Card and unbound it (rev ${revBefore} → ${harness.commands.getRevision()})`,
      output: "text characters preserved on detach; alias trail tok-accent → tok-palette rendered",
    };
  } finally {
    await harness.close();
  }
});

probes.set("proposalLifecycle", async () => {
  installProposalAi();
  const project = makeProject(makeProposalDocument());
  render(
    <MemoryRouter>
      <LocalProjectContext.Provider value={project}>
        <Review />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );
  // 1. Draft (review) -> Reject whole proposal
  fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
  const first = await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
  expectOk(first.getAttribute("data-proposal-status") === "draft", "proposal starts in draft");
  fireEvent.click(screen.getByRole("button", { name: "Odrzuć" }));
  await waitFor(
    () => expectOk(screen.getByTestId("ai-proposal").getAttribute("data-proposal-status") === "rejected", "proposal rejected"),
    { timeout: 5000 },
  );
  expectOk(project.commands.getRevision() === 1, "reject leaves revision 1");

  // 2. Fresh proposal -> external edit -> stale conflict blocks whole-proposal approve
  fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
  await waitFor(
    () => expectOk(screen.getByTestId("ai-proposal").getAttribute("data-proposal-status") === "draft", "fresh draft created"),
    { timeout: 5000 },
  );
  const external = project.commands.applyBatch({
    expected_revision: project.commands.getRevision(),
    operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Edited elsewhere" } }],
    actor: createOwnerActor("owner-go14"),
  });
  expectOk(external.ok && project.commands.getRevision() === 2, "external edit bumped rev to 2");
  fireEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
  await waitFor(
    () => expectOk(screen.getByTestId("ai-status").textContent?.includes("Nie zatwierdzono"), "stale whole-proposal denied"),
    { timeout: 5000 },
  );
  expectOk(project.commands.getRevision() === 2, "stale approve left rev 2");

  // 3. Grant then revoke consent -> request denied
  await screen.findByTestId("context-summary", {}, { timeout: 5000 });
  // D45: the context preview follows the live document, so it re-derives for rev 2 after the external edit.
  // Consent granted on the rev-1 preview would (correctly) turn stale; grant on the current preview.
  await waitFor(
    () => expectOk(screen.getByTestId("context-summary").textContent?.startsWith("Wersja 2 "), "context preview at rev 2"),
    { timeout: 5000 },
  );
  fireEvent.click(screen.getByRole("button", { name: "Zezwól na kontekst" }));
  await waitFor(
    () => expectOk(screen.getByTestId("context-consent").textContent?.includes("Zgoda ważna"), "consent granted"),
    { timeout: 5000 },
  );
  fireEvent.click(screen.getByRole("button", { name: "Odwołaj zgodę" }));
  await waitFor(
    () => expectOk(screen.getByTestId("context-consent").textContent?.includes("Zgoda odwołana"), "consent revoked"),
    { timeout: 5000 },
  );
  fireEvent.click(screen.getByRole("button", { name: "Przygotuj żądanie" }));
  await waitFor(
    () => expectOk(screen.getByTestId("context-request").textContent?.includes("CONSENT_REVOKED"), "request denied"),
    { timeout: 5000 },
  );

  // 4. A proposal made for the current document is applied as a whole.
  const before = project.commands.getDocument();
  fireEvent.click(screen.getByRole("button", { name: "Odrzuć" }));
  fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
  await waitFor(
    () => expectOk(screen.getByTestId("ai-proposal").getAttribute("data-proposal-status") === "draft", "draft for revision 2"),
    { timeout: 5000 },
  );
  fireEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
  await waitFor(() => expectOk(project.commands.getRevision() === 3, "applied as one revision"), { timeout: 5000 });
  effect("document", before, project.commands.getDocument());
  return {
    entry: "proposal and consent panels in /p/:id/review",
    change: "proposal rejected (rev 1); approve of an outdated one blocked after the edit of rev 2; a new one applied as rev 3; consent revoked",
    output: "statuses draft/rejected, stale error Nie zatwierdzono, and CONSENT_REVOKED observed",
  };
});

for (const [id, probe] of stageProbes) probes.set(id, probe);

// --- runner ------------------------------------------------------------------

async function runDeclaration(declaration: RouteDeclaration): Promise<RouteResult> {
  if (declaration.implementation !== "probed" || !declaration.probe) {
    return evaluateRoute(declaration, probes, null);
  }
  const probe = probes.get(declaration.probe);
  if (!probe) return evaluateRoute(declaration, probes, null);
  try {
    takeEffects(); // what a failed probe left behind is not evidence for this one
    const observation = await probe();
    return evaluateRoute(declaration, probes, { observation: { ...observation, effects: takeEffects() } });
  } catch (cause) {
    return evaluateRoute(declaration, probes, { error: cause instanceof Error ? cause.message : String(cause) });
  } finally {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
  }
}

function parseScreens(): Map<string, { view: string; owner: string }> {
  const text = readFileSync(`${REPO_ROOT}docs/production-plan/SCREENS.md`, "utf8");
  const map = new Map<string, { view: string; owner: string }>();
  for (const line of text.split("\n")) {
    const match = /^\| (\d{2}) \| ([^|]+) \| ([^|]+) \|/.exec(line);
    if (match) map.set(match[1]!, { view: match[2]!.trim(), owner: match[3]!.trim() });
  }
  return map;
}

function parseSurfaces(): string[] {
  const text = readFileSync(`${REPO_ROOT}docs/production-plan/SCREENS.md`, "utf8");
  const section = text.split("## Additional production surfaces")[1]!.split("## State evidence")[0]!;
  return section
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| Surface") && !line.startsWith("|---"))
    .map((line) => line.split("|")[1]!.trim());
}

const EVIDENCE = `${REPO_ROOT}docs/production-plan/evidence/GO14`;
const MATRIX_SCHEMA = "layouthero.go14-route-matrix.v2";
/** What decides the matrix: the declarations and the probes. */
const SOURCES = ["routeAcceptance.ts", "go14.test.tsx", "go14.probes.fixture.tsx"].map((name) => `apps/web/src/product/${name}`);
const hashOf = (texts: readonly string[]) => createHash("sha256").update(texts.join("\u0000")).digest("hex");
const sourcesHash = () => hashOf(SOURCES.map((path) => readFileSync(`${REPO_ROOT}${path}`, "utf8")));
const git = (...args: string[]) => execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
/** The same hash for the files of a commit; null when this checkout does not have it. */
function sourcesAt(revision: string): string | null {
  try {
    git("cat-file", "-e", `${revision}^{commit}`);
  } catch {
    return null;
  }
  try {
    return hashOf(SOURCES.map((path) => git("show", `${revision}:${path}`)));
  } catch {
    return "a file of the matrix is missing in this commit";
  }
}

const results = new Map<string, RouteResult>();
/** The three tables as the declarations and the executed probes give them. */
function sectionsNow(): Pick<MatrixFile, "routes" | "surfaces" | "extras"> {
  const section = (declarations: readonly RouteDeclaration[]) => {
    const rows = declarations.map((d) => ({ ...d, result: need(results.get(d.id), d.id) }));
    return { summary: summarizeResults(rows.map((entry) => entry.result)), rows };
  };
  // Through JSON, so that it equals what a file can hold.
  return JSON.parse(JSON.stringify({ routes: section(ROUTE_DECLARATIONS), surfaces: section(SURFACE_DECLARATIONS), extras: section(EXTRA_DECLARATIONS) }));
}

/** route-matrix.md is made only from the JSON, so the two can not say different things. */
function matrixPage({ revision, routes, surfaces, extras }: MatrixFile): string {
  const titles = new Map<string, string>();
  for (const [id, info] of parseScreens()) titles.set(id, `${info.view} (${info.owner})`);
  titles.set("E01", "Podgląd prototypu /p/:id/play (M6-05)");
  parseSurfaces().forEach((title, i) => titles.set(`S${String(i + 1).padStart(2, "0")}`, title));
  const table = ({ rows }: MatrixFile["routes"]) => renderMatrixMarkdown(titles, rows, rows.flatMap((entry) => (entry.result ? [entry.result] : [])));
  return `# Macierz odbioru GO14 (wersja ${revision})\n\nTrasy 01–65: ${JSON.stringify(routes.summary)}\n\n${table(routes)}\n\n## Powierzchnie dodatkowe\n\n${JSON.stringify(surfaces.summary)}\n\n${table(surfaces)}\n\n## Trasy spoza SCREENS.md\n\n${table(extras)}\n`;
}

let ran: Promise<void> | null = null;

function ensureRun(): Promise<void> {
  ran ??= (async () => {
    for (const declaration of [...ROUTE_DECLARATIONS, ...SURFACE_DECLARATIONS, ...EXTRA_DECLARATIONS]) {
      results.set(declaration.id, await runDeclaration(declaration));
    }
  })();
  return ran;
}

/**
 * D02: Review proposals come from a saved local profile. A fake provider (existing provider
 * interface, no network) returns the three dependent operations the hardcoded mock used to emit.
 * Probes clear localStorage themselves, so each proposal probe installs it again.
 */
function installProposalAi(): void {
  installFakeAi(() => ({
    proposal_id: "fake-go14",
    summary: "Zielona ramka",
    operations: greenFrameOperations(makeProposalDocument(), "frame-1"),
  }));
}

beforeEach(() => {
  window.localStorage.clear();
  installProposalAi();
});

afterEach(() => {
  cleanup();
  resetFakeAi();
});

describe("GO14 route acceptance matrix", () => {
  it("matrix covers exactly SCREENS.md 01–65 and every additional surface", () => {
    const screens = parseScreens();
    expect([...screens.keys()]).toEqual(Array.from({ length: 65 }, (_, i) => String(i + 1).padStart(2, "0")));
    expect(ROUTE_DECLARATIONS.map((d) => d.id)).toEqual([...screens.keys()]);
    const surfaces = parseSurfaces();
    expect(surfaces).toHaveLength(17);
    expect(SURFACE_DECLARATIONS.map((d) => d.id)).toEqual(surfaces.map((_, i) => `S${String(i + 1).padStart(2, "0")}`));
  });

  it("extra declarations have ids that collide with neither SCREENS.md routes nor surfaces", () => {
    const taken = new Set([...ROUTE_DECLARATIONS, ...SURFACE_DECLARATIONS].map((d) => d.id));
    const extra = EXTRA_DECLARATIONS.map((d) => d.id);
    expect(extra.length).toBeGreaterThan(0);
    expect(new Set(extra).size).toBe(extra.length);
    for (const id of extra) expect(taken.has(id), id).toBe(false);
    expect(EXTRA_DECLARATIONS.find((d) => d.probe === "prototypePlay")?.id).toBe("E01");
  });

  it("every declaration states entry, data change and output; probed rows name a registered probe", () => {
    for (const declaration of [...ROUTE_DECLARATIONS, ...SURFACE_DECLARATIONS, ...EXTRA_DECLARATIONS]) {
      expect(declaration.entry.length, declaration.id).toBeGreaterThan(0);
      expect(declaration.dataChange.length, declaration.id).toBeGreaterThan(0);
      expect(declaration.output.length, declaration.id).toBeGreaterThan(0);
      if (declaration.implementation === "probed") {
        expect(probes.has(declaration.probe ?? ""), `${declaration.id} probe`).toBe(true);
      } else {
        expect(declaration.probe, declaration.id).toBeUndefined();
      }
    }
  });

  it("a test that a row names as evidence exists", () => {
    const files = new Set(git("ls-files", "*.test.ts", "*.test.tsx").split("\n").map((path) => path.split("/").at(-1)));
    const all = [...ROUTE_DECLARATIONS, ...SURFACE_DECLARATIONS, ...EXTRA_DECLARATIONS];
    const named = all.flatMap((d) => [...d.gaps, d.note ?? ""].flatMap((text) => (text.match(/[\w.-]+\.test\.tsx?/g) ?? []).map((file) => `${d.id} ${file}`)));
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((entry) => !files.has(entry.split(" ")[1]!))).toEqual([]);
  });

  // About 100 s on a public runner on a normal day, and more than 120 s on a slow one: the limit only ends a run that hangs.
  it("Odbiór: runs every probe against the real components and records real statuses", { timeout: 240_000 }, async () => {
    await ensureRun();
    const routes = ROUTE_DECLARATIONS.map((d) => need(results.get(d.id), d.id));
    const surfaces = SURFACE_DECLARATIONS.map((d) => need(results.get(d.id), d.id));
    const extras = EXTRA_DECLARATIONS.map((d) => need(results.get(d.id), d.id));
    const summary = summarizeResults(routes);
    const surfaceSummary = summarizeResults(surfaces);
    // Every probed row must have executed without throwing.
    const failed = [...routes, ...surfaces, ...extras].filter((r) => r.status === "fail");
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(summary.total).toBe(65);
    expect(summary.pass + summary.partial + summary.fail + summary.unverified + summary.unavailable).toBe(65);
    // A pass must have observed evidence for all three parts.
    for (const result of routes.filter((r) => r.status === "pass" || r.status === "partial")) {
      expect(result.observation?.entry, result.id).toBeTruthy();
      expect(result.observation?.change, result.id).toBeTruthy();
      expect(result.observation?.output, result.id).toBeTruthy();
    }
    // Probe-backed rows only.
    for (const declaration of ROUTE_DECLARATIONS) {
      const status = need(results.get(declaration.id), declaration.id).status;
      if (declaration.implementation !== "probed") expect(["unverified", "unavailable"]).toContain(status);
    }
    // eslint-disable-next-line no-console
    console.log(`GO14 routes: ${JSON.stringify(summary)}; surfaces: ${JSON.stringify(surfaceSummary)}`);

    const now = { schema: MATRIX_SCHEMA, sources: sourcesHash(), ...sectionsNow() };
    // Drift guard: the committed files must say what the declarations and probes give now.
    if (process.env.GO14_WRITE !== "1") {
      const written = JSON.parse(readFileSync(`${EVIDENCE}/route-matrix.json`, "utf8")) as MatrixFile;
      const hint = "run GO14_WRITE=1 pnpm --filter web exec vitest run src/product/go14.test.tsx after the commit of the probes, and commit the files";
      expect(matrixProblems(written, now, (version) => sourcesAt(`v${version}`)), hint).toEqual([]);
      expect(readFileSync(`${EVIDENCE}/route-matrix.md`, "utf8"), `route-matrix.md is another one than route-matrix.json: ${hint}`).toBe(matrixPage(written));
    }

    if (process.env.GO14_WRITE === "1") {
      // The commit has to hold the probes that made the file. The file names the version: it is public, and the commit is not.
      expect(sourcesAt("HEAD"), "commit the declarations and probes first").toBe(now.sources);
      const revision = (JSON.parse(readFileSync(`${REPO_ROOT}package.json`, "utf8")) as { version: string }).version;
      const written: MatrixFile = { schema: now.schema, revision, sources: now.sources, routes: now.routes, surfaces: now.surfaces, extras: now.extras };
      mkdirSync(EVIDENCE, { recursive: true });
      writeFileSync(`${EVIDENCE}/route-matrix.json`, `${JSON.stringify(written, null, 2)}\n`);
      writeFileSync(`${EVIDENCE}/route-matrix.md`, matrixPage(written));
    }
  });

  it("the drift guard finds a wrong count, a stale revision, a probe without an effect and a changed row", async () => {
    await ensureRun();
    const now = { schema: MATRIX_SCHEMA, sources: "a".repeat(64), ...sectionsNow() };
    const good: MatrixFile = { ...structuredClone(now), revision: "1.2.3" };
    const same = () => now.sources;
    const broken = (change: (copy: MatrixFile) => void, at: (revision: string) => string | null = same) => {
      const copy = structuredClone(good);
      change(copy);
      return matrixProblems(copy, now, at);
    };
    expect(broken(() => {})).toEqual([]);
    // A checkout without history can not look at the commit; the hash in the file is still compared.
    expect(broken(() => {}, () => null)).toEqual([]);

    const { partial } = good.routes.summary;
    expect(broken((copy) => void (copy.routes.summary.partial += 1))).toEqual([`routes: partial says ${partial + 1}, the rows give ${partial}`]);
    expect(broken((copy) => void (copy.surfaces.summary.total = 99))).toEqual(["surfaces: total says 99, the rows give 17"]);

    expect(broken((copy) => void (copy.sources = "b".repeat(64)), () => null)).toEqual(["stale: the declarations or probes changed after it was written"]);
    expect(broken(() => {}, () => "b".repeat(64))).toEqual(["stale: revision 1.2.3 has other declarations or probes"]);
    expect(broken((copy) => void (copy.revision = "latest"))).toEqual(['revision "latest" is not a version']);

    const row = good.routes.rows.findIndex((entry) => entry.result?.status === "partial" && !entry.readOnly);
    const { id } = good.routes.rows[row]!;
    expect(broken((copy) => void (copy.routes.rows[row]!.result!.observation!.effects = []))).toEqual([
      `${id}: partial without a stored effect`,
      `${id}: differs from what the probes find now`,
    ]);
    expect(broken((copy) => void (copy.routes.rows = copy.routes.rows.slice(1)))).toContain("routes: other rows than declared");
    // One row called better than it is: its count and the row are both wrong.
    expect(broken((copy) => void (copy.routes.rows[row]!.result!.status = "pass"))).toEqual([
      `routes: pass says 0, the rows give 1`,
      `routes: partial says ${partial}, the rows give ${partial - 1}`,
      `${id}: differs from what the probes find now`,
    ]);
  });

  it("a probe that changes only a counter or a time has no effect", () => {
    takeEffects();
    const before = { manifest: { revision: 1, updated_at: "a", pages: [] as string[] } };
    expect(() => effect("document", before, { manifest: { revision: 2, updated_at: "b", pages: [] } })).toThrow("no effect in the document");
    expect(takeEffects()).toEqual([]);
    effect("document", before, { manifest: { revision: 2, updated_at: "b", pages: ["page"] } });
    expect(takeEffects()).toEqual(["document"]);
  });

  it("Próba negatywna: a catalog entry, screenshot or declaration without an executed effect never passes", () => {
    const catalogOnly: RouteDeclaration = {
      id: "X1",
      implementation: "unprobed",
      entry: "listed in SCREENS.md and design/master-design-v3 screenshot",
      dataChange: "claimed",
      output: "mockup",
      gaps: [],
    };
    expect(evaluateRoute(catalogOnly, probes, null).status).toBe("unverified");
    expect(evaluateRoute({ ...catalogOnly, implementation: "none" }, probes, null).status).toBe("unavailable");

    const probed: RouteDeclaration = { ...catalogOnly, implementation: "probed", probe: "planBrief" };
    // Screenshot-like probe: rendered and found output, but no data change observed.
    expect(
      evaluateRoute(probed, probes, { observation: { entry: "heading", change: null, output: "text" } }).status,
    ).toBe("fail");
    expect(
      evaluateRoute(probed, probes, { observation: { entry: "heading", change: "", output: "text" } }).status,
    ).toBe("fail");
    expect(evaluateRoute(probed, probes, { error: "boom" }).status).toBe("fail");
    expect(evaluateRoute(probed, probes, null).status).toBe("fail");
    expect(evaluateRoute({ ...probed, probe: "doesNotExist" }, probes, null).status).toBe("fail");
    // Full evidence with a declared gap is only partial.
    expect(
      evaluateRoute({ ...probed, gaps: ["missing part"] }, probes, {
        observation: { entry: "e", change: "c", output: "o", effects: ["document"] },
      }).status,
    ).toBe("partial");
    expect(
      evaluateRoute(probed, probes, { observation: { entry: "e", change: "c", output: "o", effects: ["document"] } }).status,
    ).toBe("pass");
    // Words of a probe that compared nothing are no evidence, with or without gaps.
    for (const gaps of [[], ["missing part"]]) {
      for (const effects of [undefined, []]) {
        const result = evaluateRoute({ ...probed, gaps }, probes, { observation: { entry: "e", change: "c", output: "o", effects } });
        expect(result).toMatchObject({ status: "fail", reason: "probe read no stored effect" });
      }
    }
    // A list or a preview stores nothing, but has to say so in its declaration.
    expect(
      evaluateRoute({ ...probed, readOnly: true }, probes, { observation: { entry: "e", change: "none", output: "o" } }).status,
    ).toBe("pass");
    // A route linked to a planned GO07 action cannot pass.
    expect(
      evaluateRoute({ ...probed, actionIds: ["plan-export-brief-package"] }, probes, {
        observation: { entry: "e", change: "c", output: "o", effects: ["document"] },
      }).status,
    ).toBe("partial");
  });

  it("Próba negatywna: planned/disabled controls behind unavailable routes really do not offer success", async () => {
    await ensureRun();
    render(<SettingsConnections />);
    const cloud = screen.getByRole("article", { name: "Dostawca AI w chmurze" });
    expect(cloud).toHaveTextContent("Niedostępne");
    expect(within(cloud).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Zarządzaj" })).toBeNull();
    for (const id of ["review-cloud-provider-configure", "plan-export-brief-package", "deliver-publish-hosted"]) {
      expect(attemptWorkspaceAction(id).ok).toBe(false);
    }
    for (const declaration of ROUTE_DECLARATIONS.filter((d) => (d.actionIds ?? []).length > 0)) {
      const status = results.get(declaration.id)?.status;
      expect(["unavailable", "partial", "unverified"]).toContain(status);
      expect(status).not.toBe("pass");
    }
  });

  it("Próba negatywna: new probes reject empty/invalid actions without a document change", { timeout: 120_000 }, async () => {
    // Route 11: empty project title keeps save disabled and stored settings unchanged.
    {
      const { repository } = testRepository();
      const created = await repository.createProject({ title: "GO14 neg settings" });
      if (!created.ok) throw new Error(created.error.message);
      const view = renderProjects(repository);
      await screen.findByTestId("project-title");
      fireEvent.click(within(screen.getByTestId("project-card")).getByTestId("project-menu-button"));
      fireEvent.click(within(screen.getByTestId("project-card")).getByTestId("project-settings-button"));
      const dialog = await screen.findByRole("dialog", { name: "Ustawienia projektu" });
      const titleInput = within(dialog).getByTestId("project-settings-title");
      await waitFor(() => expect(titleInput).toHaveValue("GO14 neg settings"));
      fireEvent.change(titleInput, { target: { value: "   " } });
      expect(within(dialog).getByTestId("project-settings-save")).toBeDisabled();
      fireEvent.click(within(dialog).getByTestId("project-settings-cancel"));
      const stored = await repository.open(created.value.projectId);
      expect(stored.ok).toBe(true);
      if (!stored.ok) return;
      expect(stored.value.title).toBe("GO14 neg settings");
      expect(stored.value.document.manifest.artwork_theme).toBeUndefined();
      expect(stored.value.revision).toBe(1);
      view.unmount();
      cleanup();
    }
    // Route 18: Enter on canvas without choosing a create tool changes nothing.
    {
      const harness = await renderEditorProject();
      try {
        fireEvent.keyDown(screen.getByRole("application", { name: "Płótno projektu" }), { key: "Enter" });
        expect(harness.commands.getRevision()).toBe(1);
        expect(harness.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
        expect(screen.queryByRole("treeitem")).not.toBeInTheDocument();
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 19: reordering past the last sibling is rejected and keeps order and revision.
    {
      const harness = await renderEditorProject(makeLayerDocument());
      try {
        const tree = screen.getByRole("tree", { name: "Warstwy" });
        fireEvent.click(await screen.findByRole("treeitem", { name: /Layer B, prostokąt/i }));
        fireEvent.keyDown(tree, { key: "ArrowUp", altKey: true });
        expect(harness.commands.getRevision()).toBe(1);
        expect(
          harness.commands.getDocument().manifest.pages[0]!.ordered_root_ids.map((id) => id.value),
        ).toEqual(["layer-a", "layer-b"]);
        expect(screen.getByText(/Layer B jest już z przodu wśród elementów tego samego poziomu/i)).toBeInTheDocument();
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 20: a gap past its limits is rejected with an alert and leaves revision and gap unchanged.
    {
      const harness = await renderEditorProject(makeLayoutDocument());
      try {
        fireEvent.click(await screen.findByRole("treeitem", { name: /Ramka 1, ramka/i }));
        await waitFor(() => expect(screen.getByText("Zaznaczono Ramka 1 (ramka).")).toBeInTheDocument());
        fireEvent.click(screen.getByRole("radio", { name: "Wiersz" }));
        await waitFor(() =>
          expect(
            harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")?.layout.kind,
          ).toBe("row"),
        );
        const revAfterRow = harness.commands.getRevision();
        const gapBefore = harness.commands
          .getDocument()
          .manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")!.layout.kind === "row"
          ? (harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")!.layout as { gap: number }).gap
          : 0;
        // A row may go negative down to -1000, so -1001 is refused, with the limits said.
        fireEvent.change(screen.getByLabelText("Odstęp"), { target: { value: "-1001" } });
        fireEvent.blur(screen.getByLabelText("Odstęp"));
        expect(screen.getByText(/Wpisz liczbę od -1000 do/i)).toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revAfterRow);
        expect(
          (harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")!.layout as { gap: number }).gap,
        ).toBe(gapBefore);
        // A grid still refuses a negative gap, with its own limits said.
        fireEvent.click(screen.getByRole("radio", { name: "Siatka" }));
        await waitFor(() =>
          expect(
            harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")?.layout.kind,
          ).toBe("grid"),
        );
        const revAfterGrid = harness.commands.getRevision();
        const gridGapBefore = (
          harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")!.layout as { gap: number }
        ).gap;
        fireEvent.change(screen.getByLabelText("Odstęp"), { target: { value: "-5" } });
        fireEvent.blur(screen.getByLabelText("Odstęp"));
        expect(screen.getByText(/Wpisz liczbę od 0 do/i)).toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revAfterGrid);
        expect(
          (harness.commands.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "frame-1")!.layout as { gap: number }).gap,
        ).toBe(gridGapBefore);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 22: non-positive font size is rejected with an alert and leaves revision and font size unchanged.
    {
      const harness = await renderEditorProject(makeDocument());
      try {
        fireEvent.click(await screen.findByRole("treeitem", { name: /Headline, tekst/i }));
        await waitFor(() => expect(screen.getByText("Zaznaczono Headline (tekst).")).toBeInTheDocument());
        const revBefore = harness.commands.getRevision();
        fireEvent.change(screen.getByLabelText("Rozmiar tekstu"), { target: { value: "0" } });
        fireEvent.keyDown(screen.getByLabelText("Rozmiar tekstu"), { key: "Enter" });
        expect(screen.getByText("Rozmiar tekstu musi być liczbą dodatnią.")).toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
        const node = harness.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "text-a");
        expect(node?.text?.font_size).toBe(20);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 23: curve split parameter outside (0, 1) is rejected with an alert and leaves document unchanged.
    {
      const harness = await renderEditorProject(makeVectorDocument());
      try {
        fireEvent.click(await screen.findByRole("treeitem", { name: /Vector Path, prostokąt/i }));
        await waitFor(() => expect(screen.getByText("Zaznaczono Vector Path (prostokąt).")).toBeInTheDocument());
        const before = canonicalJson(harness.commands.getDocument());
        const revBefore = harness.commands.getRevision();
        fireEvent.change(screen.getByLabelText("Krzywa 1: parametr podziału t (0–1)"), { target: { value: "1,5" } });
        fireEvent.click(screen.getByRole("button", { name: "Krzywa 1: podziel" }));
        expect(screen.getByText("Parametr t musi być większy od 0 i mniejszy od 1.")).toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
        expect(canonicalJson(harness.commands.getDocument())).toBe(before);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 24: locked component instance rejects override edit and leaves document and revision unchanged.
    {
      const lockedDoc = makeDsDoc({
        components: [buttonComponent(), linkComponent(), cardComponent()],
        nodes: [
          makeDsNode("inst-btn-1", "instance", null, {
            name: "Primary CTA",
            paint: { kind: "none" },
            component_ref: parseId("comp-btn"),
            locked: true,
          }),
        ],
      });
      const harness = await renderEditorProject(lockedDoc);
      try {
        const lockedRow = await screen.findByRole("treeitem", { name: /Primary CTA, instancja, zablokowana/i });
        const before = canonicalJson(harness.commands.getDocument());
        const revBefore = harness.commands.getRevision();
        expect(lockedRow).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(lockedRow);
        expect(screen.queryByTestId("instance-properties")).not.toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
        expect(canonicalJson(harness.commands.getDocument())).toBe(before);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 28: restoring without selecting a revision or naming an empty checkpoint leaves revision unchanged.
    {
      const harness = await renderEditorProject();
      try {
        fireEvent.click(screen.getByRole("button", { name: "Historia" }));
        const dialog = await screen.findByRole("dialog", { name: "Historia" });
        const revBefore = harness.commands.getRevision();
        // The present is chosen, and it is not a point to go back to: there is nothing to press.
        expect(within(dialog).queryByRole("button", { name: "Przywróć zaznaczony punkt" })).not.toBeInTheDocument();
        fireEvent.click(within(dialog).getByRole("button", { name: /Wersja 1:/ }));
        expect(within(dialog).queryByRole("button", { name: "Przywróć zaznaczony punkt" })).not.toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
        fireEvent.change(within(dialog).getByLabelText("Nazwa punktu"), { target: { value: "   " } });
        fireEvent.click(within(dialog).getByRole("button", { name: "Nazwij bieżący punkt" }));
        expect(within(dialog).getAllByRole("alert").length).toBeGreaterThan(0);
        expect(within(dialog).queryByRole("button", { name: /^Nazwane: / })).not.toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 29: unknown query shows empty state; unavailable command stays inert on Enter.
    {
      const harness = await renderEditorProject();
      try {
        const revBefore = harness.commands.getRevision();
        fireEvent.click(screen.getByRole("button", { name: "Polecenia" }));
        const search = await screen.findByRole("searchbox", { name: "Szukaj polecenia" });
        fireEvent.change(search, { target: { value: "zzzz-brak" } });
        expect(screen.getByText(/Brak poleceń dla „zzzz-brak”/)).toBeInTheDocument();
        fireEvent.change(search, { target: { value: "ponów" } });
        expect(within(screen.getByRole("dialog", { name: "Polecenia" })).getByText("Nie ma nic do ponowienia.")).toBeInTheDocument();
        fireEvent.keyDown(search, { key: "Enter" });
        expect(screen.getByRole("dialog", { name: "Polecenia" })).toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 34: stale proposal is rejected after an external edit and leaves document unchanged.
    {
      installProposalAi();
      const project = makeProject(makeProposalDocument());
      render(
        <MemoryRouter>
          <LocalProjectContext.Provider value={project}>
            <Review />
          </LocalProjectContext.Provider>
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
      await screen.findByTestId("ai-proposal", {}, { timeout: 5000 });
      const external = project.commands.applyBatch({
        expected_revision: project.commands.getRevision(),
        operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Edited elsewhere" } }],
        actor: createOwnerActor("owner-go14"),
      });
      expect(external.ok).toBe(true);
      expect(project.commands.getRevision()).toBe(2);
      fireEvent.click(screen.getByRole("button", { name: "Zatwierdź operację 1" }));
      await waitFor(() => expect(screen.getByTestId("ai-status").textContent).toContain("konflikt wersji"));
      expect(project.commands.getRevision()).toBe(2);
      expect(project.commands.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "frame-1")?.paint).toEqual({
        kind: "none",
      });
      cleanup();
    }
    // Route 43: invalid DTCG JSON in empty library reports diagnostics and leaves tokens/revision unchanged.
    {
      const harness = await renderEditorProject(makeTokenDocument({ emptyTokens: true }));
      try {
        fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
        const revBefore = harness.commands.getRevision();
        const importBtn = screen.getByRole("button", { name: "Wczytaj tokeny" });
        expect(importBtn).toBeDisabled();
        fireEvent.change(screen.getByLabelText("Wklej plik wymiany (format DTCG)"), { target: { value: "{invalid json" } });
        fireEvent.click(importBtn);
        expect(within(screen.getByTestId("library-panel")).getByText(/INVALID_JSON/)).toBeInTheDocument();
        expect(harness.commands.getDocument().tokens).toHaveLength(0);
        expect(harness.commands.getRevision()).toBe(revBefore);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 44: invalid hex color is rejected without advancing revision; self-alias option is excluded.
    {
      const harness = await renderEditorProject(makeTokenDocument());
      try {
        fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
        fireEvent.change(within(screen.getByTestId("library-panel")).getByTestId("library-section"), { target: { value: "colors" } });
        fireEvent.click(screen.getByRole("button", { name: /palette\.indigo/i }));
        const aliasSelect = screen.getByLabelText("Bierze kolor z tokenu") as HTMLSelectElement;
        expect(aliasSelect.querySelector('option[value="tok-palette"]')).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: /surface\.card/i }));
        const before = canonicalJson(harness.commands.getDocument());
        const revBefore = harness.commands.getRevision();
        fireEvent.change(screen.getByLabelText("Jasny motyw"), { target: { value: "not-a-color" } });
        fireEvent.click(screen.getByRole("button", { name: "Zapisz kolor" }));
        expect(within(screen.getByTestId("library-aside")).getByRole("alert").textContent).toContain("Nieprawidłowy kolor motywu jasnego");
        expect(harness.commands.getRevision()).toBe(revBefore);
        expect(canonicalJson(harness.commands.getDocument())).toBe(before);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 47: non-matching component search shows empty state without modifying document.
    {
      const harness = await renderEditorProject(makeComponentLibraryDocument());
      try {
        fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
        fireEvent.change(within(screen.getByTestId("library-panel")).getByTestId("library-section"), { target: { value: "components" } });
        const section = within(screen.getByTestId("component-library-section"));
        const revBefore = harness.commands.getRevision();
        fireEvent.change(section.getByLabelText("Szukaj komponentów"), { target: { value: "NonExistent" } });
        expect(section.getByTestId("component-library-empty")).toHaveTextContent("Brak komponentów spełniających kryteria");
        expect(harness.commands.getRevision()).toBe(revBefore);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 48: disallowed matrix cells have no insert button; empty variant axis is rejected.
    {
      const harness = await renderEditorProject(makeComponentLibraryDocument());
      try {
        fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
        fireEvent.change(within(screen.getByTestId("library-panel")).getByTestId("library-section"), { target: { value: "components" } });
        const section = within(screen.getByTestId("component-library-section"));
        fireEvent.click(within(section.getByTestId("component-library-list")).getByText("ActionButton").closest("button")!);
        const disallowed = within(screen.getByTestId("component-matrix"))
          .getAllByTestId("component-matrix-cell")
          .filter((cell) => cell.getAttribute("data-supported") === "false");
        expect(disallowed).toHaveLength(2);
        for (const cell of disallowed) {
          expect(within(cell).queryByRole("button")).not.toBeInTheDocument();
        }
        const revBefore = harness.commands.getRevision();
        fireEvent.change(screen.getByLabelText("Nowa oś"), { target: { value: "   " } });
        fireEvent.click(screen.getByRole("button", { name: "Dodaj oś wariantów" }));
        expect(within(screen.getByTestId("library-aside")).getByRole("alert").textContent).toContain("Podaj nazwę osi wariantów");
        expect(harness.commands.getRevision()).toBe(revBefore);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Route 56: non-loopback and unallowlisted endpoints are denied before any fetch.
    {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      try {
        render(<SettingsConnections />);
        // An earlier probe saved a model, so the form waits behind this button.
        fireEvent.click(screen.getByRole("button", { name: "Dodaj model" }));
        fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: "Cloud" } });
        fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: "https://api.example.com/v1" } });
        fireEvent.change(screen.getByLabelText("Model"), { target: { value: "qwen2.5-coder" } });
        fireEvent.change(screen.getByLabelText("Dozwolone adresy (po przecinku)"), { target: { value: "api.example.com" } });
        fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
        expect(screen.getByTestId("local-model-error").textContent).toContain("LOCAL_ENDPOINT_NOT_LOOPBACK");
        fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: "http://127.0.0.1:11434/v1" } });
        fireEvent.change(screen.getByLabelText("Dozwolone adresy (po przecinku)"), { target: { value: "127.0.0.1:9999" } });
        fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
        expect(screen.getByTestId("local-model-error").textContent).toContain("LOCAL_ENDPOINT_NOT_ALLOWED");
        expect(fetchMock).not.toHaveBeenCalled();
        expect(screen.queryByTestId("saved-ai-profile-cloud")).not.toBeInTheDocument();
        expect(screen.getByTestId("connection-log-empty")).toBeInTheDocument();
      } finally {
        vi.unstubAllGlobals();
        cleanup();
      }
    }
    // Route 59: failed probe does not leak raw body or populate capabilities; empty clear stays disabled.
    {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: "raw-secret-token" }, 500));
      vi.stubGlobal("fetch", fetchMock);
      try {
        render(<SettingsConnections />);
        fireEvent.click(screen.getByText("Ostatnie próby połączenia"));
        expect(screen.getByRole("button", { name: "Wyczyść listę" })).toBeDisabled();
        // An earlier probe saved a model, so the form waits behind this button.
        fireEvent.click(screen.getByRole("button", { name: "Dodaj model" }));
        fireEvent.change(screen.getByLabelText("Nazwa na liście"), { target: { value: "Local Qwen" } });
        fireEvent.change(screen.getByLabelText("Adres serwera modelu"), { target: { value: "http://127.0.0.1:11434/v1" } });
        fireEvent.change(screen.getByLabelText("Model"), { target: { value: "qwen2.5-coder" } });
        fireEvent.change(screen.getByLabelText("Dozwolone adresy (po przecinku)"), { target: { value: "127.0.0.1:11434" } });
        fireEvent.click(screen.getByRole("button", { name: "Dodaj model i sprawdź połączenie" }));
        await waitFor(() => expect(screen.getByTestId("log-entry-1")).toBeInTheDocument(), { timeout: 5000 });
        expect(screen.getByTestId("log-entry-1").textContent).not.toContain("raw-secret-token");
        expect(screen.queryByTestId("local-capabilities")).not.toBeInTheDocument();
      } finally {
        vi.unstubAllGlobals();
        cleanup();
      }
    }
    // Surface S02: Enter under Select tool on blank canvas inserts nothing.
    {
      const harness = await renderEditorProject();
      try {
        const canvas = screen.getByRole("application", { name: "Płótno projektu" });
        fireEvent.keyDown(canvas, { key: "v" });
        fireEvent.keyDown(canvas, { key: "Enter" });
        expect(harness.commands.getRevision()).toBe(1);
        expect(harness.commands.getDocument().manifest.pages[0]!.nodes).toHaveLength(0);
        expect(screen.queryByRole("treeitem")).not.toBeInTheDocument();
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Surface S05: an invalid width is rejected; a valid edit skips locked layers and undoes in one step.
    {
      const harness = await renderEditorProject(makeMultiSelectDocument());
      try {
        fireEvent.click(screen.getByRole("button", { name: "Wybierz ramki sekcji Pair" }));
        await waitFor(() => expect(screen.getByText("Zaznaczone warstwy: 2.")).toBeInTheDocument(), { timeout: 5000 });
        const revBefore = harness.commands.getRevision();
        fireEvent.change(screen.getByLabelText("Szerokość"), { target: { value: "abc" } });
        fireEvent.keyDown(screen.getByLabelText("Szerokość"), { key: "Enter" });
        expect(within(screen.getByLabelText("Inspektor")).getByRole("alert")).toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
        fireEvent.click(screen.getByRole("button", { name: "Wybierz ramki sekcji With Locked" }));
        const inspector = within(screen.getByLabelText("Inspektor"));
        const width = inspector.getByLabelText("Szerokość");
        expect(width).toBeEnabled();
        const nodes = () => harness.commands.getDocument().manifest.pages[0]!.nodes;
        const frame = (id: string) => nodes().find((node) => node.id.value === id)!;
        const before = canonicalJson(nodes());
        const lockedBefore = canonicalJson(frame("frame-locked"));
        const undo = screen.getByRole("button", { name: "Cofnij" });
        expect(undo).toBeDisabled();

        fireEvent.change(width, { target: { value: "240" } });
        fireEvent.keyDown(width, { key: "Enter" });
        expect(frame("frame-c").geometry.width).toBe(240);
        expect(canonicalJson(frame("frame-locked"))).toBe(lockedBefore);
        expect(inspector.getByRole("status")).toHaveTextContent("Pominięto 1 zablokowaną lub ukrytą warstwę.");
        expect(harness.commands.getRevision()).toBe(revBefore + 1);
        expect(undo).toBeEnabled();

        fireEvent.click(undo);
        await waitFor(() => expect(canonicalJson(nodes())).toBe(before));
        expect(harness.commands.getRevision()).toBe(revBefore + 2);
        expect(undo).toBeDisabled();
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Surface S05: with only locked layers selected, the edit stays blocked.
    {
      const harness = await renderEditorProject(makeMultiSelectDocument(true));
      try {
        const before = canonicalJson(harness.commands.getDocument());
        const revBefore = harness.commands.getRevision();
        fireEvent.click(screen.getByRole("button", { name: "Wybierz ramki sekcji With Locked" }));
        const inspector = within(screen.getByLabelText("Inspektor"));
        expect(inspector.getByText("Zaznaczone warstwy: 2.")).toBeInTheDocument();
        expect(inspector.getByText(/^Edycja niedostępna:/)).toBeInTheDocument();
        const width = inspector.getByLabelText("Szerokość");
        expect(width).toBeDisabled();
        for (const label of ["X", "Y", "Wysokość"]) {
          expect(inspector.getByLabelText(label)).toBeDisabled();
        }
        fireEvent.keyDown(width, { key: "Enter" });
        expect(harness.commands.getRevision()).toBe(revBefore);
        expect(canonicalJson(harness.commands.getDocument())).toBe(before);
        expect(screen.getByRole("button", { name: "Cofnij" })).toBeDisabled();
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Surface S06: locked layer disables color/token controls and keeps bindings unchanged.
    {
      const harness = await renderEditorProject(makeTokenDocument({ locked: true }));
      try {
        const lockedRow = await screen.findByRole("treeitem", { name: /Card, ramka, zablokowana/i }, {}, { timeout: 5000 });
        const before = canonicalJson(harness.commands.getDocument());
        const revBefore = harness.commands.getRevision();
        expect(lockedRow).toHaveAttribute("aria-disabled", "true");
        fireEvent.click(lockedRow);
        expect(screen.queryByLabelText(/Token koloru/)).not.toBeInTheDocument();
        expect(harness.commands.getRevision()).toBe(revBefore);
        expect(canonicalJson(harness.commands.getDocument())).toBe(before);
      } finally {
        await harness.close();
        cleanup();
      }
    }
    // Surface S08: proposal creation fails cleanly when target frame is missing.
    {
      const project = makeProject(makeProposalDocument());
      render(
        <MemoryRouter>
          <LocalProjectContext.Provider value={project}>
            <Review />
          </LocalProjectContext.Provider>
        </MemoryRouter>,
      );
      installProposalAi();
      const removed = project.commands.applyBatch({
        expected_revision: project.commands.getRevision(),
        operations: [{ kind: "DeleteNode", id: parseId("frame-1") }],
        actor: createOwnerActor("owner-go14"),
      });
      expect(removed.ok).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Zaproponuj zmianę" }));
      await waitFor(
        () => expect(screen.getByTestId("ai-status").textContent).toContain("Propozycja odrzucona w całości"),
        { timeout: 5000 },
      );
      expect(screen.getByTestId("ai-status")).toHaveAttribute("role", "alert");
      expect(screen.queryByTestId("ai-proposal")).not.toBeInTheDocument();
      expect(project.commands.getRevision()).toBe(2);
      cleanup();
    }
  });

  it("Próba negatywna: routes without implementation stay unavailable and are never counted as pass", async () => {
    await ensureRun();
    const missing = ROUTE_DECLARATIONS.filter((d) => d.implementation === "none");
    expect(missing.length).toBeGreaterThan(0);
    for (const declaration of missing) {
      expect(results.get(declaration.id)?.status).toBe("unavailable");
    }
  });
});
