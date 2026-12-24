// Stage 3 — X.05 auto-fix with diff, re-audit and one-undo apply; M4-01.03 manual-review state.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
  type Operation,
  type Paint,
  type Token,
} from "@layouthero/core";
import {
  QualityDismissalRegistry,
  auditDocument,
  createScopedReview,
  scopedReviewReport,
  buildFixBatch,
  compareAudits,
  evaluateTextContrast,
  issueKey,
  proposeAutoFix,
  type QualityIssue,
} from "./index";

const solid = (r: number, g: number, b: number, a = 255): Paint => ({ kind: "solid", r, g, b, a });

function node(id: string, over: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: null,
    ...over,
  } as Node;
}

const text = (id: string, over: Partial<Node> = {}, characters = "Hello", size = 14): Node =>
  node(id, { kind: "text", text: { characters, font_size: size, font_id: "inter-regular-4.0" }, ...over });

function doc(nodes: Node[], roots: string[], tokens: Token[] = []): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: roots.map((r) => parseId(r)) }],
      active_branch: null,
      revision: 1,
    },
    tokens,
    components: [],
  } as unknown as Document;
}

const colourToken = (id: string, name: string, r: number, g: number, b: number): Token => ({
  id: parseId(id),
  name,
  kind: { kind: "color" },
  value: { r, g, b, a: 255 },
  alias: null,
});

function issuesOf(document: Document, rule: string): QualityIssue[] {
  return auditDocument(document).issues.filter((i) => i.ruleId === rule);
}

function applyAll(document: Document, operations: Operation[]) {
  const store = new DocumentStore({ document: structuredClone(document) as Document, defaultActor: createOwnerActor("owner-1") });
  const result = store.applyBatch({ expected_revision: 1, operations, actor: createOwnerActor("owner-1") });
  if (!result.ok) throw new Error(result.error.message);
  return store;
}

const frameWithText = (t: Node, tokens: Token[] = []) =>
  doc([node("f", { kind: "frame", children: [parseId(t.id.value)] }), { ...t, parent_id: parseId("f") }], ["f"], tokens);

