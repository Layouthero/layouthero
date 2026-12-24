// document.quality_reviews reaches the Rust engine inside the wire JSON; the engine must ignore it
// (rendering never depends on a review mark) instead of rejecting the document.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Document, type Node } from "@layouthero/core";
import { openRustRenderer } from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(here, "../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts

const root: Node = {
  id: { value: "root" },
  kind: "frame",
  name: "root",
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [10_000, 10_000],
  paint: { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
};

function doc(withReviews: boolean): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: { value: "doc-1" },
      project_id: { value: "proj-1" },
      title: "qr",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pages: [{ id: { value: "page-1" }, name: "Page 1", nodes: [root], ordered_root_ids: [{ value: "root" }] }],
      active_branch: null,
      revision: 2,
    },
    tokens: [],
    components: [],
    ...(withReviews
      ? {
          quality_reviews: [
            { rule: "CONTRAST_MANUAL_REVIEW", node_id: { value: "root" }, fingerprint: "fp", actor: "local-owner", at: "2026-12-21T10:00:00.000Z" },
          ],
        }
      : {}),
  };
}

withWasm("quality_reviews and the Rust engine", () => {
  it("projects a document with marks exactly like the same document without them", async () => {
    // Separate sessions: a second project() on one session reports `painted` for the delta only.
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    const a = await openRustRenderer(bytes);
    const b = await openRustRenderer(bytes);
    try {
      const plain = a.project(doc(false), 100, 100);
      const marked = b.project(doc(true), 100, 100);
      expect(plain.nodes[0]?.painted).toBe(true);
      expect(marked.nodes).toEqual(plain.nodes);
      expect(marked.layoutContentHash).toBe(plain.layoutContentHash);
    } finally {
      a.dispose();
      b.dispose();
    }
  });
});
