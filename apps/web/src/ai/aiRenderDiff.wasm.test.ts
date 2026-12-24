/**
 * @vitest-environment node
 *
 * M3-05.01 with the real WASM renderer: the proposed document renders to other pixels than the base.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { renderDocumentPreview } from "./explorePreview.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

const base: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")],
      nodes: [{
        id: parseId("frame-1"), kind: "frame", name: "F", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 64, height: 48, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
        asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
  },
  tokens: [],
  components: [],
};

describe("proposal preview pixels", () => {
  it("draws the base and the proposed document differently at the same size", async () => {
    const preview = new ProposalEngine().previewOperations(base, [
      { kind: "SetStyle", id: parseId("frame-1"), paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 } },
    ]);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const before = await renderDocumentPreview(renderer, base, "page-1");
      const after = await renderDocumentPreview(renderer, preview.value.document, "page-1");
      expect(before.status).toBe("ready");
      expect(after.status).toBe("ready");
      if (before.status !== "ready" || after.status !== "ready") return;
      expect([after.width, after.height]).toEqual([before.width, before.height]);
      expect(after.src).not.toBe(before.src);
    } finally {
      renderer.dispose();
    }
  });
});
