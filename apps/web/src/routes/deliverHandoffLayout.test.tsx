// Deliver audits with the engine's layout: texts authored on one spot but laid out apart do not overlap.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { Deliver } from "./Deliver";

const engine = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../canvas/wasmArtifact.ts", async (original) => ({ ...(await original<object>()), loadCanvasRenderer: engine.load }));

const node = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const text = { text: { characters: "Hello", font_size: 14, font_id: "inter-regular-4.0" } };
const doc: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T", created_at: "0", updated_at: "0",
    active_branch: null, revision: 1,
    pages: [{
      id: parseId("page"), name: "P", ordered_root_ids: [parseId("root")],
      nodes: [
        node("root", "frame", null, { children: [parseId("one"), parseId("two")], geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 } }),
        node("one", "text", "root", text),
        node("two", "text", "root", text),
      ],
    }],
  },
  tokens: [],
  components: [],
};

function show() {
  const project = {
    opened: { projectId: "proj" },
    commands: new DocumentStore({ document: structuredClone(doc), defaultActor: createOwnerActor("owner-1") }),
    session: { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }), listAssets: async () => ({ ok: true, value: { assets: [], rejected: [] } }) },
  } as unknown as LocalProject;
  render(<LocalProjectContext.Provider value={project}><Deliver /></LocalProjectContext.Provider>);
}

afterEach(cleanup);

describe("Deliver handoff report", () => {
  it("takes the overlap finding from the engine's boxes, and from authored ones only without an engine", async () => {
    const boxes = [["root", 0], ["one", 0], ["two", 60]].map(([id, y]) => ({ id, x: 0, y, width: 200, height: 40 }));
    engine.load.mockImplementation(async () => ({ projectShapes: () => ({ nodes: boxes }), dispose: () => {} }) as unknown as RustRenderer);
    show();
    await waitFor(() => expect(screen.getByTestId("export-files")).toBeTruthy());
    expect(document.querySelector('[data-rule="TEXT_OVERLAP"]')).toBeNull();
    cleanup();
    engine.load.mockRejectedValue(new Error("no wasm"));
    show();
    await waitFor(() => expect(screen.getByTestId("diagnostics-list").querySelector('[data-rule="TEXT_OVERLAP"]')).not.toBeNull());
  });
});
