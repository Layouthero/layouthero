// A layer that the engine does not draw is named wherever a picture is shown or saved. The engine is the real
// one; the field it does not know is put into what it is given, on every layer called "Badge".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentStore, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { renderDocumentPreview } from "./ai/explorePreview.ts";
import { canvasNotes } from "./canvas/CanvasNotes.tsx";
import { planMatrixRender, renderMatrixPlan, MATRIX_RENDER_VARIANTS } from "./canvas/matrixRender.ts";
import { LibraryComponentCards } from "./canvas/LibraryComponentCards.tsx";
import { WidthViews } from "./canvas/WidthViews.tsx";
import { openCanvasRenderer } from "./canvas/wasmArtifact.ts";
import { LocalProjectContext, type LocalProject } from "./components/LocalProjectContext.ts";
import { usePagePicture } from "./components/PagePicture.tsx";
import { rasterizeAngularFills } from "./export/angularRaster.ts";
import { exportAreasToPng } from "./export/exportAreas.ts";
import { setLocale } from "./i18n/index.ts";
import { rasterizeFrame } from "./play/framePreview.ts";
import { projectThumbnailKey, useProjectThumbnails, type ProjectThumbnailSummary } from "./projects/useProjectThumbnails.ts";
import { ProjectThumbnail } from "./projects/ProjectThumbnail.tsx";
import { ExportAreasCard } from "./routes/ExportAreasCard.tsx";

