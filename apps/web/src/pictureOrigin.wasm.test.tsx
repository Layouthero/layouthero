/**
 * A frame that stands left of or above the corner of the page is whole in every picture of the page: a proposal,
 * Review, Deliver and Explore and the card of a project. The engine is the real one.
 */
import fs from "node:fs";
import path from "node:path";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import type { LocalProject } from "./components/LocalProjectContext.ts";
import { renderDocumentPreview, useDirectionPreviews } from "./ai/explorePreview.ts";
import { usePagePicture } from "./components/PagePicture.tsx";
import { projectThumbnailKey, useProjectThumbnails, type ProjectThumbnailSummary } from "./projects/useProjectThumbnails.ts";

const wasm = path.resolve(import.meta.dirname, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
vi.mock("./canvas/wasmArtifact.ts", async (original) => {
  const actual = await original<typeof import("./canvas/wasmArtifact.ts")>();
  return { ...actual, loadCanvasRenderer: () => actual.openCanvasRenderer(new Uint8Array(fs.readFileSync(wasm))) };
});
const { loadCanvasRenderer: engine } = await import("./canvas/wasmArtifact.ts");

const layer = (id: string, x: number, y: number, extra: Partial<Node> = {}): Node =>
  ({
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x, y, width: 64, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 200, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...extra,
  }) as unknown as Node;
const design = (...nodes: Node[]): Document =>
  ({
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((node) => !node.parent_id).map((node) => node.id) }],
    },
    tokens: [], components: [],
  }) as unknown as Document;
const box = (x: number, y: number) => expect.objectContaining({ x, y, width: 64, height: 48 });

describe("a frame left of and above the corner of the page", () => {
  it("is whole in a preview, and its layers stay in their places", async () => {
    const document = design(layer("a", -30, -20, { children: [parseId("in")] }), layer("in", 5, 6, { parent_id: parseId("a"), geometry: { x: 5, y: 6, width: 10, height: 10, rotation: 0 } }));
    const kept = structuredClone(document);
    const state = await renderDocumentPreview(await engine(), document, "page");
    expect(state).toMatchObject({ status: "ready", width: 64, height: 48 });
    if (state.status !== "ready") return;
    expect(state.boxes!.get("a")).toEqual(box(0, 0));
    expect(state.boxes!.get("in")).toEqual(expect.objectContaining({ x: 5, y: 6 }));
    expect(document).toEqual(kept);
  });

  it("does not move the other picture of a pair against it", async () => {
    const items = [
      { key: "before", document: design(layer("a", 10, 0)) },
      { key: "after", document: design(layer("a", 10, 0), layer("b", -70.5, 0)) },
    ];
    const { result } = renderHook(() => useDirectionPreviews(items, "page", { loadRenderer: engine }));
    await waitFor(() => expect(Object.values(result.current).map((state) => state.status)).toEqual(["ready", "ready"]), { timeout: 20_000 });
    const at = (key: string) => { const state = result.current[key]!; return state.status === "ready" ? state.boxes!.get("a") : undefined; };
    expect(at("before")).toEqual(box(81, 0));
    expect(at("after")).toEqual(box(81, 0));
  });

  it("is whole in Review, Deliver and Explore", async () => {
    const project = { session: { listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) } } as unknown as LocalProject;
    const document = design(layer("a", -30, -20), layer("b", 60, 0));
    const { result } = renderHook(() => usePagePicture(project, document, "page", engine));
    await waitFor(() => expect(result.current.picture).toMatchObject({ width: 154, height: 68 }), { timeout: 20_000 });
    expect(result.current.picture!.boxes.get("a")).toEqual(box(0, 0));
    expect(result.current.picture!.boxes.get("b")).toEqual(box(90, 20));
  });

  it("is whole on the card of a project without a frame", async () => {
    const listed = { projectId: "proj", documentId: "doc", title: "Shop", documentRevision: 1, revision: 1 };
    const document = design(layer("a", -30, -20, { kind: "rect" }));
    const summary = listed as unknown as ProjectThumbnailSummary;
    const summaries = [summary];
    const repository = { open: async () => ({ ok: true as const, value: { ...listed, document } }) };
    const { result } = renderHook(() => useProjectThumbnails({ repository, summaries, loadRenderer: engine }));
    await waitFor(() => expect(result.current[projectThumbnailKey(summary)]).toMatchObject({ status: "ready", width: 64, height: 48 }), { timeout: 20_000 });
  });

  it("a hidden layer out there takes no space", async () => {
    const state = await renderDocumentPreview(await engine(), design(layer("a", 0, 0), layer("b", -500, 0, { visible: false })), "page");
    expect(state).toMatchObject({ status: "ready", width: 64, height: 48 });
  });
});