describe("X.05 contrast fix", () => {
  it("binds the nearest colour token that passes, and the audit is clean afterwards", () => {
    const tokens = [colourToken("tk-ink", "ink", 0x22, 0x22, 0x22), colourToken("tk-pale", "pale", 0xee, 0xee, 0xee), colourToken("tk-mid", "mid", 0x55, 0x55, 0x55)];
    const d = frameWithText(text("t", { paint: solid(0x77, 0x77, 0x77) }), tokens);
    const [issue] = issuesOf(d, "CONTRAST_LOW");
    expect(issue).toBeDefined();
    const fix = proposeAutoFix(d, issue!)!;
    expect(fix.kind).toBe("contrast");
    // #555555 passes (7.5:1) and is nearer to #777777 than #222222; #eeeeee fails.
    expect(fix.changes).toEqual([
      { nodeId: "t", nodeName: "t", property: "text_color", before: "#777777", after: "#555555", tokenName: "mid" },
    ]);
    expect(fix.baseRevision).toBe(1);
    const store = applyAll(d, fix.operations);
    expect(issuesOf(store.getDocument(), "CONTRAST_LOW")).toEqual([]);
  });

  it("falls back to the nearest passing shade when no token passes", () => {
    const d = frameWithText(text("t", { paint: solid(0x77, 0x77, 0x77) }), [colourToken("tk-pale", "pale", 0xee, 0xee, 0xee)]);
    const fix = proposeAutoFix(d, issuesOf(d, "CONTRAST_LOW")[0]!)!;
    const change = fix.changes[0]!;
    expect(change.tokenName).toBeUndefined();
    expect(change.before).toBe("#777777");
    // First passing step toward black: #767676 is 4.54:1 (WCAG reference), #777777 is 4.48:1.
    expect(change.after).toBe("#767676");
    const applied = applyAll(d, fix.operations).getDocument();
    expect(issuesOf(applied, "CONTRAST_LOW")).toEqual([]);
    const verdict = evaluateTextContrast(applied, "t")!;
    expect(verdict.status).toBe("pass");
  });

  it("replaces the source that wins (override, token binding) so the fix really takes effect", () => {
    const tokens = [colourToken("tk-light", "light", 0xbb, 0xbb, 0xbb)];
    const overridden = frameWithText(text("t", { overrides: { paint: { kind: "solid", r: 0xcc, g: 0xcc, b: 0xcc, a: 255 } } }), tokens);
    const fixA = proposeAutoFix(overridden, issuesOf(overridden, "CONTRAST_LOW")[0]!)!;
    expect(issuesOf(applyAll(overridden, fixA.operations).getDocument(), "CONTRAST_LOW")).toEqual([]);
    const bound = frameWithText(text("t", { token_bindings: { fill: parseId("tk-light") } }), tokens);
    expect(issuesOf(bound, "CONTRAST_LOW")).toHaveLength(1);
    const fixB = proposeAutoFix(bound, issuesOf(bound, "CONTRAST_LOW")[0]!)!;
    const afterB = applyAll(bound, fixB.operations).getDocument();
    expect(issuesOf(afterB, "CONTRAST_LOW")).toEqual([]);
    expect(afterB.manifest.pages[0]!.nodes.find((n) => n.id.value === "t")!.token_bindings?.fill).toBeUndefined();
  });

  it("uses the 3:1 threshold for large text and judges the worst point of an evaluable gradient", () => {
    const grey = frameWithText(text("t", { paint: solid(0xaa, 0xaa, 0xaa) }, "Big", 30));
    expect(issuesOf(grey, "CONTRAST_LOW")).toHaveLength(1); // 2.3:1 < 3
    const fix = proposeAutoFix(grey, issuesOf(grey, "CONTRAST_LOW")[0]!)!;
    expect(issuesOf(applyAll(grey, fix.operations).getDocument(), "CONTRAST_LOW")).toEqual([]);

    const stop = (offset: number, v: number) => ({ id: `s${offset}`, offset, color: { r: v, g: v, b: v, a: 255 } });
    const gradient = (a: number, b: number) => ({
      id: "g", visible: true, opacity: 1, blend: "normal",
      paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop(0, a), stop(1, b)] } },
    });
    const onGradient = (fill: unknown) =>
      doc(
        [node("f", { kind: "frame", children: [parseId("t")], surface: { fills: [fill] } as never }), text("t", { parent_id: parseId("f"), paint: solid(0xdd, 0xdd, 0xdd), geometry: { x: 10, y: 5, width: 100, height: 20, rotation: 0 } })],
        ["f"],
      );
    const allFail = onGradient(gradient(0xf0, 0xe8));
    const failIssue = issuesOf(allFail, "CONTRAST_LOW")[0]!;
    const gFix = proposeAutoFix(allFail, failIssue)!;
    expect(issuesOf(applyAll(allFail, gFix.operations).getDocument(), "CONTRAST_LOW")).toEqual([]);
  });

  it("offers no fix when none is safe: passing text, locked layer, component content, undecidable, controls", () => {
    const ok = frameWithText(text("t", { paint: solid(0, 0, 0) }));
    const failing = frameWithText(text("t", { paint: solid(0xcc, 0xcc, 0xcc) }));
    const failIssue = issuesOf(failing, "CONTRAST_LOW")[0]!;
    // Issue from another document state: the text passes now, so there is nothing to fix.
    expect(proposeAutoFix(ok, failIssue)).toBeNull();

    const locked = frameWithText(text("t", { paint: solid(0xcc, 0xcc, 0xcc), locked: true }));
    expect(proposeAutoFix(locked, issuesOf(locked, "CONTRAST_LOW")[0]!)).toBeNull();

    const inComponent = frameWithText(text("t", { paint: solid(0xcc, 0xcc, 0xcc), component_ref: parseId("c1") }));
    expect(proposeAutoFix(inComponent, issuesOf(inComponent, "CONTRAST_LOW")[0]!)).toBeNull();

    // Undecidable (image under the text): a person judges it, no fix is offered.
    const overImage = doc(
      [node("f", { kind: "frame", children: [parseId("t")], surface: { fills: [{ id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "x", status: "ok" } }] } as never }), text("t", { parent_id: parseId("f"), paint: solid(0xcc, 0xcc, 0xcc) })],
      ["f"],
    );
    expect(auditDocument(overImage).issues.map((i) => proposeAutoFix(overImage, i))).toEqual([null]);

    // A button fill is not text: judged by a person.
    const control = doc([node("b", { kind: "frame", semantic_role: "button", paint: solid(0xf0, 0xf0, 0xf0), name: "B" })], ["b"]);
    const controlIssue = issuesOf(control, "CONTRAST_LOW")[0]!;
    expect(controlIssue).toBeDefined();
    expect(proposeAutoFix(control, controlIssue)).toBeNull();
  });

  it("is idempotent: after the fix the finding is gone and nothing new is offered", () => {
    const d = frameWithText(text("t", { paint: solid(0x77, 0x77, 0x77) }));
    const fix = proposeAutoFix(d, issuesOf(d, "CONTRAST_LOW")[0]!)!;
    const fixed = applyAll(d, fix.operations).getDocument();
    const again = auditDocument(fixed).issues;
    expect(again.filter((i) => proposeAutoFix(fixed, i) !== null)).toEqual([]);
    // Applying the same proposal's colour to an already fixed layer would change nothing.
    expect(proposeAutoFix(fixed, issuesOf(d, "CONTRAST_LOW")[0]!)).toBeNull();
  });
});