vi.mock("@layouthero/core", async (original) => {
  const actual = await original<typeof import("@layouthero/core")>();
  return {
    ...actual,
    toJson: (document: Parameters<typeof actual.toJson>[0]) => {
      const wire = JSON.parse(actual.toJson(document));
      for (const page of wire.manifest.pages) for (const node of page.nodes) if (node.name === "Badge") node.made_up_field = 1;
      return JSON.stringify(wire);
    },
  };
});

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const wasm = () => new Uint8Array(fs.readFileSync(path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm")));

const layer = (id: string, extra: Record<string, unknown>): Node => ({
  id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
}) as unknown as Node;

/** A frame "Screen" with one layer in it, and an export area over the frame. */
function design(name = "Badge", badge: Record<string, unknown> = {}): Document {
  const frame = layer("screen", { kind: "frame", name: "Screen", paint: { kind: "solid", r: 90, g: 90, b: 90, a: 255 }, children: [parseId("badge")] });
  const inside = layer("badge", { name, parent_id: parseId("screen"), geometry: { x: 10, y: 10, width: 40, height: 30, rotation: 0 }, ...badge });
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page 1", nodes: [frame, inside], ordered_root_ids: [frame.id], export_areas: [{ id: parseId("area"), name: "Area", rect: { x: 0, y: 0, width: 100, height: 80 } }] }],
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const engine = () => openCanvasRenderer(wasm());

afterEach(cleanup);

describe("a picture without a layer names it", () => {
  it("an export area", async () => {
    const area = async (document: Document) => {
      const result = await exportAreasToPng({ document, pageId: "page", scale: 1, renderer: await engine() });
      return result.ok ? result.warnings : result.error;
    };
    expect(await area(design())).toEqual([{ kind: "layers-left-out", areaId: "area", areaName: "Area", layers: ["Badge"] }]);
    expect(await area(design("Other"))).toEqual([]);
    expect(await area(design("Badge", { visible: false }))).toEqual([]);
    // Outside the area: nothing is missing from this picture.
    expect(await area(design("Badge", { geometry: { x: 500, y: 10, width: 40, height: 30, rotation: 0 } }))).toEqual([]);
  });

  it("a frame in Play", async () => {
    const played = async (document: Document) => {
      const result = await rasterizeFrame({ document, frameId: "screen", renderer: await engine() });
      return result.ok ? result.raster.leftOut : result.error;
    };
    expect(await played(design())).toEqual(["Badge"]);
    expect(await played(design("Other"))).toBeUndefined();
  });

  it("a page in Review, Deliver and Explore", async () => {
    const document = design();
    const project = { session: { listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) } } as unknown as LocalProject;
    const { result } = renderHook(() => usePagePicture(project, document, "page", engine));
    await waitFor(() => expect(result.current.picture?.leftOut).toEqual(["Badge"]), { timeout: 20_000 });
  });

  it("a proposal or a version of the history", async () => {
    const state = await renderDocumentPreview(await engine(), design(), "page");
    expect(state.status === "ready" ? state.leftOut : state).toEqual(["Badge"]);
  });

  it("the canvas", async () => {
    const scene = (await engine()).projectShapes(design(), 100, 80);
    expect(canvasNotes(design().manifest.pages[0]!, scene.diagnostics, scene.nodes).map((note) => [note.sentence, note.layers.map((item) => item.name)])).toContainEqual(["viewport.note.leftOut", ["Badge"]]);
  });

  it("a screen at another width", async () => {
    setLocale("en");
    render(<WidthViews document={design()} pageId="page" widths={[100]} title="Widths" selection={[]} onSelectionChange={() => undefined} onClose={() => undefined} loadRenderer={engine} assetUrls={{}} />);
    expect(await screen.findByTestId("picture-left-out", undefined, { timeout: 20_000 })).toHaveTextContent("Badge");
  });

  it("a gradient that is drawn as a picture for the code export", async () => {
    const stop = (id: string, offset: number) => ({ id, offset, color: { r: 255 * offset, g: 0, b: 0, a: 255 } });
    const fill = { id: "fill", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "angular", cx: 0.5, cy: 0.5, rotation: 0, stops: [stop("s1", 0), stop("s2", 1)] } } };
    const drawn = async (name: string) => rasterizeAngularFills(design(name, { surface: { fills: [fill] } }), await engine());
    const whole = await drawn("Other");
    expect([whole.files.length, whole.failed]).toEqual([1, []]);
    const lacking = await drawn("Badge");
    // Not a blank picture in the bundle: the export then keeps the CSS gradient and says so.
    expect(lacking.files).toEqual([]);
    expect(lacking.failed).toEqual([{ nodeId: "badge", fillId: "fill", reason: "the renderer did not draw the layer" }]);
  });

  it("the card of export areas", async () => {
    setLocale("en");
    const project = {
      opened: { projectId: "proj" },
      commands: new DocumentStore({ document: design(), defaultActor: createOwnerActor("owner-1") }),
      session: { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }), listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) },
    } as unknown as LocalProject;
    render(
      <LocalProjectContext.Provider value={project}>
        <ExportAreasCard project={project} loadRenderer={engine} />
      </LocalProjectContext.Provider>,
    );
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => undefined;
    fireEvent.click(screen.getByTestId("export-area-take"));
    expect(await screen.findByTestId("export-area-left-out", undefined, { timeout: 20_000 })).toHaveTextContent("The area “Area” is saved without these layers, which could not be drawn: Badge.");
  });

  it("the card of a project", async () => {
    setLocale("en");
    const listed = { projectId: "proj", documentId: "doc", title: "Shop", documentRevision: 1, revision: 1 };
    const repository = { open: async () => ({ ok: true as const, value: { ...listed, document: design() } }) };
    const summary = listed as unknown as ProjectThumbnailSummary;
    const summaries = [summary];
    function Card() {
      const states = useProjectThumbnails({ repository, summaries, loadRenderer: engine });
      return <ProjectThumbnail summary={summary} state={states[projectThumbnailKey(summary)]!} />;
    }
    render(<Card />);
    const mark = await screen.findByTestId("picture-left-out", undefined, { timeout: 5_000 });
    expect(mark).toHaveAttribute("title", "Missing from this picture, because it could not be drawn: Badge.");
  });

  /** A component of a square and a line of text in a typeface that is not there. */
  const withComponent = (font: string): Document => {
    const label = layer("label", { kind: "text", name: "Price", parent_id: parseId("root"), geometry: { x: 5, y: 40, width: 80, height: 30, rotation: 0 }, text: { characters: "Hi", font_size: 16, font_id: font } });
    const nodes = [layer("root", { kind: "frame", name: "Root", children: [parseId("square"), parseId("label")] }), layer("square", { parent_id: parseId("root"), geometry: { x: 5, y: 5, width: 30, height: 30, rotation: 0 } }), label];
    return { ...design("Other"), components: [{ id: parseId("card"), name: "Card", root_node_id: parseId("root"), nodes, overrides_whitelist: [] }] } as unknown as Document;
  };

  it("a component in the library", async () => {
    const drawn = async (font: string) => {
      const document = withComponent(font);
      return renderMatrixPlan(await engine(), planMatrixRender(document, document.components[0]!, {}, MATRIX_RENDER_VARIANTS[0]!));
    };
    expect(await drawn("no-such-font")).toMatchObject({ status: "ready", leftOut: ["Price"] });
    expect(await drawn("inter-regular-4.0")).not.toHaveProperty("leftOut");
    setLocale("en");
    render(<LibraryComponentCards document={withComponent("no-such-font")} onOpen={() => undefined} loadRenderer={engine} assetUrls={{}} />);
    expect(await screen.findByTestId("picture-left-out", undefined, { timeout: 20_000 })).toHaveTextContent("Price");
    expect(screen.getByRole("button")).toHaveAccessibleName(/Missing from this picture.*Price.*Card/);
  });

  it("a part of an instance: the instance is named, on the canvas and in an exported area", async () => {
    const use = layer("use", { kind: "instance", name: "Use", component_ref: parseId("card") });
    const placed = (font: string): Document => {
      const document = structuredClone(withComponent(font));
      const page = document.manifest.pages[0]!;
      page.nodes = [use];
      page.ordered_root_ids = [use.id];
      return document;
    };
    const area = async (font: string) => {
      const result = await exportAreasToPng({ document: placed(font), pageId: "page", scale: 1, renderer: await engine() });
      return result.ok ? result.warnings : result.error;
    };
    setLocale("en");
    expect(await area("no-such-font")).toEqual([{ kind: "layers-left-out", areaId: "area", areaName: "Area", layers: ["Use"] }]);
    expect(await area("inter-regular-4.0")).toEqual([]);
    // A project font whose file is not here stops the export, as it does for a text of the page.
    expect(await area(`font:${"a".repeat(64)}@400`)).toContain("Area");
    const document = placed("no-such-font");
    delete document.manifest.pages[0]!.export_areas;
    const scene = (await engine()).projectShapes(document, 100, 80);
    expect(canvasNotes(document.manifest.pages[0]!, scene.diagnostics, scene.nodes).map((note) => note.layers.map((item) => item.name))).toEqual([["Use"]]);
  });
});
