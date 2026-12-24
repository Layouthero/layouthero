// ED20 — Deliver route UI card for named export areas (mock renderer, command API).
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
      // The picture of the page beside the downloads is drawn too: 140×90, the page itself. Only the areas are counted.
      if (width !== 140 || height !== 90) calls.push({ width, height });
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

describe("ED20 Deliver export areas card", () => {
  it("adds a named area via validated command, exports 120x80 at 2x as 240x160 PNG and shows manifest", async () => {
    const project = makeProject(makeDoc());
    const { renderer, calls } = mockRenderer();
    renderWithProject(project, renderer);
    expect(screen.getByTestId("export-area-empty")).toBeTruthy();
    addArea("Hero", "20", "10", "120", "80");
    expect(screen.getByTestId("export-area-list").textContent).toContain("Hero");
    expect(screen.getByTestId("export-area-list").textContent).toContain("20, 10 · 120\u00a0×\u00a080");
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas).toHaveLength(1);
    expect(project.commands.getRevision()).toBe(2);
    expect(project.session.markDirty).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(screen.getByTestId("export-area-result")).toBeTruthy());
    expect(calls).toEqual([{ width: 240, height: 160 }]);
    expect(screen.getByTestId("export-area-file-Hero.png").textContent).toContain("240\u00a0×\u00a0160 PNG");
    const manifest = JSON.parse(screen.getByTestId("export-area-manifest").textContent!);
    expect(manifest.kind).toBe("layouthero.export-areas");
    expect(manifest.files.map((entry: { file: string; width: number; height: number }) => [entry.file, entry.width, entry.height])).toEqual([
      ["Hero.png", 240, 160],
    ]);
    expect(screen.getByTestId("export-area-status").textContent).toContain("Pobrano 1 plik PNG");
  });

  it("an area added without a name is named in the language of the interface", () => {
    const names = () => {
      const project = makeProject(makeDoc());
      const view = renderWithProject(project, mockRenderer().renderer);
      const added = () => project.commands.getDocument().manifest.pages[0]!.export_areas!.map((area) => area.name);
      return { added, view };
    };
    const polish = names();
    addArea("", "0", "0", "10", "10");
    expect(polish.added()).toEqual(["Obszar 1"]);
    polish.view.unmount();

    setLocale("en");
    try {
      const english = names();
      for (const [label, value] of [["X", "0"], ["Y", "0"], ["Width", "10"], ["Height", "10"]] as const) {
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      }
      fireEvent.click(screen.getByRole("button", { name: "Add area" }));
      expect(english.added()).toEqual(["Area 1"]);
    } finally {
      localStorage.clear();
      resetLocaleCacheForTests();
    }
  });

  it("negative: rejects an invalid area without applying a command, and duplicate names export to distinct files", async () => {
    const project = makeProject(makeDoc());
    const { renderer, calls } = mockRenderer();
    renderWithProject(project, renderer);
    addArea("Bad", "0", "0", "0", "40");
    expect(screen.getByRole("alert").textContent).toContain("Szerokość");
    expect(project.commands.getRevision()).toBe(1);
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();

    addArea("Hero", "20", "10", "120", "80");
    addArea("Hero", "0", "0", "40", "30");
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas).toHaveLength(2);
    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(screen.getByTestId("export-area-result")).toBeTruthy());
    expect(calls.map((call) => [call.width, call.height])).toEqual([
      [240, 160],
      [80, 60],
    ]);
    expect(screen.getByTestId("export-area-file-Hero.png").textContent).toContain("240\u00a0×\u00a0160 PNG");
    expect(screen.getByTestId("export-area-file-Hero-2.png").textContent).toContain("80\u00a0×\u00a060 PNG");
    const manifest = JSON.parse(screen.getByTestId("export-area-manifest").textContent!);
    expect(manifest.files.map((entry: { file: string }) => entry.file)).toEqual(["Hero.png", "Hero-2.png"]);
  });

  it("removes an area through the command API and keeps undo/redo available", () => {
    const project = makeProject(makeDoc());
    const { renderer } = mockRenderer();
    renderWithProject(project, renderer);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByRole("button", { name: "Usuń obszar: Hero" }));
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas).toBeUndefined();
    expect(screen.getByTestId("export-area-empty")).toBeTruthy();
    expect(project.commands.undo({ expected_revision: 3 }).ok).toBe(true);
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas).toHaveLength(1);
  });

  it("D53: the scale picker offers 0,5× to 4× and a 3× export renders 360x240", async () => {
    const project = makeProject(makeDoc());
    const { renderer, calls } = mockRenderer();
    renderWithProject(project, renderer);
    addArea("Hero", "20", "10", "120", "80");
    const select = screen.getByLabelText("Skala") as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual(["0,5×", "1×", "2×", "3×", "4×"]);
    fireEvent.change(select, { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(screen.getByTestId("export-area-result")).toBeTruthy());
    expect(calls).toEqual([{ width: 360, height: 240 }]);
    expect(screen.getByTestId("export-area-file-Hero.png").textContent).toContain("360\u00a0×\u00a0240 PNG");
    expect(screen.getByTestId("export-area-status").textContent).toContain("(3×)");
    fireEvent.change(select, { target: { value: "0.5" } });
    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(screen.getByTestId("export-area-status").textContent).toContain("(0,5×)"));
    expect(calls[1]).toEqual({ width: 60, height: 40 });
  });

  it("P2-B-12: a picture too large for one PNG says so and what to do", async () => {
    const project = makeProject(makeDoc());
    const { renderer, calls } = mockRenderer();
    renderWithProject(project, renderer);
    addArea("Wide", "0", "0", "8200", "100");
    fireEvent.change(screen.getByLabelText("Skala"), { target: { value: "4" } });
    fireEvent.click(screen.getByTestId("export-area-take"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("miałby 32800\u00a0×\u00a0400 px. Jeden plik PNG mieści do 32767 px na bok i 67 mln pikseli. Wybierz mniejszą skalę"));
    expect(calls).toEqual([]);
  });

  /** A page whose layer throws a shadow 10 px to the right, and an engine that draws it over the whole area. */
  function shadowProject() {
    const doc = makeDoc();
    doc.manifest.pages[0]!.nodes[0]!.surface = {
      shadows: [{ id: "s", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 10, offset_y: 0, color: { r: 0, g: 0, b: 0, a: 255 } }],
    };
    const { renderer } = mockRenderer();
    const shaped: RustRenderer = {
      ...renderer,
      projectShapes: (d, width, height) => ({
        ...renderer.projectShapes(d, width, height),
        nodes: [{ id: "inside", x: 0, y: 0, width, height, painted: true }],
      }),
    };
    return { project: makeProject(doc), renderer: shaped };
  }

  it("D29: a shadow cut by the area is said once with every scale, and one press makes the area larger", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }));
    const { project, renderer } = shadowProject();
    renderWithProject(project, renderer);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-package"));
    const cuts = await screen.findByTestId("export-area-cuts");
    expect(within(cuts).getAllByRole("listitem")).toHaveLength(1);
    expect(cuts.textContent).toContain("Obszar „Hero” ucina cienie. Warstwy: Inside. Skale: 1×, 2×, 3×.");
    expect(screen.getByTestId("export-area-status").textContent).not.toContain("Inside");
    fireEvent.click(within(cuts).getByRole("button", { name: "Powiększ obszar Hero, żeby zmieścił cienie" }));
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas![0]!.rect).toEqual({ x: 20, y: 10, width: 130, height: 80 });
    expect(project.session.markDirty).toHaveBeenCalled();
    expect(screen.queryByTestId("export-area-cuts")).toBeNull();
    expect(screen.getByTestId("export-area-status").textContent).toContain("mieści teraz całe cienie");
    project.commands.undo();
    expect(project.commands.getDocument().manifest.pages[0]!.export_areas![0]!.rect.width).toBe(120);
  });

  it("what the files hold for a program stays behind a closed technical disclosure", async () => {
    const { project, renderer } = shadowProject();
    renderWithProject(project, renderer);
    addArea("Hero", "20", "10", "120", "80");
    fireEvent.click(screen.getByTestId("export-area-take"));
    const manifest = await screen.findByTestId("export-area-manifest");
    const details = manifest.closest("details")!;
    expect(details.open).toBe(false);
    expect(within(details).getByText("Szczegóły techniczne")).toBeInTheDocument();
    expect(within(details).getByRole("button", { name: "Pobierz manifest.json", hidden: true })).toBeInTheDocument();
  });
});
