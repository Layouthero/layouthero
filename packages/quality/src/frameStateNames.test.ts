// What the plan says is drawn: a state counts by the names of the screen's own frame, its layers and its second frames.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  addRequirement,
  createEmptyBrief,
  linkScreenFrame,
  parseId,
  type BriefDocument,
  type Document,
  type Node,
} from "@layouthero/core";
import { evaluateDocumentStateCoverage } from "./index";

function node(id: string, kind: Node["kind"], name: string, parent: string | null = null, children: string[] = []): Node {
  return {
    id: parseId(id),
    kind,
    name,
    parent_id: parent === null ? null : parseId(parent),
    children: children.map((child) => parseId(child)),
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

/** Top-level frames by ID, each with a layer for every name. */
function design(frames: Record<string, { name: string; layers?: string[] }>): Document {
  const nodes = Object.entries(frames).flatMap(([id, { name, layers = [] }]) => [
    node(id, "frame", name, null, layers.map((_, index) => `${id}-${index}`)),
    ...layers.map((layer, index) => node(`${id}-${index}`, "rect", layer, id)),
  ]);
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc"),
      project_id: parseId("project"),
      revision: 1,
      pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: Object.keys(frames).map((id) => parseId(id)), nodes }],
    },
    tokens: [],
    components: [],
    assets: [],
  } as unknown as Document;
}

const state = (key: string, name: string) => ({ key, name, critical: false, required: true });
const withScreens = (names: string[], states: ReturnType<typeof state>[]): BriefDocument => {
  let brief = createEmptyBrief("Plan");
  for (const name of names) brief = addRequirement(brief, { title: name, priority: "must", acceptance: "Seen" });
  const screens = names.map((name, index) => ({
    id: `screen-${index + 1}`,
    requirementId: brief.requirements[index]!.id,
    name,
    frameId: null,
    states: states.map(({ key, ...rest }) => ({ id: `screen-${index + 1}:${key}`, ...rest })),
  }));
  return { ...brief, screens } as unknown as BriefDocument;
};
const shown = (brief: BriefDocument, frames: Parameters<typeof design>[0]) => evaluateDocumentStateCoverage(brief, design(frames)).implementedStateIds;

describe("the states a design shows of the plan", () => {
  it("does not show a state by a frame of another screen whose name holds this one's", () => {
    let brief = withScreens(["Project", "New project"], [state("default", "Default"), state("error", "Error")]);
    brief = linkScreenFrame(linkScreenFrame(brief, "screen-1", "one"), "screen-2", "new");
    const frames = { one: { name: "Project" }, new: { name: "New project" }, bad: { name: "New project – Error" } };
    expect(shown(brief, frames)).toEqual(["screen-1:default", "screen-2:default", "screen-2:error"]);
    // Its own second frame still counts.
    expect(shown(brief, { ...frames, own: { name: "Project – Error" } })).toContain("screen-1:error");
  });

  it("counts the frame of another screen only when its name is this frame's and the state", () => {
    let brief = withScreens(["Cart", "Cart empty"], [state("default", "Default"), state("empty", "Empty")]);
    brief = linkScreenFrame(linkScreenFrame(brief, "screen-1", "cart"), "screen-2", "bare");
    expect(shown(brief, { cart: { name: "Cart" }, bare: { name: "Cart – Empty" } })).toContain("screen-1:empty");
  });

  it("does not take a word of the screen's own name for a state", () => {
    const brief = linkScreenFrame(withScreens(["Error report"], [state("default", "Default"), state("error", "Error")]), "screen-1", "report");
    expect(shown(brief, { report: { name: "Error report", layers: ["Error report", "Title of the error report"] }, other: { name: "Error report – Empty" } })).toEqual(["screen-1:default"]);
    expect(shown(brief, { report: { name: "Error report" }, other: { name: "Error report – Error" } })).toContain("screen-1:error");
    expect(shown(brief, { report: { name: "Error report", layers: ["Error banner"] } })).toContain("screen-1:error");
  });

  it("still shows the state a screen is named by", () => {
    const brief = linkScreenFrame(withScreens(["Empty"], [state("default", "Default"), state("empty", "Empty")]), "screen-1", "empty");
    expect(shown(brief, { empty: { name: "Empty", layers: ["Empty"] } })).toContain("screen-1:empty");
  });

  it.each([["Корзина", "Пусто"], ["Καλάθι", "Άδειο"], ["購物車", "空"]])("matches names in other letters: %s", (cart, empty) => {
    const brief = linkScreenFrame(withScreens([cart], [state("default", "Default"), state("x", empty)]), "screen-1", "cart");
    expect(shown(brief, { cart: { name: cart }, other: { name: `${cart} – ${empty}` } })).toContain("screen-1:x");
    expect(shown(brief, { cart: { name: cart, layers: [empty] } })).toContain("screen-1:x");
    expect(shown(brief, { cart: { name: cart, layers: [cart] } })).not.toContain("screen-1:x");
  });
});
