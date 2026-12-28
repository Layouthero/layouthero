// V5-F06 (0.3.8): a set with states and no focus look is a warning, once per set.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, componentLayerId, parseId, type Component, type ComponentSet, type Document, type Node } from "@layouthero/core";
import { createIncrementalAuditState, updateIncrementalAudit } from "./incremental-audit";
import { auditDocument, evaluateTextContrast } from "./rules";
import { createScopedReview, listScopes } from "./scoped-review";

const set = (id: string, name: string, states?: Record<string, string>): ComponentSet => ({
  id: parseId(id),
  name,
  axes: [
    { name: "State", values: ["Default", "Hover", "Focus"], ...(states ? { states } : {}) },
    { name: "Size", values: ["Small", "Large"] },
  ],
  members: [
    { component_id: parseId("a"), values: ["Default", "Small"] },
    { component_id: parseId("b"), values: ["Default", "Large"] },
  ],
});

const documentWith = (sets: ComponentSet[]): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
    pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [],
  components: [],
  ...(sets.length > 0 ? { component_sets: sets } : {}),
});

const noFocus = (document: Document) => auditDocument(document).issues.filter((issue) => issue.ruleId === "CONTROL_NO_FOCUS_STATE");

describe("CONTROL_NO_FOCUS_STATE", () => {
  it("warns once for a set with states and no focus look", () => {
    const found = noFocus(documentWith([set("buttons", "Button", { hover: "Hover" })]));
    expect(found).toHaveLength(1);
    expect(found[0]!.severity).toBe("warning");
    expect(found[0]!.message).toContain("Button");
  });

  it("stays silent with a focus look, with no states, and with no sets", () => {
    expect(noFocus(documentWith([set("buttons", "Button", { hover: "Hover", focus: "Focus" })]))).toEqual([]);
    expect(noFocus(documentWith([set("buttons", "Button")]))).toEqual([]);
    expect(noFocus(documentWith([]))).toEqual([]);
  });

  it("warns once per set, not per member", () => {
    const found = noFocus(documentWith([set("a", "Alpha", { pressed: "Focus" }), set("b", "Beta", { disabled: "Focus" })]));
    expect(found.map((issue) => issue.message)).toHaveLength(2);
  });
});

const PALE = { r: 217, g: 195, b: 180, a: 255 };
const WHITE = { r: 255, g: 255, b: 255, a: 255 };

/** A frame with a pale fill and a white label in it, and a small mark with no label that is a button by itself. */
const button = (id: string, x: number): Node[] => {
  const layer = (own: string, kind: Node["kind"], parent: string | null, children: string[], box: [number, number, number, number], color: typeof PALE): Node => ({
    id: parseId(own), kind, name: own, parent_id: parent === null ? null : parseId(parent), children: children.map(parseId), visible: true, locked: false,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", ...color }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  });
  return [
    layer(id, "frame", null, [`${id}-label`, `${id}-mark`], [x, 0, 160, 48], PALE),
    { ...layer(`${id}-label`, "text", id, [], [16, 12, 100, 24], WHITE), text: { characters: "Pay now", font_size: 16 } as Node["text"] },
    { ...layer(`${id}-mark`, "rect", id, [], [130, 16, 16, 16], WHITE), semantic_role: "button" },
  ];
};

/** Two variants made from two frames of a page, and a frame that belongs to no component. */
const withButtons = (states?: Record<string, string>, revision = 1): Document => {
  const document = documentWith([{
    id: parseId("buttons"), name: "Button", axes: [{ name: "State", values: ["Default", "Off"], ...(states ? { states } : {}) }],
    members: [{ component_id: parseId("rest"), values: ["Default"] }, { component_id: parseId("off"), values: ["Off"] }],
  }]);
  const page = document.manifest.pages[0]!;
  page.nodes = [...button("rest-frame", 0), ...button("off-frame", 200), ...button("plain", 400)];
  page.ordered_root_ids = ["rest-frame", "off-frame", "plain"].map(parseId);
  document.manifest.revision = revision;
  document.components = ["rest", "off"].map((id) => {
    const nodes = button(`${id}-frame`, 0).map((node) => ({
      ...node, id: parseId(componentLayerId(id, node.id.value)), parent_id: node.parent_id && parseId(componentLayerId(id, node.parent_id.value)),
      children: node.children.map((child) => parseId(componentLayerId(id, child.value))),
    }));
    return { id: parseId(id), name: id, root_node_id: nodes[0]!.id, nodes } as Component;
  });
  return document;
};

const pale = (issues: ReturnType<typeof auditDocument>["issues"]) => issues.filter((issue) => issue.ruleId === "CONTRAST_LOW").map((issue) => issue.nodeId!.value).sort();
const ACTIVE = ["plain-label", "plain-mark", "rest-frame-label", "rest-frame-mark"];
const ALL = ["off-frame-label", "off-frame-mark", ...ACTIVE];

describe("the contrast of a disabled control (WCAG 1.4.3 and 1.4.11 leave it out)", () => {
  it("is not judged for the variant of the disabled look, and for every other layer as before", () => {
    expect(pale(auditDocument(withButtons()).issues)).toEqual(ALL);
    expect(pale(auditDocument(withButtons({ hover: "Off" })).issues)).toEqual(ALL);
    expect(pale(auditDocument(withButtons({ disabled: "Off" })).issues)).toEqual(ACTIVE);
    expect(evaluateTextContrast(withButtons({ disabled: "Off" }), "off-frame-label")).toBeNull();
    expect(evaluateTextContrast(withButtons({ disabled: "Off" }), "rest-frame-label")).toMatchObject({ status: "fail" });
  });

  it("is judged again as soon as the look is named or taken back", () => {
    const state = createIncrementalAuditState(withButtons());
    const named = updateIncrementalAudit(state, withButtons({ disabled: "Off" }, 2));
    if (!named.ok) throw new Error(named.message);
    expect(pale(named.report.issues)).toEqual(ACTIVE);
    const back = updateIncrementalAudit(named.state, withButtons(undefined, 3));
    if (!back.ok) throw new Error(back.message);
    expect(pale(back.report.issues)).toEqual(ALL);
    const review = createScopedReview(withButtons());
    expect(listScopes(review, withButtons({ disabled: "Off" }, 2)).filter((scope) => scope.status !== "fresh").map((scope) => scope.key)).toEqual(["frame:off-frame", "page:p"]);
  });
});
