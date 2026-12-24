// C3-03 gate tests — proposal diff + approve/rollback.
// Covers exact affected pages/frames, isolated visual before/after diff,
// apply-once, reject/revoke/stale/replay with no snapshot change, and human recovery.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  FORMAT_VERSION,
  parseId,
  type Document,
  type Node,
  type Operation,
  type Page,
} from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import { ProposalEngine } from "./index";
import type { TaskContext } from "@layouthero/task-composer";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const wasmPath = path.join(repo, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
// Committed C3-03 evidence is regenerated only on request (C3_03_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C3_03_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C3-03")
    : path.join(os.tmpdir(), "layouthero-c3-03");

const ctx: TaskContext = {
  brief: "C3-03: update page-1 heading and CTA paint",
  selectedFrameIds: ["frame-a"],
  selectedTokenIds: [],
  assetIds: [],
  revision: "rev-1",
  previewSizeEstimate: 60,
};

function makeNode(
  idValue: string,
  geometry: Node["geometry"],
  overrides: Partial<Node> = {},
): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "solid", r: 100, g: 100, b: 100, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(): Document {
  const pageA: Page = {
    id: parseId("page-1"),
    name: "Page A",
    nodes: [
      makeNode(
        "frame-a",
        { x: 0, y: 0, width: 390, height: 219, rotation: 0 },
        {
          kind: "frame",
          paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
          children: [parseId("heading-a"), parseId("cta-a")],
        },
      ),
      makeNode(
        "heading-a",
        { x: 20, y: 20, width: 200, height: 40, rotation: 0 },
        {
          parent_id: parseId("frame-a"),
          paint: { kind: "solid", r: 30, g: 41, b: 59, a: 255 },
          text: {
            characters: "Original heading",
            font_id: "inter-regular-4.0",
            font_size: 24,
            line_height: 32,
            align: "left",
          },
        },
      ),
      makeNode(
        "cta-a",
        { x: 20, y: 140, width: 120, height: 40, rotation: 0 },
        {
          parent_id: parseId("frame-a"),
          paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
        },
      ),
    ],
    ordered_root_ids: [parseId("frame-a")],
  };
  const pageB: Page = {
    id: parseId("page-2"),
    name: "Page B",
    nodes: [
      makeNode(
        "frame-b",
        { x: 0, y: 0, width: 390, height: 219, rotation: 0 },
        {
          kind: "frame",
          paint: { kind: "solid", r: 240, g: 240, b: 250, a: 255 },
          children: [parseId("heading-b")],
        },
      ),
      makeNode(
        "heading-b",
        { x: 20, y: 20, width: 200, height: 40, rotation: 0 },
        {
          parent_id: parseId("frame-b"),
          paint: { kind: "solid", r: 30, g: 41, b: 59, a: 255 },
        },
      ),
    ],
    ordered_root_ids: [parseId("frame-b")],
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-c3-03"),
      project_id: parseId("proj-c3-03"),
      title: "C3-03 Proposal Gate",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [pageA, pageB],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function contentHash(doc: Document): string {
  return crypto
    .createHash("sha256")
    .update(canonicalJson({ pages: doc.manifest.pages, tokens: doc.tokens, components: doc.components }))
    .digest("hex");
}

describe("C3-03 proposal diff + approve/rollback gate", () => {
  it("reports exact affected pages/frames and visual before/after without mutation", async () => {
    const base = makeDoc();
    const store = new DocumentStore({ document: structuredClone(base), defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const ops: Operation[] = [
      { kind: "SetStyle", id: parseId("frame-a"), paint: { kind: "solid", r: 226, g: 232, b: 240, a: 255 } },
      { kind: "SetStyle", id: parseId("heading-a"), paint: { kind: "solid", r: 220, g: 30, b: 30, a: 255 } },
      { kind: "SetStyle", id: parseId("cta-a"), paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 } },
    ];

    const preview = engine.previewOperations(base, ops);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error.message);
    expect(preview.value.diff.affected_page_ids.map((id) => id.value)).toEqual(["page-1"]);
    expect(preview.value.diff.affected_frame_ids.map((id) => id.value)).toEqual(["frame-a"]);
    expect(preview.value.diff.modified_ids.map((id) => id.value).sort()).toEqual([
      "cta-a",
      "frame-a",
      "heading-a",
    ]);
    expect(canonicalJson(base)).toBe(canonicalJson(makeDoc()));
    expect(store.getRevision()).toBe(1);
    expect(contentHash(store.getDocument())).toBe(contentHash(base));

    const created = engine.createProposal(base, ops, ctx, "prop-c3-03");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.error.message);
    expect(created.value.diff.affected_frame_ids.map((id) => id.value)).toEqual(["frame-a"]);
    expect(contentHash(store.getDocument())).toBe(contentHash(base));

    // Visual diff through the real Rust/WASM renderer (shapes profile).
    const wasm = fs.readFileSync(wasmPath);
    const renderer = await openRustRenderer(new Uint8Array(wasm));
    try {
      const pageView = (doc: Document): Document => ({
        ...doc,
        manifest: { ...doc.manifest, pages: [doc.manifest.pages[0]!] },
      });
      const before = renderer.projectShapes(pageView(base), 390, 219);
      const after = renderer.projectShapes(pageView(preview.value.document), 390, 219);
      expect(before.diagnostics).toEqual([]);
      expect(before.nodes.some((node) => node.painted)).toBe(true);
      let changedPixels = 0;
      for (let i = 0; i < before.rgba.length; i += 4) {
        if (
          before.rgba[i] !== after.rgba[i] ||
          before.rgba[i + 1] !== after.rgba[i + 1] ||
          before.rgba[i + 2] !== after.rgba[i + 2] ||
          before.rgba[i + 3] !== after.rgba[i + 3]
        ) {
          changedPixels += 1;
        }
      }
      expect(changedPixels).toBeGreaterThan(0);
      const beforeHash = crypto.createHash("sha256").update(before.rgba).digest("hex");
      const afterHash = crypto.createHash("sha256").update(after.rgba).digest("hex");
      expect(beforeHash).not.toBe(afterHash);

      fs.mkdirSync(evidenceDir, { recursive: true });
      fs.writeFileSync(path.join(evidenceDir, "before.png"), before.png);
      fs.writeFileSync(path.join(evidenceDir, "after.png"), after.png);
      fs.writeFileSync(
        path.join(evidenceDir, "visual-diff.json"),
        `${JSON.stringify(
          {
            schema: "layouthero-c3-03-visual-v1",
            width: 390,
            height: 219,
            profile: "shapes",
            renderer: "target/wasm32-unknown-unknown/release/lh_adapter.wasm",
            beforeRgbaSha256: beforeHash,
            afterRgbaSha256: afterHash,
            changedPixels,
            totalPixels: 390 * 219,
            affectedPages: ["page-1"],
            affectedFrames: ["frame-a"],
          },
          null,
          2,
        )}\n`,
      );
    } finally {
      renderer.dispose();
    }
  });

  it("applies once; reject/revoke/stale/replay keep snapshot unchanged; undo recovers", () => {
    const base = makeDoc();
    const store = new DocumentStore({ document: structuredClone(base), defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const op: Operation = {
      kind: "SetStyle",
      id: parseId("heading-a"),
      paint: { kind: "solid", r: 220, g: 30, b: 30, a: 255 },
    };

    // Apply once.
    const p1 = engine.createProposal(store.getDocument(), [op], ctx, "prop-apply");
    expect(p1.ok).toBe(true);
    if (!p1.ok) throw new Error(p1.error.message);
    const applied = engine.applyProposal(store, "prop-apply", "owner-1");
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.error.message);
    expect(applied.value.revision).toBe(2);
    const appliedHash = contentHash(store.getDocument());

    // Replay of already applied proposal: no revision/snapshot change.
    const replay = engine.applyProposal(store, "prop-apply", "owner-1");
    expect(replay.ok).toBe(false);
    if (!replay.ok) expect(replay.error.code).toBe("PROPOSAL_ALREADY_APPLIED");
    expect(store.getRevision()).toBe(2);
    expect(contentHash(store.getDocument())).toBe(appliedHash);

    // Reject: no snapshot change.
    const pReject = engine.createProposal(store.getDocument(), [op], ctx, "prop-reject");
    expect(pReject.ok).toBe(true);
    if (!pReject.ok) throw new Error(pReject.error.message);
    const rejected = engine.rejectProposal("prop-reject");
    expect(rejected.ok).toBe(true);
    expect(store.getRevision()).toBe(2);
    expect(contentHash(store.getDocument())).toBe(appliedHash);
    const applyRejected = engine.applyProposal(store, "prop-reject", "owner-1");
    expect(applyRejected.ok).toBe(false);
    if (!applyRejected.ok) expect(applyRejected.error.code).toBe("PROPOSAL_NOT_DRAFT");
    expect(store.getRevision()).toBe(2);

    // Revoke: no snapshot change.
    const pRevoke = engine.createProposal(store.getDocument(), [op], ctx, "prop-revoke");
    expect(pRevoke.ok).toBe(true);
    if (!pRevoke.ok) throw new Error(pRevoke.error.message);
    const revoked = engine.revokeProposal("prop-revoke");
    expect(revoked.ok).toBe(true);
    if (revoked.ok) expect(revoked.value.status).toBe("revoked");
    expect(store.getRevision()).toBe(2);
    expect(contentHash(store.getDocument())).toBe(appliedHash);
    const applyRevoked = engine.applyProposal(store, "prop-revoke", "owner-1");
    expect(applyRevoked.ok).toBe(false);
    if (!applyRevoked.ok) expect(applyRevoked.error.code).toBe("PROPOSAL_NOT_DRAFT");

    // Stale: manual edit before apply -> conflict, no snapshot change.
    const pStale = engine.createProposal(store.getDocument(), [op], ctx, "prop-stale");
    expect(pStale.ok).toBe(true);
    if (!pStale.ok) throw new Error(pStale.error.message);
    const manual = store.applyBatch({
      expected_revision: 2,
      operations: [{ kind: "SetStyle", id: parseId("cta-a"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(manual.ok).toBe(true);
    expect(store.getRevision()).toBe(3);
    const staleHash = contentHash(store.getDocument());
    const stale = engine.applyProposal(store, "prop-stale", "owner-1");
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe("STALE_CONFLICT");
      if ("expected_revision" in stale.error) {
        expect(stale.error.expected_revision).toBe(2);
        expect(stale.error.current_revision).toBe(3);
      }
    }
    expect(store.getRevision()).toBe(3);
    expect(contentHash(store.getDocument())).toBe(staleHash);

    // Human recovery on a clean store: undo applied proposal restores base content,
    // then a fresh proposal can be built on the recovered revision.
    const recoveryStore = new DocumentStore({
      document: structuredClone(base),
      defaultActor: createOwnerActor("owner-1"),
    });
    const recoveryEngine = new ProposalEngine();
    const pRecover = recoveryEngine.createProposal(recoveryStore.getDocument(), [op], ctx, "prop-recover");
    expect(pRecover.ok).toBe(true);
    if (!pRecover.ok) throw new Error(pRecover.error.message);
    const applyRecover = recoveryEngine.applyProposal(recoveryStore, "prop-recover", "owner-1");
    expect(applyRecover.ok).toBe(true);
    const undoApplied = recoveryEngine.undoProposal(recoveryStore, "prop-recover");
    expect(undoApplied.ok).toBe(true);
    if (undoApplied.ok) expect(undoApplied.value.revision).toBe(3);
    expect(recoveryEngine.getProposal("prop-recover")?.status).toBe("superseded");
    const recovered = recoveryStore.getDocument();
    expect(contentHash(recovered)).toBe(contentHash(base));
    const pRecovered = recoveryEngine.createProposal(recoveryStore.getDocument(), [op], ctx, "prop-recovered");
    expect(pRecovered.ok).toBe(true);
    if (!pRecovered.ok) throw new Error(pRecovered.error.message);
    expect(pRecovered.value.base_revision).toBe(recoveryStore.getRevision());
  });
});
