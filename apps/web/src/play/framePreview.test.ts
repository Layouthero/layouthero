import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { collectDocumentFrames, frameForSelection, nearestStartFrame, startFrameChoices } from "./framePreview.ts";

function node(id: string, kind: Node["kind"], parent: string | null, children: string[] = []): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, text: null,
  } as unknown as Node;
}

const nodes = [
  node("fa", "frame", null, ["inner", "box"]),
  node("inner", "frame", "fa", ["leaf"]),
  node("box", "rect", "fa"),
  node("leaf", "rect", "inner"),
  node("loose", "rect", null),
  node("fb", "frame", null),
];
const document = {
  manifest: {
    format_version: 1, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
    created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    pages: [{ id: parseId("p1"), name: "Strona", nodes, ordered_root_ids: [parseId("fa"), parseId("loose"), parseId("fb")] }],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
} as unknown as Document;

describe("frameForSelection", () => {
  it("takes a selected frame, or the nearest frame above the selected layer", () => {
    expect(frameForSelection(document, "p1", ["fb"])).toBe("fb");
    expect(frameForSelection(document, "p1", ["box"])).toBe("fa");
    expect(frameForSelection(document, "p1", ["leaf"])).toBe("inner");
  });
  it("skips selected layers that sit in no frame and falls back to null", () => {
    expect(frameForSelection(document, "p1", ["loose", "box"])).toBe("fa");
    expect(frameForSelection(document, "p1", ["loose"])).toBeNull();
    expect(frameForSelection(document, "p1", [])).toBeNull();
    expect(frameForSelection(document, "nope", ["box"])).toBeNull();
  });
});

describe("collectDocumentFrames", () => {
  it("lists every frame with its page", () => {
    expect(collectDocumentFrames(document).map((frame) => [frame.id, frame.pageName])).toEqual([
      ["fa", "Strona"], ["inner", "Strona"], ["fb", "Strona"],
    ]);
  });
});

describe("nearestStartFrame", () => {
  const startAt = (windowWidth: number, ...frames: Array<[name: string, width: number, height: number]>) => {
    const page = { ...document.manifest.pages[0]!, nodes: frames.map(([name, width, height]) => ({ ...node(name, "frame", null), geometry: { x: 0, y: 0, width, height, rotation: 0 } })) };
    const project = { ...document, manifest: { ...document.manifest, pages: [page] } } as unknown as Document;
    return nearestStartFrame(project, startFrameChoices(project, []), windowWidth)?.id ?? null;
  };
  const DESKTOP: [string, number, number] = ["Landing / Desktop", 1440, 960];
  const MOBILE: [string, number, number] = ["Landing / Mobile", 390, 844];

  it("takes the frame nearest in width to the window", () => {
    expect([1440, 1920, 390, 320].map((width) => startAt(width, DESKTOP, MOBILE))).toEqual([DESKTOP[0], DESKTOP[0], MOBILE[0], MOBILE[0]]);
    expect(startAt(768, ["A", 1440, 900], ["B", 768, 1024], ["C", 390, 844])).toBe("B");
  });
  it("stays with the subject of the first frame, and with the first of two that are nearly as near", () => {
    expect(startAt(390, DESKTOP, ["Pricing / Mobile", 390, 844], MOBILE)).toBe(MOBILE[0]);
    expect(startAt(1440, ["Home", 1200, 800], ["Details", 1280, 800])).toBe("Home");
  });
  it("does not begin with a button or a card that lies beside the page; without any screen it takes the first", () => {
    expect(startAt(390, ["Home", 1440, 900], ["Button", 360, 48])).toBe("Home");
    expect(startAt(390, ["Card", 300, 200], ["Button", 390, 48])).toBe("Card");
    expect(startAt(390)).toBeNull();
  });
});
