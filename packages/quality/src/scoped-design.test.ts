// A scoped re-run must never cut a VALUE_NOT_LINKED finding: one value is one finding, returned whole when any
// of its places is in the scope and not at all otherwise.
import { describe, expect, it } from "vitest";
import { parseId, componentLayersFrom } from "@layouthero/core";
import { apply, colorDocument, layer } from "../../core/src/colorChange.fixture";
import {
  auditDocument,
  auditDocumentScoped,
  createScopedReview,
  rerunScope,
  scopedReviewReport,
  type QualityIssue,
} from "./index";

const shape = (issue: QualityIssue) => ({
  ruleId: issue.ruleId,
  ...(issue.nodeId ? { nodeId: issue.nodeId.value } : {}),
  ...(issue.nodeIds ? { nodeIds: [...issue.nodeIds].map((node) => node.value) } : {}),
  ...(issue.tokenId ? { tokenId: issue.tokenId.value } : {}),
  message: issue.message,
  ...(issue.design ? { design: issue.design } : {}),
});
const all = (issues: QualityIssue[]) =>
  issues.map(shape).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

describe("scoped audit of VALUE_NOT_LINKED", () => {
  it("returns a finding whole when one of its places is in scope, and not at all when none is", () => {
    const document = colorDocument();
    const whole = auditDocument(document).issues.find(
      (issue) => issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.key === "color:#c81e28",
    )!;
    const scoped = auditDocumentScoped(document, {}, {
      nodeIds: new Set(["plain"]),
      tokenIds: new Set(),
      componentIds: new Set(),
    }).issues.find((issue) => issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.key === "color:#c81e28");
    expect(scoped).toBeDefined();
    expect(scoped!.design).toEqual(whole.design);
    expect(scoped!.message).toBe(whole.message);
    expect(scoped!.nodeIds).toEqual(whole.nodeIds);
    const outside = auditDocumentScoped(document, {}, {
      nodeIds: new Set(["frame"]),
      tokenIds: new Set(),
      componentIds: new Set(),
    }).issues.filter((issue) => issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.key === "color:#c81e28");
    expect(outside).toEqual([]);
  });
});

describe("scoped re-run of VALUE_NOT_LINKED", () => {
  it("keeps every finding exactly the same when one frame is re-run on an unchanged document", () => {
    const document = colorDocument();
    const state = createScopedReview(document);
    const before = all(scopedReviewReport(state, document).issues);
    expect(before.filter((issue) => issue.ruleId === "VALUE_NOT_LINKED").length).toBeGreaterThan(0);
    const rerun = rerunScope(state, document, "frame:plain");
    const after = all(scopedReviewReport(rerun, document).issues);
    expect(after).toEqual(before);
    const keys = after.map((issue) => JSON.stringify(issue));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps the finding whole when a frame holding one of its places is re-run", () => {
    // One page layer under one root in a color no other layer uses, plus a variant rule of the component made
    // from it: the finding's scope key is that frame, but a frame re-run sees only the page layer.
    const BLUE = { r: 10, g: 60, b: 220, a: 255 };
    let document = apply(
      colorDocument(),
      { kind: "CreateToken", token: { id: parseId("t-blue"), name: "Blue", kind: { kind: "color" }, value: BLUE, alias: null } },
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("solo-src", { paint: { kind: "solid", ...BLUE } }) },
    );
    const page = document.manifest.pages[0]!;
    const source = page.nodes.find((node) => node.id.value === "solo-src")!;
    const nodes = componentLayersFrom("Solo", page, source);
    document = apply(document, {
      kind: "CreateComponent",
      component: {
        id: parseId("Solo"),
        name: "Solo",
        root_node_id: nodes[0]!.id,
        nodes,
        overrides_whitelist: [],
        variant_axes: [{ name: "tone", values: ["calm", "loud"] }],
        variants: [
          { combination: { tone: "calm" }, properties: {} },
          { combination: { tone: "loud" }, properties: { paint: { kind: "solid", ...BLUE } } },
        ],
      },
    });
    const state = createScopedReview(document);
    const blueBefore = scopedReviewReport(state, document).issues.find(
      (issue) => issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.key === "color:#0a3cdc",
    )!;
    // The variant rule of the component is a `no_binding` place, so it no longer counts toward the finding.
    expect(blueBefore.design!.places).toHaveLength(1);
    const rerun = rerunScope(state, document, "frame:solo-src");
    const blueAfter = scopedReviewReport(rerun, document).issues.find(
      (issue) => issue.ruleId === "VALUE_NOT_LINKED" && issue.design?.key === "color:#0a3cdc",
    )!;
    expect(blueAfter.design).toEqual(blueBefore.design);
    expect(blueAfter.nodeIds).toEqual(blueBefore.nodeIds);
    expect(blueAfter.message).toBe(blueBefore.message);
  });
});
