// X.03 — version links and switching, without a browser. Encoding itself is proven in
// assetVersions.browser.test.ts with the real encoder.
import { describe, expect, it } from "vitest";
import { createOwnerActor, DocumentStore, FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import {
  drawnAtNaturalSize,
  jpegOrientation,
  parentOfSource,
  switchVersion,
  versionFamily,
  versionSource,
} from "./assetVersions.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

const layer = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "image", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...extra,
});
const fill = (assetRef: string, scale?: "crop" | "fit") => ({
  fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image" as const, asset_ref: assetRef, status: "ok" as const, ...(scale ? { scale_mode: scale } : {}) } }],
});

function documentWith(nodes: Node[], components: Document["components"] = []): Document {
  const iso = "2026-12-22T00:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "v", created_at: iso, updated_at: iso,
      pages: [{ id: parseId("page"), name: "Page", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components,
  };
}

const card = (): Document["components"][number] => ({
  id: parseId("card"), name: "Card", root_node_id: parseId("card-root"),
  nodes: [layer("card-root", { kind: "frame", children: [parseId("box"), parseId("pic")] }), layer("box", { kind: "rect", parent_id: parseId("card-root") }), layer("pic", { kind: "image", parent_id: parseId("card-root") })],
  overrides_whitelist: ["box.paint", "pic.paint"],
});

describe("asset versions", () => {
  it("links a copy to its parent in the provenance field and keeps the parent's own source", () => {
    const first = versionSource(A, "LayoutHero kit");
    expect(parentOfSource(first)).toBe(A);
    expect(first).toContain("LayoutHero kit");
    // A copy of a copy points at its own parent and does not nest the markers.
    expect(versionSource(B, first)).toBe(`derived-from:sha256:${B} | LayoutHero kit`);
    expect(versionSource(A, "x".repeat(600)).length).toBeLessThanOrEqual(500);
    expect(parentOfSource("Photo by someone")).toBeNull();
  });

  it("groups a picture with everything made from it, original first", () => {
    const assets = [
      { sha256: C, source: versionSource(B, versionSource(A, null)) },
      { sha256: B, source: versionSource(A, null) },
      { sha256: A, source: undefined },
      { sha256: "d".repeat(64), source: undefined },
    ];
    expect(versionFamily(assets, C).map((entry) => entry.sha256)).toEqual([A, B, C]);
    // The original was removed: the copies of it stay one family.
    expect(versionFamily(assets.filter((entry) => entry.sha256 !== A), B).map((entry) => entry.sha256)).toEqual([B, C]);
  });

  it("switches layer and fill references in one undoable batch and leaves locked layers alone", () => {
    const document = documentWith([layer("plain", { asset_ref: A }), layer("filled", { kind: "rect", surface: fill(A) }), layer("locked", { asset_ref: A, locked: true }), layer("other", { asset_ref: C })]);
    const change = switchVersion(document, new Set([A]), B);
    expect(change).toMatchObject({ changed: 2, kept: 1 });
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("o") });
    expect(store.applyBatch({ expected_revision: 1, operations: change.operations, actor: createOwnerActor("o") })).toMatchObject({ ok: true });
    const refs = () => store.getDocument().manifest.pages[0]!.nodes.map((n) => n.asset_ref ?? (n.surface?.fills?.[0]?.paint as { asset_ref?: string }).asset_ref);
    expect(refs()).toEqual([B, B, A, C]);
    expect(store.undo({ expected_revision: store.getRevision() })).toMatchObject({ ok: true });
    expect(refs()).toEqual([A, A, A, C]);
  });

  it("reaches a picture an instance's values hold when switching versions", () => {
    const fills = fill(A, "crop").fills;
    const document = documentWith([
      layer("inst", { kind: "instance", component_ref: parseId("card"), overrides: { "box.surface.fills": fills, "pic.asset_ref": A } }),
    ], [card()]);
    expect(drawnAtNaturalSize(document, new Set([A]))).toBe(true);
    const change = switchVersion(document, new Set([A]), B);
    expect(change.changed).toBe(1);
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("o") });
    expect(store.applyBatch({ expected_revision: 1, operations: change.operations, actor: createOwnerActor("o") })).toMatchObject({ ok: true });
    const overrides = store.getDocument().manifest.pages[0]!.nodes[0]!.overrides;
    expect(overrides["pic.asset_ref"]).toBe(B);
    expect((overrides["box.surface.fills"] as { paint: { asset_ref: string } }[])[0]!.paint.asset_ref).toBe(B);
  });

  it("knows when a layer depends on the pixel size", () => {
    expect(drawnAtNaturalSize(documentWith([layer("r", { surface: fill(A, "crop") })]), new Set([A]))).toBe(true);
    expect(drawnAtNaturalSize(documentWith([layer("r", { surface: fill(A, "fit") })]), new Set([A]))).toBe(false);
    expect(drawnAtNaturalSize(documentWith([layer("r", { surface: fill(C, "crop") })]), new Set([A]))).toBe(false);
  });

  it("treats the picture of a stroke like the picture of a fill", () => {
    const stroke = (assetRef: string, scale?: "crop" | "fit") => ({
      strokes: [{ id: "s", visible: true, color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 4, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], paint: { kind: "image" as const, asset_ref: assetRef, status: "ok" as const, ...(scale ? { scale_mode: scale } : {}) } }],
    });
    const document = documentWith([layer("edged", { kind: "rect", surface: stroke(A) })]);
    const change = switchVersion(document, new Set([A]), B);
    expect(change).toMatchObject({ changed: 1, kept: 0 });
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("o") });
    expect(store.applyBatch({ expected_revision: 1, operations: change.operations, actor: createOwnerActor("o") })).toMatchObject({ ok: true });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.surface?.strokes?.[0]?.paint).toMatchObject({ asset_ref: B });
    expect(drawnAtNaturalSize(documentWith([layer("r", { surface: stroke(A, "crop") })]), new Set([A]))).toBe(true);
    expect(drawnAtNaturalSize(documentWith([layer("r", { surface: stroke(A, "fit") })]), new Set([A]))).toBe(false);
  });

  it("reads the rotation stored in a JPEG's metadata", () => {
    const exif = (orientation: number) =>
      new Uint8Array([
        0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
        0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF header, IFD0 at 8
        0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0xff, 0xd9,
      ]);
    expect(jpegOrientation(exif(6))).toBe(6);
    expect(jpegOrientation(exif(1))).toBe(1);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
  });
});
