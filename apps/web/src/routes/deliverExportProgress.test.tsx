// PF23 — progress, cancel and runner note of the export areas card (jsdom has no Worker: main-thread path).
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Deliver } from "./Deliver";
import { openDeliverPart } from "../test/deliverView.ts";
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { startExportAreas } from "../export/exportRunner.ts";

function makeRect(): Node {
  return {
    id: parseId("inside"),
    kind: "rect",
    name: "Inside",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 20, y: 10, width: 120, height: 80, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 220, g: 40, b: 40, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(): Document {
  const rect = makeRect();
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ed20-deliver"),
      project_id: parseId("proj-ed20-deliver"),
      title: "ED20 Deliver",
      created_at: "2026-12-19T12:00:00.000Z",
      updated_at: "2026-12-19T12:00:00.000Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [rect],
          ordered_root_ids: [rect.id],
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
    markDirty: vi.fn(),
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true as const, value: { assets: [] as never[], rejected: [] as [] } }),
  } as unknown as LocalProject["session"];
  return {
    opened: { projectId: "proj-ed20-deliver" } as LocalProject["opened"],
    commands,
    session,
  };
}

function mockRenderer(): { renderer: RustRenderer; calls: Array<{ width: number; height: number }> } {
  const calls: Array<{ width: number; height: number }> = [];
  const renderer: RustRenderer = {
    project: () => {
      throw new Error("unused");
    },
    projectWire: () => {
      throw new Error("unused");
    },
    projectShapes: (doc, width, height) => {
      calls.push({ width, height });
      const tag = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, calls.length, 1, 2]);
      return {
        revision: doc.manifest.revision,
        width,
        height,
        layoutContentHash: `mock-${width}x${height}`,
        nodes: [],
        diagnostics: [],
        png: tag,
        rgba: new Uint8Array(width * height * 4),
      };
    },
    projectShapesWire: () => {
      throw new Error("unused");
    },
    hitTest: () => null,
    dispose: vi.fn(),
  };
  return { renderer, calls };
}

function renderWithProject(project: LocalProject, renderer: RustRenderer) {
  const view = render(
    <LocalProjectContext.Provider value={project}>
      <Deliver loadRenderer={async () => renderer} />
    </LocalProjectContext.Provider>,
  );
  openDeliverPart("export-areas");
  return view;
}


function addArea(name: string, x: string, y: string, width: string, height: string) {
  fireEvent.change(screen.getByLabelText("Nazwa obszaru"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("X"), { target: { value: x } });
  fireEvent.change(screen.getByLabelText("Y"), { target: { value: y } });
  fireEvent.change(screen.getByLabelText("Szerokość"), { target: { value: width } });
  fireEvent.change(screen.getByLabelText("Wysokość"), { target: { value: height } });
  fireEvent.click(screen.getByRole("button", { name: "Dodaj obszar" }));
}

function gatedLoader(renderer: RustRenderer) {
  let open: () => void = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  return { open, load: async () => (await gate, renderer) };
}

function renderGated(project: LocalProject, load: () => Promise<RustRenderer>) {
  const view = render(
    <LocalProjectContext.Provider value={project}>
      <Deliver loadRenderer={load} />
    </LocalProjectContext.Provider>,
  );
  openDeliverPart("export-areas");
  return view;
}

describe("PF23 export areas progress and cancel", () => {
  it("shows an accessible progress bar and a Cancel button while exporting, then the result", async () => {
    const project = makeProject(makeDoc());
    const { renderer } = mockRenderer();
    const { open, load } = gatedLoader(renderer);
    renderGated(project, load);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-take"));
    const bar = await screen.findByRole("progressbar", { name: "Postęp eksportu obszarów" });
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("1");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(bar.getAttribute("aria-valuetext")).toBe("Obszar 1 z 1: Hero");
    const cancel = screen.getByRole("button", { name: "Anuluj eksport obszarów" });
    expect(cancel.tagName).toBe("BUTTON");
    expect((screen.getByTestId("export-area-take") as HTMLButtonElement).disabled).toBe(true);
    // jsdom has no Worker, so the page says the export runs on the main thread.
    expect(screen.getByTestId("export-area-runner").getAttribute("data-runner")).toBe("main");
    open();
    await waitFor(() => expect(screen.getByTestId("export-area-result")).toBeTruthy());
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("Cancel stops the export: message, no files, renderer disposed", async () => {
    const project = makeProject(makeDoc());
    const { renderer } = mockRenderer();
    const { open, load } = gatedLoader(renderer);
    renderGated(project, load);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-take"));
    fireEvent.click(await screen.findByRole("button", { name: "Anuluj eksport obszarów" }));
    open();
    await waitFor(() => expect(screen.getByTestId("export-area-status").textContent).toBe("Eksport anulowano. Żadne pliki nie zostały utworzone."));
    expect(screen.getByTestId("export-area-status").getAttribute("role")).toBe("status");
    expect(screen.queryByTestId("export-area-result")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(renderer.dispose).toHaveBeenCalled();
    expect((screen.getByTestId("export-area-take") as HTMLButtonElement).disabled).toBe(false);
  });

  it("Escape cancels from the keyboard", async () => {
    const project = makeProject(makeDoc());
    const { renderer } = mockRenderer();
    const { open, load } = gatedLoader(renderer);
    renderGated(project, load);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-take"));
    const cancel = await screen.findByRole("button", { name: "Anuluj eksport obszarów" });
    fireEvent.keyDown(cancel, { key: "Escape" });
    open();
    await waitFor(() => expect(screen.getByTestId("export-area-status").textContent).toContain("Eksport anulowano"));
    expect(screen.queryByTestId("export-area-result")).toBeNull();
  });

  it("English labels are real English", async () => {
    setLocale("en");
    try {
      const project = makeProject(makeDoc());
      const { renderer } = mockRenderer();
      const { open, load } = gatedLoader(renderer);
      renderGated(project, load);
      fireEvent.change(screen.getByLabelText("Area name"), { target: { value: "Hero" } });
      fireEvent.click(screen.getByRole("button", { name: "Add area" }));
      fireEvent.click(screen.getByRole("button", { name: "Download 1 PNG file" }));
      expect(await screen.findByRole("progressbar", { name: "Export areas progress" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel the area export" })).toBeTruthy();
      expect(screen.getByTestId("export-area-runner").textContent).toBe("The export runs on the main thread (chosen by the app).");
      open();
      await waitFor(() => expect(screen.getByTestId("export-area-result")).toBeTruthy());
    } finally {
      setLocale("pl");
      resetLocaleCacheForTests();
    }
  });
});

describe("PF23 runner fallback", () => {
  it("without Worker the run reports the main thread and why", async () => {
    const doc = makeDoc();
    const run = startExportAreas({ document: doc, pageId: "page-1", scale: 1, assets: [] });
    expect(run.info).toEqual({ runner: "main", reason: "no-worker" });
    run.cancel();
    expect(await run.promise.catch(() => ({ ok: false, cancelled: true }))).toMatchObject({ ok: false });
  });
});
