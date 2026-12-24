import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createId, DocumentStore, parseId } from "@layouthero/core";
import * as React from "react";
import { HelpDrawer } from "../components/HelpDrawer.tsx";
import { LocalProjectContext } from "../components/LocalProjectContext.ts";
import { Shell } from "../components/Shell.tsx";
import { StorageCompatibilityBanner, StorageEditingGate } from "../components/StorageCompatibilityBanner.tsx";
import { StorageCapabilityStore } from "../storage/storageCapabilityStore.ts";
import { CommandPalette } from "../editor/CommandPalette.tsx";
import { buildEditorCommands } from "../editor/commands.ts";
import { createCheckpointRepository, createProjectSession } from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { Projects, NewProject } from "../routes/Projects.tsx";
import { Plan } from "../routes/Plan.tsx";
import { Explore } from "../routes/Explore.tsx";
import { SettingsConnections } from "../routes/Connections.tsx";
import { Review, SettingsPreferences } from "../routes/Review.tsx";
import { Deliver } from "../routes/Deliver.tsx";
import { Design } from "../routes/Design.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import {
  contrastRatio,
  scanDomAccessibility,
  type ContrastCheckInput,
} from "./scanner.ts";

const missingWasm = () => Promise.reject(new Error("WASM is unavailable in unit test"));

function parseCssCustomProps(cssBlock: string): Map<string, string> {
  const vars = new Map<string, string>();
  for (const match of cssBlock.matchAll(/--([a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
    vars.set(`--${match[1]}`, match[2].trim());
  }
  return vars;
}

function resolveCssVar(value: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 8) return value;
  const varMatch = value.match(/^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^)]+))?\)$/);
  if (!varMatch) return value;
  const target = vars.get(varMatch[1]);
  if (target) return resolveCssVar(target, vars, depth + 1);
  return varMatch[2]?.trim() ?? value;
}

