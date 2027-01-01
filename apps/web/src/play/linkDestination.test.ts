import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { linkDestination } from "./linkDestination.ts";
import { documentOf, layer } from "../test/realDoc.ts";

/** Two pages: page-1 starts on "home", page-2 has no stored start frame. */
function site(): Document {
  const doc = documentOf("Site", [
    [
      layer("frame", "home", [0, 0, 360, 480], { rgb: [255, 255, 255] }),
      layer("text", "heading", [16, 8, 328, 40], { inside: "home" }),
      layer("rect", "button", [40, 300, 200, 60], { inside: "home" }),
      layer("rect", "secret", [40, 400, 200, 60], { inside: "home", semantic_role: "private" }),
      layer("frame", "second", [500, 0, 360, 480], { rgb: [20, 40, 200] }),
      layer("rect", "in-second", [40, 40, 100, 40], { inside: "second" }),
    ],
    [
      layer("frame", "landing", [0, 0, 360, 480], { rgb: [10, 160, 60] }),
      layer("frame", "hidden-first", [500, 0, 360, 480], { rgb: [210, 20, 30], visible: false }),
    ],
  ]);
  doc.manifest.pages[0]!.prototype = { links: [], start_frame_id: parseId("second") } as never;
  return doc;
}

describe("linkDestination", () => {
  it("an address stays an address", () => {
    expect(linkDestination(site(), "https://example.com/guide")).toEqual({ kind: "address", url: "https://example.com/guide" });
    expect(linkDestination(site(), "mailto:hi@example.com")).toEqual({ kind: "address", url: "mailto:hi@example.com" });
  });

  // The label says "go to page …", so it names the page, not the frame the page starts on.
  it("a page opens its stored start frame while it still exists", () => {
    expect(linkDestination(site(), "page:page-1")).toEqual({ kind: "frame", frameId: "second", targetNodeId: undefined, targetName: "Page 1" });
  });

  it("a page without a stored start frame opens its first visible top-level frame", () => {
    expect(linkDestination(site(), "page:page-2")).toEqual({ kind: "frame", frameId: "landing", targetNodeId: undefined, targetName: "Page 2" });
  });

  it("a deleted stored start frame falls back to the first visible top-level frame", () => {
    const doc = site();
    doc.manifest.pages[0]!.prototype = { links: [], start_frame_id: parseId("gone") } as never;
    expect(linkDestination(doc, "page:page-1")).toEqual({ kind: "frame", frameId: "home", targetNodeId: undefined, targetName: "Page 1" });
  });

  it("a hidden stored start frame gives way to a visible one", () => {
    const doc = site();
    doc.manifest.pages[1]!.prototype = { links: [], start_frame_id: parseId("hidden-first") } as never;
    expect(linkDestination(doc, "page:page-2")).toEqual({ kind: "frame", frameId: "landing", targetNodeId: undefined, targetName: "Page 2" });
  });

  it("a layer opens the top-level frame that holds it, with the layer's id", () => {
    expect(linkDestination(site(), "node:heading")).toEqual({ kind: "frame", frameId: "home", targetNodeId: "heading", targetName: "heading" });
    expect(linkDestination(site(), "node:in-second")).toEqual({ kind: "frame", frameId: "second", targetNodeId: "in-second", targetName: "in-second" });
    expect(linkDestination(site(), "node:home")).toEqual({ kind: "frame", frameId: "home", targetNodeId: "home", targetName: "home" });
  });

  it("a private layer still resolves: Play is the owner's own view", () => {
    expect(linkDestination(site(), "node:secret")).toEqual({ kind: "frame", frameId: "home", targetNodeId: "secret", targetName: "secret" });
  });

  it("a confidential layer resolves the same way", () => {
    const doc = documentOf("Site", [[
      layer("frame", "home", [0, 0, 360, 480]),
      layer("rect", "vault", [40, 40, 100, 60], { inside: "home", semantic_role: "confidential" }),
    ]]);
    expect(linkDestination(doc, "node:vault")).toMatchObject({ kind: "frame", frameId: "home", targetNodeId: "vault" });
  });

  it("a target that is gone is none", () => {
    expect(linkDestination(site(), "page:nope")).toMatchObject({ kind: "none" });
    expect(linkDestination(site(), "node:nope")).toMatchObject({ kind: "none" });
    expect(linkDestination(site(), "node:page-1")).toMatchObject({ kind: "none" });
  });

  it("a page without frames is none", () => {
    const doc = documentOf("Empty", [[layer("rect", "lonely", [0, 0, 10, 10])]]);
    expect(linkDestination(doc, "page:page-1")).toMatchObject({ kind: "none" });
  });

  it("a layer inside a hidden branch is none", () => {
    const doc = documentOf("Hidden", [[
      layer("frame", "home", [0, 0, 360, 480]),
      layer("group", "drawer", [10, 10, 200, 200], { inside: "home", visible: false }),
      layer("rect", "inside", [20, 20, 50, 50], { inside: "drawer" }),
    ]]);
    expect(linkDestination(doc, "node:inside")).toMatchObject({ kind: "none" });
    expect(linkDestination(doc, "node:drawer")).toMatchObject({ kind: "none" });
  });

  it("a layer inside a nested frame opens the top-level frame, not the nested one", () => {
    const doc = documentOf("Nested", [[
      layer("frame", "outer", [0, 0, 800, 600]),
      layer("frame", "inner", [20, 20, 300, 200], { inside: "outer" }),
      layer("rect", "deep", [30, 30, 50, 50], { inside: "inner" }),
    ]]);
    expect(linkDestination(doc, "node:deep")).toMatchObject({ kind: "frame", frameId: "outer", targetNodeId: "deep" });
  });

  it("a layer that is itself a top-level frame opens that frame", () => {
    expect(linkDestination(site(), "node:second")).toMatchObject({ kind: "frame", frameId: "second", targetNodeId: "second" });
  });

  it("an unparseable target is none", () => {
    expect(linkDestination(site(), "page:")).toMatchObject({ kind: "none" });
    expect(linkDestination(site(), "ftp://example.com")).toMatchObject({ kind: "none" });
  });
});