describe("X.05 accessible name and overlap fixes", () => {
  const button = (over: Partial<Node> = {}, label: Node | null = text("l", { parent_id: parseId("b"), paint: solid(0, 0, 0) }, "Kup teraz")) =>
    doc(
      [node("b", { kind: "frame", name: "", semantic_role: "button", children: label ? [parseId("l")] : [], ...over }), ...(label ? [label] : [])],
      ["b"],
    );

  it("names a control from its own visible label", () => {
    const d = button();
    const issue = issuesOf(d, "KEYBOARD_PATH_MISSING")[0]!;
    expect(issue).toBeDefined();
    const fix = proposeAutoFix(d, issue)!;
    expect(fix.changes).toEqual([{ nodeId: "b", nodeName: "", property: "accessible_name", before: "", after: "Kup teraz" }]);
    const fixed = applyAll(d, fix.operations).getDocument();
    expect(issuesOf(fixed, "KEYBOARD_PATH_MISSING")).toEqual([]);
    expect(proposeAutoFix(fixed, issue)).toBeNull(); // idempotent
  });

  it("offers no name when there is nothing to take it from", () => {
    const iconOnly = button({}, null);
    expect(proposeAutoFix(iconOnly, issuesOf(iconOnly, "KEYBOARD_PATH_MISSING")[0]!)).toBeNull();
    const hiddenLabel = button({}, text("l", { parent_id: parseId("b"), visible: false }, "Hidden"));
    expect(proposeAutoFix(hiddenLabel, issuesOf(hiddenLabel, "KEYBOARD_PATH_MISSING")[0]!)).toBeNull();
    const locked = button({ locked: true });
    expect(proposeAutoFix(locked, issuesOf(locked, "KEYBOARD_PATH_MISSING")[0]!)).toBeNull();
  });

  it("shifts the lower of two overlapping texts (existing safe correction) and refuses locked ones", () => {
    const a = text("a", { geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, paint: solid(0, 0, 0) });
    const b = text("b", { geometry: { x: 0, y: 20, width: 200, height: 40, rotation: 0 }, paint: solid(0, 0, 0) });
    const d = doc([a, b], ["a", "b"]);
    const issue = issuesOf(d, "TEXT_OVERLAP")[0]!;
    const fix = proposeAutoFix(d, issue)!;
    expect(fix.kind).toBe("text-overlap");
    expect(fix.changes[0]).toMatchObject({ nodeId: "b", property: "position_y", before: "20", after: "52" });
    expect(issuesOf(applyAll(d, fix.operations).getDocument(), "TEXT_OVERLAP")).toEqual([]);
    const lockedDoc = doc([a, { ...b, locked: true }], ["a", "b"]);
    expect(proposeAutoFix(lockedDoc, issuesOf(lockedDoc, "TEXT_OVERLAP")[0]!)).toBeNull();
  });

  it("offers no fix for findings without a deterministic one (clipping, overflow, missing asset, states)", () => {
    const parent = node("p", { kind: "frame", layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", justify: "start" } as never, children: [parseId("c")], geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 } });
    const child = text("c", { parent_id: parseId("p"), geometry: { x: 0, y: 0, width: 300, height: 40, rotation: 0 }, paint: solid(0, 0, 0) });
    const d = doc([parent, child], ["p"]);
    const report = auditDocument(d, { assetHashes: [] });
    const withoutFix = report.issues.filter((i) => ["TEXT_CLIPPED", "OVERFLOW_HORIZONTAL", "OVERFLOW_BOTH", "MISSING_ASSET"].includes(i.ruleId));
    expect(withoutFix.length).toBeGreaterThan(0);
    for (const issue of withoutFix) expect(proposeAutoFix(d, issue)).toBeNull();
  });
});

describe("X.05 one revision, one undo, re-audit", () => {
  function messy(): Document {
    const label = text("l", { parent_id: parseId("b"), paint: solid(0, 0, 0) }, "Kup teraz");
    const btn = node("b", { kind: "frame", name: "", semantic_role: "button", children: [parseId("l")], geometry: { x: 0, y: 100, width: 100, height: 40, rotation: 0 } });
    const grey = text("g", { paint: solid(0x77, 0x77, 0x77), geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 } });
    const top = text("o1", { paint: solid(0, 0, 0), geometry: { x: 0, y: 200, width: 100, height: 40, rotation: 0 } });
    const low = text("o2", { paint: solid(0, 0, 0), geometry: { x: 0, y: 220, width: 100, height: 40, rotation: 0 } });
    return doc([btn, label, grey, top, low], ["g", "b", "o1", "o2"]);
  }

  it("applies all chosen fixes as one revision; one undo restores the document byte for byte", () => {
    const d = messy();
    const before = auditDocument(d);
    const proposals = before.issues.map((i) => proposeAutoFix(d, i)).filter((p): p is NonNullable<typeof p> => p !== null);
    expect(proposals.map((p) => p.kind).sort()).toEqual(["accessible-name", "contrast", "text-overlap"]);
    const batch = buildFixBatch(proposals);
    expect(batch.operations).toHaveLength(3);
    expect(batch.skipped).toEqual([]);

    const store = new DocumentStore({ document: structuredClone(d) as Document, defaultActor: createOwnerActor("owner-1") });
    const result = store.applyBatch({ expected_revision: 1, operations: batch.operations, actor: createOwnerActor("owner-1") });
    expect(result.ok).toBe(true);
    expect(store.getRevision()).toBe(2); // ONE revision for three fixes

    const after = auditDocument(store.getDocument());
    const cmp = compareAudits(before, after);
    expect(cmp.resolved.map(issueKey).sort()).toEqual(
      ["CONTRAST_LOW:g", "KEYBOARD_PATH_MISSING:b", "TEXT_OVERLAP:o1,o2"].sort(),
    );
    expect(cmp.remaining).toEqual([]);
    expect(cmp.introduced).toEqual([]);

    const undone = store.undo({ expected_revision: 2 });
    expect(undone.ok).toBe(true);
    expect(canonicalJson(store.getDocument().manifest.pages)).toBe(canonicalJson(d.manifest.pages));
    expect(auditDocument(store.getDocument()).issues.map(issueKey).sort()).toEqual(before.issues.map(issueKey).sort());
  });

  it("merges patches on one layer into one operation and skips a conflicting choice", () => {
    const d = doc([text("t", { paint: solid(0xcc, 0xcc, 0xcc) })], ["t"]);
    const colourFix = proposeAutoFix(d, auditDocument(d).issues[0]!)!;
    const rename: typeof colourFix = {
      ...colourFix,
      id: "rename",
      kind: "accessible-name",
      operations: [{ kind: "UpdateNode", id: parseId("t"), patch: { name: "Hello" } }],
    };
    const rival: typeof colourFix = {
      ...colourFix,
      id: "rival",
      operations: [{ kind: "UpdateNode", id: parseId("t"), patch: { paint: solid(1, 1, 1) } }],
    };
    const batch = buildFixBatch([colourFix, rename, rival]);
    // Colour and name are different properties of one layer: one merged UpdateNode. The rival sets
    // the same property to another value: skipped, reported.
    expect(batch.operations).toHaveLength(1);
    expect(Object.keys((batch.operations[0] as { patch: object }).patch).sort()).toEqual(["name", "paint"]);
    expect(batch.skipped).toEqual([{ id: "rival", reason: "conflict" }]);
    expect(batch.includedIds).toEqual([colourFix.id, "rename"]);
  });

  it("compareAudits lists what remains when a finding cannot be fixed", () => {
    const d = doc([text("t", { paint: solid(0x77, 0x77, 0x77) }), node("b", { kind: "frame", name: "", semantic_role: "button" })], ["t", "b"]);
    const before = auditDocument(d);
    const fixes = before.issues.map((i) => proposeAutoFix(d, i)).filter((p): p is NonNullable<typeof p> => p !== null);
    const store = applyAll(d, buildFixBatch(fixes).operations);
    const cmp = compareAudits(before, auditDocument(store.getDocument()));
    expect(cmp.resolved.map((i) => i.ruleId)).toEqual(["CONTRAST_LOW"]);
    expect(cmp.remaining.map((i) => i.ruleId)).toEqual(["KEYBOARD_PATH_MISSING"]); // no label to take a name from
  });
});

describe("M4-01.03 manual review state", () => {
  const imageFill = { id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "x", status: "ok" } };
  const overImage = (colour: Paint = solid(255, 255, 255)) =>
    doc([node("card", { kind: "frame", children: [parseId("t")], surface: { fills: [imageFill] } as never }), text("t", { parent_id: parseId("card"), paint: colour })], ["card"]);

  it("is neither pass nor fail: a manual-review finding with the reason, no CONTRAST_LOW", () => {
    const report = auditDocument(overImage());
    expect(report.issues.filter((i) => i.ruleId === "CONTRAST_LOW")).toEqual([]);
    const manual = report.issues.filter((i) => i.ruleId === "CONTRAST_MANUAL_REVIEW");
    expect(manual).toHaveLength(1);
    expect(manual[0]).toMatchObject({ severity: "info", nodeId: { value: "t" }, manualReview: { reason: "image_background" } });
    expect(manual[0]!.message).toMatch(/image/i);
    expect(evaluateTextContrast(overImage(), "t")).toMatchObject({ status: "manual", reason: "image_background" });
    // No fix is ever offered for it.
    expect(proposeAutoFix(overImage(), manual[0]!)).toBeNull();
  });

  it("also covers an image layer node and a gradient that crosses the threshold under the text", () => {
    const imageNode = doc(
      [node("f", { kind: "frame", children: [parseId("pic"), parseId("t")] }), node("pic", { kind: "image", parent_id: parseId("f"), asset_ref: "a" }), text("t", { parent_id: parseId("f"), paint: solid(255, 255, 255), geometry: { x: 10, y: 10, width: 50, height: 20, rotation: 0 } })],
      ["f"],
    );
    expect(issuesOf(imageNode, "CONTRAST_MANUAL_REVIEW")).toHaveLength(1);

    const stop = (offset: number, v: number) => ({ id: `s${offset}`, offset, color: { r: v, g: v, b: v, a: 255 } });
    const crossing = {
      id: "g", visible: true, opacity: 1, blend: "normal",
      paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [stop(0, 0), stop(1, 255)] } },
    };
    const d = doc(
      [node("f", { kind: "frame", children: [parseId("t")], geometry: { x: 0, y: 0, width: 400, height: 100, rotation: 0 }, surface: { fills: [crossing] } as never }), text("t", { parent_id: parseId("f"), paint: solid(255, 255, 255), geometry: { x: 0, y: 10, width: 400, height: 20, rotation: 0 } })],
      ["f"],
    );
    const found = auditDocument(d).issues.filter((i) => i.nodeId?.value === "t");
    expect(found.map((i) => i.ruleId)).toEqual(["CONTRAST_MANUAL_REVIEW"]);
    expect(found[0]!.manualReview!.reason).toBe("gradient_background");
  });

  it("stays until a person marks it reviewed; the mark records who and when and survives unrelated edits only", () => {
    const registry = new QualityDismissalRegistry();
    const d = overImage();
    const issue = auditDocument(d).issues.find((i) => i.ruleId === "CONTRAST_MANUAL_REVIEW")!;
    expect(registry.isDismissed(issue)).toBe(false);
    const record = registry.dismiss(issue, "manual-review", "local-owner");
    expect(record).toMatchObject({ actor: "local-owner", reason: "manual-review" });
    expect(Number.isNaN(Date.parse(record.dismissedAt))).toBe(false);

    // Unrelated edit elsewhere in the document: still reviewed.
    const edited = structuredClone(d) as Document;
    edited.manifest.revision = 5;
    edited.manifest.title = "Other title";
    const sameIssue = auditDocument(edited).issues.find((i) => i.ruleId === "CONTRAST_MANUAL_REVIEW")!;
    expect(sameIssue.evidence.snapshotHash).not.toBe(issue.evidence.snapshotHash);
    expect(registry.isDismissed(sameIssue)).toBe(true);
    expect(registry.recordFor(sameIssue)?.actor).toBe("local-owner");

    // The text colour changed: what was reviewed no longer holds.
    const recoloured = overImage(solid(0, 0, 0));
    const changed = auditDocument(recoloured).issues.find((i) => i.ruleId === "CONTRAST_MANUAL_REVIEW")!;
    expect(registry.isDismissed(changed)).toBe(false);
  });

  it("survives the scoped review path the Review screen uses (the issue clone keeps the state)", () => {
    const d = overImage();
    const report = scopedReviewReport(createScopedReview(d, {}), d);
    const manual = report.issues.find((i) => i.ruleId === "CONTRAST_MANUAL_REVIEW")!;
    expect(manual.manualReview).toMatchObject({ reason: "image_background" });
    expect(manual.manualReview!.fingerprint.length).toBeGreaterThan(0);
  });
});