function extractCssBlock(css: string, selectorStart: string): string {
  const idx = css.indexOf(selectorStart);
  if (idx < 0) throw new Error(`Missing CSS selector block: ${selectorStart}`);
  const open = css.indexOf("{", idx);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

async function setupProjectHarness() {
  const idbEnv = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  const repository = createCheckpointRepository({
    dbName: `layouthero-go06-${Math.random().toString(36).slice(2)}`,
    tabId: "tab-go06",
    indexedDB: idbEnv.factory,
    broadcastChannelFactory: bus,
  });
  const created = await repository.createProject({ title: "GO06 Audit Project" });
  if (!created.ok) throw new Error(created.error.message);
  const session = createProjectSession({
    repository,
    projectId: created.value.projectId,
    initialProject: created.value,
    autosaveDebounceMs: null,
  });
  const commands = new DocumentStore({ document: created.value.document });
  const pageId = created.value.document.manifest.pages[0]!.id.value;
  const nodeId = createId();
  const seeded = applyCanvasCommand(commands, {
    expected_revision: commands.getDocument().manifest.revision,
    operations: [
      {
        kind: "CreateNode",
        page_id: parseId(pageId),
        node: {
          id: nodeId,
          kind: "frame",
          name: "Hero Frame",
          parent_id: null,
          children: [],
          visible: true,
          locked: false,
          geometry: { x: 24, y: 24, width: 320, height: 180, rotation: 0 },
          layout: { kind: "none" },
          size_mode: ["fixed", "fixed"],
          min: [0, 0],
          max: [2000, 2000],
          paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
          asset_ref: null,
          component_ref: null,
          overrides: {},
          semantic_role: null,
        },
      },
    ],
  });
  if (!seeded.ok) throw new Error(seeded.error.message);
  return {
    project: { opened: created.value, commands, session },
    repository,
    commands,
    pageId,
    nodeId: nodeId.value,
  };
}

describe("GO06 — State audit (WCAG 2.2 AA & K10)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    document.body.classList.remove("dark");
  });

  it("Acceptance: scans release screens with 0 critical and 0 high findings", async () => {
    const harness = await setupProjectHarness();
    const shellProject = { name: "GO06 Audit Project", branch: "main" };
    const screens: Array<{ name: string; path: string; node: React.ReactElement }> = [
      {
        name: "Projects",
        path: "/projects",
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Projects repository={harness.repository} onOpen={() => {}} />
          </Shell>
        ),
      },
      {
        name: "NewProject",
        path: "/projects/new",
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <NewProject repository={harness.repository} />
          </Shell>
        ),
      },
      {
        name: "Plan",
        path: `/projects/${harness.project.opened.projectId}/plan`,
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Plan />
          </Shell>
        ),
      },
      {
        name: "Explore",
        path: `/projects/${harness.project.opened.projectId}/explore`,
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Explore />
          </Shell>
        ),
      },
      {
        name: "Design",
        path: `/projects/${harness.project.opened.projectId}/design`,
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Design
              document={harness.commands.getDocument()}
              pageId={harness.pageId}
              initialSelection={[harness.nodeId]}
              onCommand={(cmd) => applyCanvasCommand(harness.commands, cmd)}
              onPreview={(cmd) => previewCanvasCommand(harness.commands, cmd)}
              loadRenderer={missingWasm}
            />
          </Shell>
        ),
      },
      {
        name: "Review",
        path: `/projects/${harness.project.opened.projectId}/review`,
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Review />
          </Shell>
        ),
      },
      {
        name: "Deliver",
        path: `/projects/${harness.project.opened.projectId}/deliver`,
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Deliver loadRenderer={missingWasm} />
          </Shell>
        ),
      },
      {
        name: "Połączenia",
        path: "/settings/connections",
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <SettingsConnections />
          </Shell>
        ),
      },
      {
        name: "Ustawienia",
        path: "/settings/preferences",
        node: (
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <SettingsPreferences />
          </Shell>
        ),
      },
    ];

    for (const item of screens) {
      const rendered = render(
        <MemoryRouter initialEntries={[item.path]}>
          <LocalProjectContext.Provider value={harness.project}>
            {item.node}
          </LocalProjectContext.Provider>
        </MemoryRouter>,
      );

      await screen.findByRole("heading", { level: 1 });
      const report = scanDomAccessibility(rendered.container, item.name);
      expect(report.findings, `${item.name} findings: ${JSON.stringify(report.findings)}`).toEqual([]);
      expect(report.criticalCount).toBe(0);
      expect(report.highCount).toBe(0);
      expect(report.pass).toBe(true);
      cleanup();
    }

    // Additional interactive / empty / dialog states:
    // 1) Design with Library tab active (verifies LibraryPanel tablist/tabs + headings + labels)
    const designLib = render(
      <MemoryRouter initialEntries={[`/projects/${harness.project.opened.projectId}/design`]}>
        <LocalProjectContext.Provider value={harness.project}>
          <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
            <Design
              document={harness.commands.getDocument()}
              pageId={harness.pageId}
              initialSelection={[harness.nodeId]}
              onCommand={(cmd) => applyCanvasCommand(harness.commands, cmd)}
              onPreview={(cmd) => previewCanvasCommand(harness.commands, cmd)}
              loadRenderer={missingWasm}
            />
          </Shell>
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { level: 1 });
    fireEvent.click(screen.getByRole("tab", { name: "Biblioteka" }));
    await screen.findByTestId("library-panel");
    const libReport = scanDomAccessibility(designLib.container, "Design(LibraryTab)");
    expect(libReport.findings, `Design(LibraryTab): ${JSON.stringify(libReport.findings)}`).toEqual([]);
    cleanup();

    // 2) Projects empty-state (fresh repository with 0 projects)
    const emptyHarness = await setupProjectHarness();
    const emptyRepo = createCheckpointRepository({
      dbName: `layouthero-go06-empty-${Math.random().toString(36).slice(2)}`,
      tabId: "tab-go06-empty",
      indexedDB: new MockIndexedDbEnvironment().factory,
      broadcastChannelFactory: createMockBroadcastChannelBus(),
    });
    void emptyHarness;
    const emptyProjects = render(
      <MemoryRouter initialEntries={["/projects"]}>
        <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
          <Projects repository={emptyRepo} />
        </Shell>
      </MemoryRouter>,
    );
    await screen.findByText(/Nie masz jeszcze lokalnych projektów/);
    const emptyProjReport = scanDomAccessibility(emptyProjects.container, "Projects(empty)");
    expect(emptyProjReport.findings).toEqual([]);
    cleanup();

    // 3) HelpDrawer & CommandPalette modal dialog states
    const helpRendered = render(
      <MemoryRouter initialEntries={["/p/proj-1/plan"]}>
        <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
          <Plan />
          <HelpDrawer isOpen={true} onClose={() => {}} />
        </Shell>
      </MemoryRouter>,
    );
    await screen.findByRole("dialog", { name: "Pomoc i skróty klawiszowe" });
    const helpReport = scanDomAccessibility(helpRendered.container, "HelpDrawer");
    expect(helpReport.findings).toEqual([]);
    cleanup();

    const paletteCommands = buildEditorCommands(
      {
        canEdit: true,
        canUndo: true,
        canRedo: false,
        dirty: false,
        saving: false,
        selectionCount: 0,
        canvasReady: true,
        tool: "select",
      },
      {
        setTool: () => {},
        undo: () => {},
        redo: () => {},
        save: () => {},
        openHistory: () => {},
        openPalette: () => {},
        deleteSelection: () => {},
        zoomIn: () => {},
        zoomOut: () => {},
        fitPage: () => {},
        fitSelection: () => {},
        focusLayers: () => {},
        focusInspector: () => {},
      },
    );
    const paletteRendered = render(
      <MemoryRouter initialEntries={["/p/proj-1/design/overview"]}>
        <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
          <main>
            <h1>Design</h1>
            <CommandPalette open={true} commands={paletteCommands} onClose={() => {}} />
          </main>
        </Shell>
      </MemoryRouter>,
    );
    await screen.findByRole("dialog", { name: "Polecenia" });
    const paletteReport = scanDomAccessibility(paletteRendered.container, "CommandPalette");
    expect(paletteReport.findings).toEqual([]);
    cleanup();

    // 4) Loading & error states (storage probe pending + storage denied + blocked editing gate)
    const pendingStore = new StorageCapabilityStore({
      probe: () => new Promise(() => {}),
      isTemporaryMode: () => false,
    });
    void pendingStore.start();
    const loadingRendered = render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={pendingStore} />
        <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
          <StorageEditingGate store={pendingStore} />
          <h1>Projekty</h1>
        </Shell>
      </MemoryRouter>,
    );
    await screen.findByTestId("storage-probe-pending");
    const loadingReport = scanDomAccessibility(loadingRendered.container, "StorageLoadingState");
    expect(loadingReport.findings).toEqual([]);
    cleanup();

    const deniedStore = new StorageCapabilityStore({
      probe: async () => ({
        indexedDb: "denied",
        persisted: false,
        temporaryMode: false,
        quotaBytes: null,
        usageBytes: null,
        warning: "Brak IndexedDB.",
        detail: "IndexedDB: denied.",
      }),
      isTemporaryMode: () => false,
    });
    await deniedStore.start();
    const errorRendered = render(
      <MemoryRouter initialEntries={["/projects"]}>
        <StorageCompatibilityBanner store={deniedStore} />
        <Shell project={shellProject} theme="light" onThemeToggle={() => {}}>
          <StorageEditingGate store={deniedStore} />
          <h1>Projekty</h1>
        </Shell>
      </MemoryRouter>,
    );
    await screen.findByTestId("storage-unavailable");
    const errorReport = scanDomAccessibility(errorRendered.container, "StorageErrorState");
    expect(errorReport.findings).toEqual([]);
    cleanup();
  }, 30000);

  it("Acceptance: verifies light & dark CSS token contrast >= AA and reduced-motion rule in index.css", () => {
    const cssPath = path.resolve(import.meta.dirname, "../index.css");
    const css = readFileSync(cssPath, "utf8");

    const lightVars = parseCssCustomProps(extractCssBlock(css, ":root {"));
    const darkOverrides = parseCssCustomProps(extractCssBlock(css, "body.dark {"));
    const darkVars = new Map([...lightVars.entries(), ...darkOverrides.entries()]);

    const getVar = (vars: Map<string, string>, name: string) => {
      const raw = vars.get(name);
      if (!raw) throw new Error(`Missing CSS token ${name}`);
      return resolveCssVar(raw, vars);
    };

    const lightPairs: ContrastCheckInput[] = [
      { label: "light --text on --canvas", foreground: getVar(lightVars, "--text"), background: getVar(lightVars, "--canvas"), kind: "normal-text" },
      { label: "light --muted on --canvas", foreground: getVar(lightVars, "--muted"), background: getVar(lightVars, "--canvas"), kind: "normal-text" },
      { label: "light --muted on --panel", foreground: getVar(lightVars, "--muted"), background: getVar(lightVars, "--panel"), kind: "normal-text" },
      { label: "light --muted on --bg", foreground: getVar(lightVars, "--muted"), background: getVar(lightVars, "--bg"), kind: "normal-text" },
      { label: "light --muted on --raised", foreground: getVar(lightVars, "--muted"), background: getVar(lightVars, "--raised"), kind: "normal-text" },
      { label: "light --muted on --hover", foreground: getVar(lightVars, "--muted"), background: getVar(lightVars, "--hover"), kind: "normal-text" },
      { label: "light --muted on --selection", foreground: getVar(lightVars, "--muted"), background: getVar(lightVars, "--selection"), kind: "normal-text" },
      { label: "light --selected-ink on --selection", foreground: getVar(lightVars, "--selected-ink"), background: getVar(lightVars, "--selection"), kind: "normal-text" },
      { label: "light --on-primary on --primary", foreground: getVar(lightVars, "--on-primary"), background: getVar(lightVars, "--primary"), kind: "normal-text" },
      { label: "light primary hover (--primary-hover)", foreground: getVar(lightVars, "--on-primary"), background: getVar(lightVars, "--primary-hover"), kind: "normal-text" },
      { label: "light --faint on --canvas", foreground: getVar(lightVars, "--faint"), background: getVar(lightVars, "--canvas"), kind: "normal-text" },
      { label: "light --faint on --raised", foreground: getVar(lightVars, "--faint"), background: getVar(lightVars, "--raised"), kind: "normal-text" },
      { label: "light --accent on --panel", foreground: getVar(lightVars, "--accent"), background: getVar(lightVars, "--panel"), kind: "normal-text" },
      { label: "light --on-accent on --accent", foreground: getVar(lightVars, "--on-accent"), background: getVar(lightVars, "--accent"), kind: "normal-text" },
      { label: "light --warning on --panel", foreground: getVar(lightVars, "--warning"), background: getVar(lightVars, "--panel"), kind: "normal-text" },
      { label: "light --danger on --panel", foreground: getVar(lightVars, "--danger"), background: getVar(lightVars, "--panel"), kind: "normal-text" },
      { label: "light --success on --panel", foreground: getVar(lightVars, "--success"), background: getVar(lightVars, "--panel"), kind: "normal-text" },
      { label: "light --stage-Plan-fg on surf", foreground: getVar(lightVars, "--stage-Plan-fg"), background: getVar(lightVars, "--stage-Plan-surf"), kind: "normal-text" },
      { label: "light --stage-Explore-fg on surf", foreground: getVar(lightVars, "--stage-Explore-fg"), background: getVar(lightVars, "--stage-Explore-surf"), kind: "normal-text" },
      { label: "light --stage-Design-fg on surf", foreground: getVar(lightVars, "--stage-Design-fg"), background: getVar(lightVars, "--stage-Design-surf"), kind: "normal-text" },
      { label: "light --stage-Review-fg on surf", foreground: getVar(lightVars, "--stage-Review-fg"), background: getVar(lightVars, "--stage-Review-surf"), kind: "normal-text" },
      { label: "light --stage-Deliver-fg on surf", foreground: getVar(lightVars, "--stage-Deliver-fg"), background: getVar(lightVars, "--stage-Deliver-surf"), kind: "normal-text" },
      { label: "light focus outline on --canvas", foreground: getVar(lightVars, "--accent"), background: getVar(lightVars, "--canvas"), kind: "focus-indicator" },
    ];

    const darkPairs: ContrastCheckInput[] = [
      { label: "dark --text on --canvas", foreground: getVar(darkVars, "--text"), background: getVar(darkVars, "--canvas"), kind: "normal-text" },
      { label: "dark --muted on --canvas", foreground: getVar(darkVars, "--muted"), background: getVar(darkVars, "--canvas"), kind: "normal-text" },
      { label: "dark --muted on --panel", foreground: getVar(darkVars, "--muted"), background: getVar(darkVars, "--panel"), kind: "normal-text" },
      { label: "dark --faint on --canvas", foreground: getVar(darkVars, "--faint"), background: getVar(darkVars, "--canvas"), kind: "normal-text" },
      { label: "dark --accent on --panel", foreground: getVar(darkVars, "--accent"), background: getVar(darkVars, "--panel"), kind: "normal-text" },
      { label: "dark --on-accent on --accent", foreground: getVar(darkVars, "--on-accent"), background: getVar(darkVars, "--accent"), kind: "normal-text" },
      { label: "dark --on-primary on --primary", foreground: getVar(darkVars, "--on-primary"), background: getVar(darkVars, "--primary"), kind: "normal-text" },
      { label: "dark primary hover (--primary-hover)", foreground: getVar(darkVars, "--on-primary"), background: getVar(darkVars, "--primary-hover"), kind: "normal-text" },
      { label: "dark --muted on --raised", foreground: getVar(darkVars, "--muted"), background: getVar(darkVars, "--raised"), kind: "normal-text" },
      { label: "dark --muted on --hover", foreground: getVar(darkVars, "--muted"), background: getVar(darkVars, "--hover"), kind: "normal-text" },
      { label: "dark --muted on --selection", foreground: getVar(darkVars, "--muted"), background: getVar(darkVars, "--selection"), kind: "normal-text" },
      { label: "dark --selected-ink on --selection", foreground: getVar(darkVars, "--selected-ink"), background: getVar(darkVars, "--selection"), kind: "normal-text" },
      { label: "dark --warning on --panel", foreground: getVar(darkVars, "--warning"), background: getVar(darkVars, "--panel"), kind: "normal-text" },
      { label: "dark --danger on --panel", foreground: getVar(darkVars, "--danger"), background: getVar(darkVars, "--panel"), kind: "normal-text" },
      { label: "dark --success on --panel", foreground: getVar(darkVars, "--success"), background: getVar(darkVars, "--panel"), kind: "normal-text" },
      { label: "dark --stage-Plan-fg on surf", foreground: getVar(darkVars, "--stage-Plan-fg"), background: getVar(darkVars, "--stage-Plan-surf"), kind: "normal-text" },
      { label: "dark --stage-Explore-fg on surf", foreground: getVar(darkVars, "--stage-Explore-fg"), background: getVar(darkVars, "--stage-Explore-surf"), kind: "normal-text" },
      { label: "dark --stage-Design-fg on surf", foreground: getVar(darkVars, "--stage-Design-fg"), background: getVar(darkVars, "--stage-Design-surf"), kind: "normal-text" },
      { label: "dark --stage-Review-fg on surf", foreground: getVar(darkVars, "--stage-Review-fg"), background: getVar(darkVars, "--stage-Review-surf"), kind: "normal-text" },
      { label: "dark --stage-Deliver-fg on surf", foreground: getVar(darkVars, "--stage-Deliver-fg"), background: getVar(darkVars, "--stage-Deliver-surf"), kind: "normal-text" },
      { label: "dark focus outline on --canvas", foreground: getVar(darkVars, "--accent"), background: getVar(darkVars, "--canvas"), kind: "focus-indicator" },
    ];

    // Forma stage 2: status colours and the dark accent are used as TEXT on every surface level.
    const textSurfaces = ["--bg", "--raised", "--hover", "--canvas", "--selection"] as const;
    for (const token of ["--success", "--danger", "--warning"] as const) {
      for (const surface of textSurfaces) {
        lightPairs.push({ label: `light ${token} on ${surface}`, foreground: getVar(lightVars, token), background: getVar(lightVars, surface), kind: "normal-text" });
        darkPairs.push({ label: `dark ${token} on ${surface}`, foreground: getVar(darkVars, token), background: getVar(darkVars, surface), kind: "normal-text" });
      }
    }
    for (const surface of [...textSurfaces]) {
      lightPairs.push({ label: `light --accent on ${surface}`, foreground: getVar(lightVars, "--accent"), background: getVar(lightVars, surface), kind: "normal-text" });
      darkPairs.push({ label: `dark --accent on ${surface}`, foreground: getVar(darkVars, "--accent"), background: getVar(darkVars, surface), kind: "normal-text" });
    }
    // Stage 2 control tokens: text on field fills, switch knob on the "on" track, focus ring on fields.
    for (const [vars, theme, list] of [[lightVars, "light", lightPairs], [darkVars, "dark", darkPairs]] as const) {
      list.push({ label: `${theme} --text on --field`, foreground: getVar(vars, "--text"), background: getVar(vars, "--field"), kind: "normal-text" });
      list.push({ label: `${theme} --muted on --field (placeholder)`, foreground: getVar(vars, "--muted"), background: getVar(vars, "--field"), kind: "normal-text" });
      list.push({ label: `${theme} --muted on --field-hover`, foreground: getVar(vars, "--muted"), background: getVar(vars, "--field-hover"), kind: "normal-text" });
      list.push({ label: `${theme} --text on --toast-bg`, foreground: getVar(vars, "--text"), background: getVar(vars, "--toast-bg"), kind: "normal-text" });
      list.push({ label: `${theme} --success on --toast-bg`, foreground: getVar(vars, "--success"), background: getVar(vars, "--toast-bg"), kind: "normal-text" });
      list.push({ label: `${theme} --knob on --control-on`, foreground: getVar(vars, "--knob"), background: getVar(vars, "--control-on"), kind: "ui-component" });
      list.push({ label: `${theme} --control-on on --panel`, foreground: getVar(vars, "--control-on"), background: getVar(vars, "--panel"), kind: "ui-component" });
      list.push({ label: `${theme} focus outline on --field`, foreground: getVar(vars, "--accent"), background: getVar(vars, "--field"), kind: "focus-indicator" });
    }
    // Stage 3: resting field border is a UI component boundary (WCAG 1.4.11, 3:1) on every surface a field sits on.
    for (const [vars, theme, list] of [[lightVars, "light", lightPairs], [darkVars, "dark", darkPairs]] as const) {
      for (const surface of ["--bg", "--panel", "--raised", "--hover", "--canvas", "--selection", "--field", "--field-hover"] as const) {
        list.push({ label: `${theme} --field-border on ${surface}`, foreground: getVar(vars, "--field-border"), background: getVar(vars, surface), kind: "ui-component" });
      }
      // Stage 3 menus and palette: item text on the hover/selected row, danger item on both.
      list.push({ label: `${theme} --selected-ink on --selection (menu/palette row)`, foreground: getVar(vars, "--selected-ink"), background: getVar(vars, "--selection"), kind: "normal-text" });
      list.push({ label: `${theme} --danger on --selection (danger menu item)`, foreground: getVar(vars, "--danger"), background: getVar(vars, "--selection"), kind: "normal-text" });
      list.push({ label: `${theme} --muted on --selection (palette reason)`, foreground: getVar(vars, "--muted"), background: getVar(vars, "--selection"), kind: "normal-text" });
      list.push({ label: `${theme} --muted on --raised (kbd chip)`, foreground: getVar(vars, "--muted"), background: getVar(vars, "--raised"), kind: "normal-text" });
      list.push({ label: `${theme} --danger on --panel (modal title)`, foreground: getVar(vars, "--danger"), background: getVar(vars, "--panel"), kind: "normal-text" });
    }

    const root = document.createElement("div");
    root.innerHTML = `<main><h1>Tokens</h1></main>`;
    const report = scanDomAccessibility(root, "css-tokens", {
      contrastChecks: [...lightPairs, ...darkPairs],
    });
    expect(report.findings).toEqual([]);
    expect(report.pass).toBe(true);
    expect(contrastRatio(getVar(darkVars, "--primary-hover"), getVar(darkVars, "--on-primary"))).toBeGreaterThanOrEqual(4.5);

    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(css).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(css).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
  });

  it("Negative test: detects injected critical/high defects and rejects failing contrast", () => {
    const defective = document.createElement("div");
    defective.innerHTML = `
      <main>
        <h1>Broken Screen</h1>
        <h3>Skipped H3 heading</h3>
        <button type="button" data-testid="icon-only"><svg aria-hidden="true"></svg></button>
        <input type="text" id="orphan-input" />
      </main>
    `;

    const report = scanDomAccessibility(defective, "injected-defects", {
      contrastChecks: [
        { label: "old light --faint", foreground: "#65718A", background: "#EDF0F6", kind: "normal-text" },
        { label: "old dark --stage-Plan-fg", foreground: "#255FAF", background: "#1A2E40", kind: "normal-text" },
      ],
    });

    expect(report.pass).toBe(false);
    expect(report.criticalCount).toBeGreaterThanOrEqual(3); // interactive-name, form-label, critical dark contrast
    expect(report.highCount).toBeGreaterThanOrEqual(2); // heading-order, old light --faint contrast
    expect(report.findings.map((f) => f.ruleId)).toEqual(
      expect.arrayContaining(["heading-order", "interactive-name", "form-label", "color-contrast"]),
    );
  });

  it("Negative test: reproduces and justifies false alarms (canvas 2D alternative + disabled UI contrast)", () => {
    const dom = document.createElement("div");
    dom.innerHTML = `
      <main>
        <h1>Design</h1>
        <div role="tree" aria-label="Warstwy" data-testid="layer-tree"></div>
        <div role="application" aria-label="Płótno projektu">
          <canvas data-testid="canvas-element" width="600" height="400"></canvas>
        </div>
        <button type="button" disabled>Zapisz</button>
      </main>
    `;

    const disabledContrast: ContrastCheckInput = {
      label: "Disabled button text",
      foreground: "#8C96AA",
      background: "#EDF0F6",
      kind: "normal-text",
      disabled: true,
    };

    // 1. Reproduce raw naive scanner noise
    const naiveReport = scanDomAccessibility(dom, "Design", {
      contrastChecks: [disabledContrast],
      rawNaiveMode: true,
    });
    expect(naiveReport.pass).toBe(false);
    expect(naiveReport.findings.map((f) => f.ruleId)).toEqual(
      expect.arrayContaining(["canvas-non-dom-content", "color-contrast"]),
    );

    // 2. Justified K10 scan classifies those exact alarms as false-positive-justified
    const auditedReport = scanDomAccessibility(dom, "Design", {
      contrastChecks: [disabledContrast],
      rawNaiveMode: false,
    });
    expect(auditedReport.pass).toBe(true);
    expect(auditedReport.findings).toEqual([]);
    expect(auditedReport.suppressedFindings).toHaveLength(2);
    expect(auditedReport.suppressedFindings.every((f) => f.disposition === "false-positive-justified")).toBe(true);
    expect(auditedReport.suppressedFindings.map((f) => f.ruleId)).toEqual(
      expect.arrayContaining(["canvas-non-dom-content", "color-contrast"]),
    );
  });

  it("Negative test: every suppressed contrast result of the browser audit is an inactive control with a measured value", () => {
    const report = JSON.parse(
      readFileSync(path.resolve(__dirname, "../../../../docs/production-plan/evidence/GO06/state-audit-report.json"), "utf8"),
    ) as Record<"desktopAudits" | "zoomAndResponsiveAudits", Array<{ suppressedFindings: Array<Record<string, unknown>> }>>;
    const rgb = (value: unknown) =>
      `#${String(value).match(/\d+/g)!.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
    const suppressed = [...report.desktopAudits, ...report.zoomAndResponsiveAudits]
      .flatMap((audit) => audit.suppressedFindings)
      .filter((finding) => finding.ruleId === "color-contrast");
    expect(suppressed.length).toBeGreaterThan(0);
    for (const finding of suppressed) {
      // WCAG 2.2 SC 1.4.3 exempts inactive controls only.
      expect(["disabled", "aria-disabled"]).toContain(finding.inactive);
      expect(finding.ratio as number).toBeLessThan(finding.requiredRatio as number);
      // The recorded ratio is that of the recorded colours (they are rounded to whole channels).
      expect(Math.abs(contrastRatio(rgb(finding.foreground), rgb(finding.background)) - (finding.ratio as number))).toBeLessThan(0.1);
    }
  });
});
