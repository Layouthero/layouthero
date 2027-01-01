// Findings that no single frame holds: a set of variants with no focus look, and a picture that is missing in
// several frames. A check of a part must give what a check of the whole document gives: once, and not after the repair.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type ComponentSet, type Document, type Node, type Page } from "@layouthero/core";
import { auditDocument, createIncrementalAuditState, createScopedReview, listScopes, rerunScope, rerunScopeAsync, updateIncrementalAudit, type QualityIssue, type QualityOptions } from "./index";

const BOX = { x: 0, y: 0, width: 200, height: 200, rotation: 0 };
const layer = (id: string, over: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: BOX, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
  paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
});
const page = (id: string, frames: Array<[string, string | null]>): Page => ({
  id: parseId(id), name: id, ordered_root_ids: frames.map(([frame]) => parseId(frame)),
  nodes: frames.flatMap(([frame, asset], at) => [
    layer(frame, { children: [parseId(`${frame}-in`)], geometry: { ...BOX, x: at * 400 } }),
    layer(`${frame}-in`, { kind: asset ? "image" : "rect", parent_id: parseId(frame), asset_ref: asset }),
  ]),
});
const set = (states: Record<string, string>): ComponentSet => ({
  id: parseId("buttons"), name: "Button", axes: [{ name: "State", values: ["Default", "Hover", "Focus"], states }],
  members: [{ component_id: parseId("a"), values: ["Default"] }],
});
const documentWith = (pages: Page[], states?: Record<string, string>): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-12-31T00:00:00Z", updated_at: "2026-12-31T00:00:00Z", pages, active_branch: null, revision: 1,
  },
  tokens: [], components: [], ...(states ? { component_sets: [set(states)] } : {}),
});

let count = 0;
/** The document after one more edit: `change` gets a copy. */
const edited = (document: Document, change: (copy: Document) => void): Document => {
  const copy = structuredClone(document);
  copy.manifest.revision += 1;
  change(copy);
  return copy;
};
const moved = (id: string) => (copy: Document) => {
  for (const { nodes } of copy.manifest.pages) for (const node of nodes) if (node.id.value === id) node.geometry.x += ++count;
};
const picture = (id: string, asset: string | null) => (copy: Document) => {
  for (const { nodes } of copy.manifest.pages) for (const node of nodes) if (node.id.value === id) node.asset_ref = asset;
};

const shape = (issues: readonly QualityIssue[]) =>
  issues.map((issue) => `${issue.ruleId} ${(issue.nodeIds ?? []).map((id) => id.value).sort().join(",")} ${issue.message}`).sort();
const OPTIONS: QualityOptions = { assetHashes: [] };

describe("the check after an edit", () => {
  it("says once that a set has no focus look, however many edits follow, and no more once it has one", () => {
    let document = documentWith([page("p", [["one", null], ["two", null]])], { hover: "Hover" });
    let state = createIncrementalAuditState(document, OPTIONS);
    const steps = [moved("one-in"), moved("two-in"), moved("one"), (copy: Document) => { copy.component_sets = [set({ hover: "Hover", focus: "Focus" })]; }, moved("two-in")];
    for (const [at, change] of steps.entries()) {
      document = edited(document, change);
      const update = updateIncrementalAudit(state, document, OPTIONS);
      if (!update.ok) throw new Error(update.message);
      state = update.state;
      expect(shape(update.report.issues), `step ${at}`).toEqual(shape(auditDocument(document, OPTIONS).issues));
      expect(update.report.issues.filter((issue) => issue.ruleId === "CONTROL_NO_FOCUS_STATE")).toHaveLength(at < 3 ? 1 : 0);
    }
  });

  it("says once that a picture is missing which several frames and pages use", () => {
    let document = documentWith([page("p", [["one", "lost"], ["two", "lost"], ["three", null]]), page("q", [["four", null]])]);
    let state = createIncrementalAuditState(document, OPTIONS);
    const steps = [moved("one-in"), picture("four-in", "lost"), moved("two-in"), picture("one-in", null), picture("two-in", null), picture("four-in", null)];
    for (const [at, change] of steps.entries()) {
      document = edited(document, change);
      const update = updateIncrementalAudit(state, document, OPTIONS);
      if (!update.ok) throw new Error(update.message);
      state = update.state;
      expect(shape(update.report.issues), `step ${at}`).toEqual(shape(auditDocument(document, OPTIONS).issues));
    }
  });
});

describe("a social picture that cannot be shown", () => {
  it("is told once, however many edits follow, and no more once its frame is not private", () => {
    let document = documentWith([page("p", [["one", null], ["two", null]]), page("q", [["three", null]])]);
    document.manifest.pages[0]!.web = { image: { node_id: parseId("one") } };
    document.manifest.pages[1]!.web = { image: { node_id: parseId("gone") } };
    const role = (value: string | null) => (copy: Document) => { copy.manifest.pages[0]!.nodes[0]!.semantic_role = value; };
    let state = createIncrementalAuditState(document, OPTIONS);
    for (const [at, change] of [role("private"), moved("two-in"), moved("one-in"), role(null), moved("three-in")].entries()) {
      document = edited(document, change);
      const update = updateIncrementalAudit(state, document, OPTIONS);
      if (!update.ok) throw new Error(update.message);
      state = update.state;
      expect(shape(update.report.issues), `step ${at}`).toEqual(shape(auditDocument(document, OPTIONS).issues));
      expect(update.report.issues.filter((issue) => issue.ruleId.startsWith("SITE_SEARCH"))).toHaveLength(at < 3 ? 2 : 1);
    }
  });
});

describe("checking one frame again in Review", () => {
  it("keeps one entry for a picture that is missing in two frames, and follows its repair", async () => {
    const before = documentWith([page("p", [["one", "lost"], ["two", "lost"]])]);
    const review = createScopedReview(before, OPTIONS);
    const same = edited(before, moved("one-in"));
    for (const next of [rerunScope(review, same, "frame:one", OPTIONS), await rerunScopeAsync(review, same, "frame:one", OPTIONS)]) {
      expect(shape(next.entries.map((entry) => entry.issue))).toEqual(shape(auditDocument(same, OPTIONS).issues));
    }
    const repaired = edited(before, picture("one-in", null));
    const next = rerunScope(review, repaired, "frame:one", OPTIONS);
    expect(shape(next.entries.map((entry) => entry.issue))).toEqual(shape(auditDocument(repaired, OPTIONS).issues));
    expect(listScopes(next, repaired).find((scope) => scope.key === "frame:one")?.status).toBe("fresh");
  });
});
