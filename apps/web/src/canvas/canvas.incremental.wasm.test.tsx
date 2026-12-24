/**
 * D07 in the viewport, on the real lh_adapter.wasm: the canvas keeps one renderer session and
 * sends document edits as patches. A fake canvas 2D context records every bitmap the viewport
 * draws; every drawn frame is compared with what a brand-new session draws for the same document.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, parseId, type Document, type Node } from "@layouthero/core";
import type { RenderRegion, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { engineRegion, type RenderWindow } from "./renderRegion.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function rect(id: string, x: number, y: number, w: number, h: number, rgb: [number, number, number]): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function pageNodes(offset: number): Node[] {
  return [
    rect("bg", 0, 0, 600, 400, [250, 250, 250]),
    rect("a", 20 + offset, 20, 80, 50, [200, 40, 40]),
    rect("b", 150, 80, 60, 60, [40, 160, 60]),
  ];
}

function makeDocument(documentId = "d07-canvas"): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId(documentId),
      project_id: parseId("d07-proj"),
      title: "d07",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        { id: parseId("page-1"), name: "One", nodes: pageNodes(0), ordered_root_ids: pageNodes(0).map((n) => n.id) },
        {
          id: parseId("page-2"),
          name: "Two",
          nodes: pageNodes(0).map((n) => ({ ...n, id: parseId(`${n.id.value}-2`) })),
          ordered_root_ids: pageNodes(0).map((n) => parseId(`${n.id.value}-2`)),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

interface Drawn {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

interface Counted {
  renderer: RustRenderer;
  calls: Record<"projectShapes" | "projectFrame" | "projectFrameWire" | "patchFrame", number>;
  /** Make the next `patchFrame` throw this. */
  failNextPatch: { message: string } | null;
  /** Make every full open after this point throw. */
  failOpens: { message: string } | null;
}

async function countedRenderer(): Promise<Counted> {
  const real = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  const counted: Counted = {
    renderer: real,
    calls: { projectShapes: 0, projectFrame: 0, projectFrameWire: 0, patchFrame: 0 },
    failNextPatch: null,
    failOpens: null,
  };
  counted.renderer = {
    ...real,
    projectShapes: (...args) => {
      counted.calls.projectShapes += 1;
      return real.projectShapes(...args);
    },
    projectFrame: (...args) => {
      counted.calls.projectFrame += 1;
      return real.projectFrame!(...args);
    },
    projectFrameWire: (...args) => {
      counted.calls.projectFrameWire += 1;
      if (counted.failOpens) throw new Error(counted.failOpens.message);
      return real.projectFrameWire!(...args);
    },
    patchFrame: (request) => {
      counted.calls.patchFrame += 1;
      if (counted.failNextPatch) {
        const { message } = counted.failNextPatch;
        counted.failNextPatch = null;
        throw new Error(message);
      }
      return real.patchFrame!(request);
    },
  };
  return counted;
}

const drawn: Drawn[] = [];
/** The dirty rectangle (x, y, width, height) of each putImageData that was not a whole-bitmap put. */
const partialPuts: number[][] = [];
const clearRect = vi.fn();

