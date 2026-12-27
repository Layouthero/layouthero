import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { collectDocumentFrames, controlRectsFor, frameForSelection, nearestStartFrame, rasterizeFrame, startFrameChoices } from "./framePreview.ts";
import type { PlayControl } from "./controls.ts";
import type { ProjectedNode } from "@layouthero/renderer";
import { hotspotsForFrame } from "./hotspots.ts";

const box = (id: string, x: number, path?: string[]): ProjectedNode =>
  ({ id, kind: "instance", x, y: 10, width: 40, height: 20, painted: true, ...(path ? { path } : {}) }) as ProjectedNode;

const aControl = (instanceId: string, path: string[]): PlayControl => ({ instanceId, path }) as unknown as PlayControl;

describe("controlRectsFor", () => {
  it("gives a nested control the box of its own way, not a shorter one around it", () => {
    const rects = controlRectsFor(
      [box("card-btn", 5, ["page-card"]), box("card-btn", 9, ["page-card", "card-btn"])],
      [aControl("page-card", ["card-btn"])],
      { x: 0, y: 0 },
    );
    expect(rects["page-card/card-btn"]).toEqual({ x: 9, y: 10, width: 40, height: 20 });
  });

  it("matches a look's session ids through the map, not by cutting at a colon", () => {
    const rects = controlRectsFor(
      [box("lib:btn", 7, ["page-card", "play-card:lib:btn"])],
      [aControl("page-card", ["lib:btn"])],
      { x: 0, y: 0 },
      new Map([["lib:btn", "play-card:lib:btn"]]),
    );
    expect(rects["page-card/lib:btn"]).toEqual({ x: 7, y: 10, width: 40, height: 20 });
  });
});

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

describe("Play with sizes and visibility from variables", () => {
  const token = (id: string, kind: "number" | "boolean", value: unknown) => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null });
  const screen = (name: string, width: number, extra: Record<string, unknown> = {}) => ({ ...node(name, "frame", null), geometry: { x: 0, y: 0, width, height: 800, rotation: 0 }, ...extra });
  const bind = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([key, id]) => [key, parseId(id)]));
  const withNodes = (frames: unknown[]) =>
    ({
      ...document,
      manifest: { ...document.manifest, pages: [{ ...document.manifest.pages[0]!, nodes: frames }] },
      tokens: [token("phone", "number", 390), token("off", "boolean", false), token("on", "boolean", true)],
    }) as unknown as Document;

  it("takes the width of a screen from its variable", () => {
    const project = withNodes([screen("wide", 1440), screen("narrow", 1440, { token_bindings: bind({ width: "phone" }) })]);
    expect(nearestStartFrame(project, startFrameChoices(project, []), 390)?.id).toBe("narrow");
  });

  it("offers the frames a variable shows, and not those it hides", () => {
    const project = withNodes([screen("hidden", 390, { token_bindings: bind({ visible: "off" }) }), screen("shown", 390, { visible: false, token_bindings: bind({ visible: "on" }) })]);
    expect(startFrameChoices(project, []).map((frame) => frame.id)).toEqual(["shown"]);
  });

  it("frames a screen at the size its variable gives", async () => {
    const project = withNodes([screen("narrow", 0, { token_bindings: bind({ width: "phone" }) })]);
    const result = await rasterizeFrame({ document: project, frameId: "narrow", renderer: {} as never });
    expect(result.ok ? "" : result.error).not.toBe("FRAME_NO_SIZE");
  });

  it("gives no hotspot to a layer a variable hides", () => {
    const frame = screen("home", 390, { children: [parseId("go")] });
    const button = { ...node("go", "rect", "home"), token_bindings: bind({ visible: "off" }) };
    const project = withNodes([frame, button]);
    project.manifest.pages[0]!.prototype = { links: [{ id: parseId("l"), source_node_id: parseId("go"), action: "navigate", trigger: "click", target_frame_id: parseId("home") }] } as never;
    const spots = hotspotsForFrame(project, "home", { go: { x: 0, y: 0, width: 10, height: 10 } });
    expect(spots.map((spot) => spot.rect)).toEqual([null]);
  });
});