function mockCanvas() {
  drawn.length = 0;
  partialPuts.length = 0;
  clearRect.mockClear();
  // A real canvas hands out the same 2D context on every getContext call.
  const context = {
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: (image: Drawn, _dx: number, _dy: number, ...dirty: number[]) => {
          if (dirty.length === 4) partialPuts.push(dirty);
          drawn.push({ width: image.width, height: image.height, data: image.data.slice() });
        },
        clearRect,
        drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context as never);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900, toJSON: () => ({}),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

function view(): HTMLElement & { __lhProbe?: () => { render: { patches: number; reopens: number; last: { mode: string; reason?: string; detail?: string; fullRedraw: boolean } | null }; renderWindow: RenderWindow | null; nodes: Array<{ id: string; x: number; y: number; width: number; height: number }> | null } } {
  return screen.getByRole("application", { name: "Płótno projektu" });
}
const probe = () => view().__lhProbe!();
/** Projections (opens + patches) the viewport has made; one edit is exactly one. */
const projections = () => probe().render.patches + probe().render.reopens;
const firstFrame = () => waitFor(() => expect(drawn.length).toBeGreaterThan(0));
const projected = (n: number) => waitFor(() => expect(projections()).toBe(n));

// The viewport re-loads (and disposes) its renderer when `loadRenderer` changes identity, so each
// renderer gets one stable loader.
const loaders = new WeakMap<RustRenderer, () => Promise<RustRenderer>>();
function loaderFor(renderer: RustRenderer) {
  let loader = loaders.get(renderer);
  if (!loader) {
    loader = async () => renderer;
    loaders.set(renderer, loader);
  }
  return loader;
}

function viewport(document: Document, pageId: string, renderer: RustRenderer) {
  return (
    <CanvasViewport
      document={document}
      pageId={pageId}
      tool="select"
      onToolChange={() => undefined}
      selection={[]}
      onSelectionChange={() => undefined}
      onCommand={() => {
        throw new Error("no command expected");
      }}
      loadRenderer={loaderFor(renderer)}
    />
  );
}

/** The page the viewport hands to the engine: just the active page, as CanvasViewport derives it. */
function renderDocumentOf(document: Document, pageId: string): Document {
  const page = document.manifest.pages.find((p) => p.id.value === pageId)!;
  return document.manifest.pages.length <= 1 ? document : { ...document, manifest: { ...document.manifest, pages: [page] } };
}

/** The part of the page the viewport drew, as the engine takes it. */
function shownRegion(): RenderRegion {
  const region = engineRegion(probe().renderWindow!);
  expect([drawn.at(-1)!.width, drawn.at(-1)!.height]).toEqual([region.width, region.height]);
  return region;
}

/** What a brand-new session draws for that part of the page. */
async function fresh(document: Document, pageId: string, region: RenderRegion) {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    return renderer.projectFrame!(renderDocumentOf(document, pageId), 1440, 810, { profile: "shapes", region }).rgba.slice();
  } finally {
    renderer.dispose();
  }
}

function expectSame(actual: Uint8ClampedArray, expected: Uint8Array) {
  expect(actual.length).toBe(expected.length);
  let first = -1;
  for (let i = 0; i < actual.length; i += 1) {
    if (actual[i] !== expected[i]) {
      first = i >> 2;
      break;
    }
  }
  expect(first, `first differing pixel index ${first}`).toBe(-1);
}

function move(store: DocumentStore, nodeId: string, pageIndex: number, patch: Partial<Node["geometry"]>): Document {
  const node = store.getDocument().manifest.pages[pageIndex]!.nodes.find((n) => n.id.value === nodeId)!;
  const result = store.applyBatch({
    expected_revision: store.getDocument().manifest.revision,
    operations: [{ kind: "UpdateNode", id: node.id, patch: { geometry: { ...node.geometry, ...patch } } }],
  });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return store.getDocument();
}

withWasm("D07 canvas viewport projects through a persistent session", () => {
  it("edits go through patchFrame: no full re-open, no projectShapes, pixels equal a fresh render", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    expect(counted.calls).toMatchObject({ projectShapes: 0, projectFrameWire: 1, patchFrame: 0 });
    const size = shownRegion();
    expectSame(drawn[0]!.data, await fresh(store.getDocument(), "page-1", size));

    let doc = store.getDocument();
    for (const [index, patch] of [{ x: 33.4, y: 41.7 }, { x: 300, y: 200 }, { x: 5, y: 5 }].entries()) {
      doc = move(store, "a", 0, patch);
      rerender(viewport(doc, "page-1", counted.renderer));
      await projected(index + 2);
      expectSame(drawn.at(-1)!.data, await fresh(doc, "page-1", size));
    }
    expect(counted.calls).toMatchObject({ projectShapes: 0, projectFrame: 0, projectFrameWire: 1, patchFrame: 3 });
    expect(probe().render).toMatchObject({ patches: 3, reopens: 1 });
    expect(probe().render.last).toMatchObject({ mode: "patch", fullRedraw: false });
  }, 120_000);

  it("a patch repaints only its dirty rectangle, and the canvas still equals a fresh render", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    expect(partialPuts).toEqual([]); // the first frame is a whole-bitmap put
    const doc = move(store, "a", 0, { x: 300, y: 200 });
    rerender(viewport(doc, "page-1", counted.renderer));
    await projected(2);
    expect(partialPuts.length).toBeGreaterThan(0);
    for (const [, , w, h] of partialPuts) expect(w! * h!).toBeLessThan((size.width * size.height) / 4);
    expectSame(drawn.at(-1)!.data, await fresh(doc, "page-1", size));
  }, 120_000);

  it("undo and redo go through patchFrame too", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    const original = drawn[0]!.data;

    rerender(viewport(move(store, "b", 0, { x: 400, y: 300 }), "page-1", counted.renderer));
    await projected(2);

    expect(store.undo().ok).toBe(true);
    rerender(viewport(store.getDocument(), "page-1", counted.renderer));
    await projected(3);
    expectSame(drawn.at(-1)!.data, new Uint8Array(original.buffer, original.byteOffset, original.length));

    expect(store.redo().ok).toBe(true);
    rerender(viewport(store.getDocument(), "page-1", counted.renderer));
    await projected(4);
    expectSame(drawn.at(-1)!.data, await fresh(store.getDocument(), "page-1", size));

    expect(counted.calls).toMatchObject({ projectShapes: 0, projectFrameWire: 1, patchFrame: 3 });
  }, 120_000);

  it("a page switch re-opens the session, and says why", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const doc = makeDocument();
    const { rerender } = render(viewport(doc, "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    rerender(viewport(doc, "page-2", counted.renderer));
    await projected(2);
    expect(counted.calls).toMatchObject({ projectFrameWire: 2, patchFrame: 0 });
    expect(probe().render.last).toMatchObject({ mode: "full", reason: "context", detail: "page switch" });
    expectSame(drawn.at(-1)!.data, await fresh(doc, "page-2", size));
  }, 120_000);

  it("a document switch re-opens the session, and says why", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const { rerender } = render(viewport(makeDocument("doc-one"), "page-1", counted.renderer));
    await firstFrame();
    const other = makeDocument("doc-two");
    rerender(viewport(other, "page-1", counted.renderer));
    await projected(2);
    expect(counted.calls).toMatchObject({ projectFrameWire: 2, patchFrame: 0 });
    expect(probe().render.last).toMatchObject({ mode: "full", reason: "context", detail: "document switch" });
  }, 120_000);

  // K07: the scene key is the document identity, no longer its serialization. An import or a
  // remote document can carry the same document id and the same revision number as the local one
  // with other content; the canvas must still draw the new content, never the old frame.
  it("an imported document with the same id and revision but other content is never shown as the old frame", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const local = makeDocument();
    const { rerender } = render(viewport(local, "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    const imported: Document = {
      ...local,
      manifest: {
        ...local.manifest,
        pages: [
          { ...local.manifest.pages[0]!, nodes: pageNodes(300), ordered_root_ids: pageNodes(300).map((n) => n.id) },
          local.manifest.pages[1]!,
        ],
      },
    };
    expect(imported.manifest.revision).toBe(local.manifest.revision);
    rerender(viewport(imported, "page-1", counted.renderer));
    await projected(2);
    expectSame(drawn.at(-1)!.data, await fresh(imported, "page-1", size));
    expect(probe().nodes!.find((n) => n.id === "a")!.x).toBe(320);
  }, 120_000);

  it("a remote revision (higher number, other content) draws the remote content", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    rerender(viewport(move(store, "a", 0, { x: 40 }), "page-1", counted.renderer));
    await projected(2);
    const remoteStore = new DocumentStore({ document: makeDocument() });
    move(remoteStore, "b", 0, { x: 400 });
    move(remoteStore, "b", 0, { y: 300 });
    const remote = move(remoteStore, "a", 0, { x: 222 });
    expect(remote.manifest.revision).toBeGreaterThan(store.getDocument().manifest.revision);
    rerender(viewport(remote, "page-1", counted.renderer));
    await projected(3);
    expectSame(drawn.at(-1)!.data, await fresh(remote, "page-1", size));
    expect(probe().nodes!.find((n) => n.id === "b")!.x).toBe(400);
    expect(probe().nodes!.find((n) => n.id === "a")!.x).toBe(222);
  }, 120_000);

  it("importing a different document over the open one re-opens the session (full) and draws it", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const { rerender } = render(viewport(makeDocument("doc-one"), "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    const importedStore = new DocumentStore({ document: makeDocument("doc-imported") });
    const imported = move(importedStore, "b", 0, { x: 333 });
    rerender(viewport(imported, "page-1", counted.renderer));
    await projected(2);
    expect(probe().render.last).toMatchObject({ mode: "full", reason: "context", detail: "document switch" });
    expectSame(drawn.at(-1)!.data, await fresh(imported, "page-1", size));
  }, 120_000);

  it("a node added to the page is structural: full re-open, correct pixels", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    const added = store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "CreateNode", node: rect("extra", 300, 300, 40, 40, [10, 10, 10]), page_id: parseId("page-1") }],
    });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    rerender(viewport(store.getDocument(), "page-1", counted.renderer));
    await projected(2);
    expect(counted.calls).toMatchObject({ projectFrameWire: 2, patchFrame: 0 });
    expect(probe().render.last).toMatchObject({ mode: "full", reason: "structural" });
    expectSame(drawn.at(-1)!.data, await fresh(store.getDocument(), "page-1", size));
  }, 120_000);

  it("a patch the engine rejects falls back to a full re-open and draws the right frame", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    const size = shownRegion();
    counted.failNextPatch = { message: "REVISION_MISMATCH: session at revision 9 but patch base is 1" };
    const doc = move(store, "a", 0, { x: 222, y: 111 });
    rerender(viewport(doc, "page-1", counted.renderer));
    await projected(2);
    expect(counted.calls).toMatchObject({ projectFrameWire: 2, patchFrame: 1, projectShapes: 0 });
    expect(probe().render.last).toMatchObject({ mode: "full", reason: "patch-rejected" });
    expect(probe().render.last?.detail).toContain("REVISION_MISMATCH");
    expectSame(drawn.at(-1)!.data, await fresh(doc, "page-1", size));
    expect(screen.queryByRole("alert")).toBeNull();
  }, 120_000);

  it("when the full re-open fails too, no stale frame is drawn: the canvas is cleared and an error shown", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    counted.failNextPatch = { message: "UNSUPPORTED_PATCH_FIELD: forced" };
    counted.failOpens = { message: "renderer ran out of memory" };
    clearRect.mockClear();
    const putsBefore = drawn.length;
    const doc = move(store, "a", 0, { x: 222, y: 111 });
    rerender(viewport(doc, "page-1", counted.renderer));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("renderer ran out of memory"));
    expect(drawn.length).toBe(putsBefore); // nothing was drawn for the edited document, and the old frame was not redrawn
    expect(clearRect).toHaveBeenCalled();
    // The session recovers on the next edit.
    counted.failOpens = null;
    const next = move(store, "a", 0, { x: 5, y: 5 });
    rerender(viewport(next, "page-1", counted.renderer));
    await projected(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expectSame(drawn.at(-1)!.data, await fresh(next, "page-1", shownRegion()));
  }, 120_000);

  it("the engine's hit test and the viewport's scene boxes follow the patched session", async () => {
    mockCanvas();
    const counted = await countedRenderer();
    const store = new DocumentStore({ document: makeDocument() });
    const { rerender } = render(viewport(store.getDocument(), "page-1", counted.renderer));
    await firstFrame();
    expect(counted.renderer.hitTest(60, 40)).toBe("a");
    rerender(viewport(move(store, "a", 0, { x: 400, y: 300 }), "page-1", counted.renderer));
    await projected(2);
    expect(counted.calls.patchFrame).toBe(1);
    // Where "a" used to be is background now; where it moved to answers "a".
    expect(counted.renderer.hitTest(60, 40)).toBe("bg");
    expect(counted.renderer.hitTest(440, 325)).toBe("a");
    const a = probe().nodes!.find((n) => n.id === "a")!;
    expect([a.x, a.y, a.width, a.height]).toEqual([400, 300, 80, 50]);
  }, 120_000);
});
