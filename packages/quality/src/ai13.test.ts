// AI13 — incremental audit on edit: rules run for changed frames and their
// dependencies after the gesture; extending the Forma header with a fixed
// description reports both IDs and the 390 px intersection; a result from an
// older revision cannot remove a newer warning; merged result equals full audit.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  fromJson,
  parseId,
  type Document,
  type Node,
  type Token,
} from "@layouthero/core";
import {
  auditDocument,
  createIncrementalAuditState,
  mergeAuditOutcome,
  updateIncrementalAudit,
  type QualityIssue,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const formaBadPath = path.join(repo, "docs/production-plan/evidence/M2-01.03/forma-bad.json");
const formaExpectedPath = path.join(
  repo,
  "docs/production-plan/evidence/M2-01.03/forma-bad.expected.json",
);

interface FormaExpected {
  nodes: {
    header: { height: number };
    description: { height: number };
  };
}

function makeTextNode(
  id: string,
  parentId: string,
  geometry: { x: number; y: number; width: number; height: number },
  characters: string,
): Node {
  return {
    id: parseId(id),
    kind: "text",
    name: id,
    parent_id: parseId(parentId),
    children: [],
    visible: true,
    locked: false,
    geometry: { ...geometry, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: { characters, font_size: 16, font_id: "inter-regular-4.0" },
  };
}

function loadFormaBase(): { base: Document; measuredHeaderHeight: number; measuredDescriptionHeight: number } {
  const fixture = fromJson(fs.readFileSync(formaBadPath, "utf8"));
  const expected = JSON.parse(fs.readFileSync(formaExpectedPath, "utf8")) as FormaExpected;
  const measuredHeaderHeight = expected.nodes.header.height;
  const measuredDescriptionHeight = expected.nodes.description.height;
  const doc = structuredClone(fixture) as Document;
  doc.manifest.revision = 1;
  const page = doc.manifest.pages[0]!;
  const header = page.nodes.find((node) => node.id.value === "header")!;
  const description = page.nodes.find((node) => node.id.value === "description")!;
  // Revision 1: short "Forma" header measured with the pinned font (1 line = 38.71875 px at 32 px).
  header.text = { characters: "Forma", font_size: 32, font_id: "inter-regular-4.0" };
  header.geometry = { ...header.geometry, height: 38.71875 };
  description.geometry = { ...description.geometry, height: measuredDescriptionHeight };

  // Add a second unchanged frame with an existing text collision to prove
  // scoped recompute keeps unrelated issues and does not re-run their nodes.
  const otherFrame: Node = {
    id: parseId("other-frame"),
    kind: "frame",
    name: "Other frame",
    parent_id: null,
    children: [parseId("other-text-a"), parseId("other-text-b")],
    visible: true,
    locked: false,
    geometry: { x: 500, y: 0, width: 200, height: 200, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  const otherTextA = makeTextNode(
    "other-text-a",
    "other-frame",
    { x: 520, y: 20, width: 100, height: 20 },
    "Other A",
  );
  const otherTextB = makeTextNode(
    "other-text-b",
    "other-frame",
    { x: 530, y: 25, width: 100, height: 20 },
    "Other B",
  );
  page.nodes.push(otherFrame, otherTextA, otherTextB);
  page.ordered_root_ids.push(parseId("other-frame"));
  return { base: doc, measuredHeaderHeight, measuredDescriptionHeight };
}

function issueSignature(issue: QualityIssue): string {
  return JSON.stringify({
    ruleId: issue.ruleId,
    severity: issue.severity,
    nodeId: issue.nodeId?.value,
    nodeIds: issue.nodeIds?.map((id) => id.value),
    tokenId: issue.tokenId?.value,
    message: issue.message,
    fix: issue.fix,
    overlap: issue.overlap
      ? {
          node_ids: issue.overlap.node_ids.map((id) => id.value),
          x: issue.overlap.x,
          y: issue.overlap.y,
          width: issue.overlap.width,
          height: issue.overlap.height,
        }
      : undefined,
    evidence: issue.evidence,
  });
}

function sortedSignatures(issues: QualityIssue[]): string[] {
  return issues.map(issueSignature).sort();
}

describe("AI13 — incremental audit on edit", () => {
  it("extending the Forma header with fixed description reports both IDs and the 390 px intersection", () => {
    const { base, measuredHeaderHeight } = loadFormaBase();
    const initialState = createIncrementalAuditState(base);
    expect(initialState.revision).toBe(1);
    expect(
      initialState.entries.some(
        (entry) =>
          entry.issue.ruleId === "TEXT_OVERLAP" &&
          entry.issue.nodeIds?.some((id) => id.value === "header"),
      ),
    ).toBe(false);
    // Unrelated other frame collision is already in the base state.
    expect(
      initialState.entries.some(
        (entry) =>
          entry.issue.ruleId === "TEXT_OVERLAP" &&
          entry.issue.nodeIds?.map((id) => id.value).sort().join(",") === "other-text-a,other-text-b",
      ),
    ).toBe(true);

    const store = new DocumentStore({
      document: structuredClone(base) as Document,
      defaultActor: createOwnerActor("owner-1"),
    });
    const header = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((node) => node.id.value === "header")!;
    const gesture = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("header"),
          patch: {
            text: {
              characters: "Przedmioty, które zmieniają przestrzeń",
              font_size: 32,
              font_id: "inter-regular-4.0",
            },
            geometry: { ...header.geometry, height: measuredHeaderHeight },
          },
        },
      ],
      actor: createOwnerActor("owner-1"),
    });
    expect(gesture.ok).toBe(true);
    if (!gesture.ok) throw new Error(gesture.error.message);
    expect(store.getRevision()).toBe(2);

    const updated = updateIncrementalAudit(initialState, store.getDocument());
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error(updated.message);
    expect(updated.full_recompute).toBe(false);
    expect(updated.change.node_ids).toEqual(["header"]);
    expect(updated.recomputed_scopes).toContain("frame:forma");
    expect(updated.recomputed_scopes).not.toContain("frame:other-frame");
    expect(updated.recomputed_node_ids).toEqual(["description", "forma", "header"]);
    expect(updated.recomputed_node_ids).not.toContain("other-text-a");
    expect(updated.reused_issue_count).toBeGreaterThanOrEqual(1);

    // Both IDs and the verified 390 px intersection are reported.
    const overlap = updated.report.issues.find(
      (issue) =>
        issue.ruleId === "TEXT_OVERLAP" &&
        issue.nodeIds?.map((id) => id.value).includes("header") === true,
    );
    expect(overlap).toBeDefined();
    expect(overlap?.nodeIds?.map((id) => id.value)).toEqual(["header", "description"]);
    expect(overlap?.overlap).toMatchObject({
      x: 24,
      y: 80,
      width: 342,
      height: 21.4375,
    });
    expect(overlap?.overlap?.node_ids.map((id) => id.value)).toEqual(["header", "description"]);
    expect(overlap?.evidence.revision).toBe(2);
    // Header bottom = 24 + 77.4375 = 101.4375; description top = 80; intersection 80..101.4375.
    expect(24 + measuredHeaderHeight).toBe(101.4375);
    expect(overlap?.overlap?.y).toBe(80);
    expect(overlap?.overlap?.height).toBe(101.4375 - 80);

    // Merged result equals a full audit of the same revision.
    const full = auditDocument(store.getDocument());
    expect(sortedSignatures(updated.report.issues)).toEqual(sortedSignatures(full.issues));
    expect(updated.report.passed).toBe(full.passed);
    expect(updated.report.revision).toBe(2);

    // The unrelated other frame warning was reused, not dropped.
    expect(
      updated.report.issues.some(
        (issue) =>
          issue.ruleId === "TEXT_OVERLAP" &&
          issue.nodeIds?.map((id) => id.value).sort().join(",") === "other-text-a,other-text-b",
      ),
    ).toBe(true);
  });

  it("runs changed token dependency frames and matches the full audit", () => {
    const { base } = loadFormaBase();
    const doc = structuredClone(base) as Document;
    const token: Token = {
      id: parseId("token-brand"),
      name: "Brand color",
      kind: { kind: "color" },
      value: { r: 16, g: 185, b: 129, a: 1 },
      alias: null,
    };
    doc.tokens.push(token);
    const header = doc.manifest.pages[0]!.nodes.find((node) => node.id.value === "header")!;
    header.token_bindings = { fill: parseId("token-brand") };

    const initialState = createIncrementalAuditState(doc);
    const store = new DocumentStore({
      document: structuredClone(doc) as Document,
      defaultActor: createOwnerActor("owner-1"),
    });
    const applied = store.applyBatch({
      expected_revision: 1,
      operations: [
        {
          kind: "UpdateToken",
          id: parseId("token-brand"),
          patch: { value: { r: 29, g: 78, b: 216, a: 1 } },
        },
      ],
      actor: createOwnerActor("owner-1"),
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.error.message);

    const updated = updateIncrementalAudit(initialState, store.getDocument());
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error(updated.message);
    expect(updated.change.token_ids).toEqual(["token-brand"]);
    expect(updated.recomputed_scopes).toEqual(["frame:forma", "token:token-brand"]);
    expect(updated.recomputed_node_ids).toEqual(["description", "forma", "header"]);

    const full = auditDocument(store.getDocument());
    expect(sortedSignatures(updated.report.issues)).toEqual(sortedSignatures(full.issues));
  });

  it("keeps one finding for a missing font and one per theme for a token without a value that several frames share", () => {
    const { base } = loadFormaBase();
    const doc = structuredClone(base) as Document;
    doc.tokens.push({
      id: parseId("token-ink"), name: "Ink", kind: { kind: "color" }, value: null, alias: null,
    });
    const nodes = doc.manifest.pages[0]!.nodes;
    const shared = ["header", "other-text-a"];
    for (const id of shared) {
      const node = nodes.find((entry) => entry.id.value === id)!;
      node.text = { ...node.text!, font_id: "missing-font" };
      node.token_bindings = { fill: parseId("token-ink") };
    }
    const plain = (issues: QualityIssue[]) => issues.map(({ evidence: _e, ...issue }) => canonicalJson(issue)).sort();
    const next = (from: Document, change: (header: Node) => void) => {
      const copy = structuredClone(from) as Document;
      copy.manifest.revision += 1;
      change(copy.manifest.pages[0]!.nodes.find((entry) => entry.id.value === "header")!);
      return copy;
    };
    let state = createIncrementalAuditState(doc);
    const steps: Array<(header: Node) => void> = [
      (header) => { header.geometry = { ...header.geometry, x: 5000 }; },
      (header) => { header.text = { ...header.text!, font_id: "inter-regular-4.0" }; delete header.token_bindings; },
      (header) => { header.text = { ...header.text!, font_id: "missing-font" }; header.token_bindings = { fill: parseId("token-ink") }; },
    ];
    let current = doc;
    for (const [index, step] of steps.entries()) {
      current = next(current, step);
      const updated = updateIncrementalAudit(state, current);
      if (!updated.ok) throw new Error(updated.message);
      state = updated.state;
      expect(updated.full_recompute).toBe(false);
      expect(plain(updated.report.issues)).toEqual(plain(auditDocument(current).issues));
      const fonts = updated.report.issues.filter((issue) => issue.ruleId === "MISSING_FONT");
      expect(fonts.map((issue) => issue.nodeIds!.map((id) => id.value).sort())).toEqual([index === 1 ? ["other-text-a"] : shared]);
      expect(updated.report.issues.filter((issue) => issue.ruleId === "TOKEN_UNRESOLVED")).toHaveLength(2);
      if (index === 0) expect(updated.report.issues.some((issue) => issue.clippedEdges)).toBe(true);
    }
  });
});

describe("AI13 — older revision result cannot remove a newer warning", () => {
  it("rejects stale incremental updates and stale merged outcomes while keeping the new warning", () => {
    const { base, measuredHeaderHeight } = loadFormaBase();
    const initialState = createIncrementalAuditState(base);
    expect(canonicalJson(initialState.fingerprints.nodes.header)).toContain("Forma");

    const next = structuredClone(base) as Document;
    next.manifest.revision = 2;
    next.manifest.updated_at = "2026-12-19T00:00:02Z";
    const header = next.manifest.pages[0]!.nodes.find((node) => node.id.value === "header")!;
    header.text = {
      characters: "Przedmioty, które zmieniają przestrzeń",
      font_size: 32,
      font_id: "inter-regular-4.0",
    };
    header.geometry = { ...header.geometry, height: measuredHeaderHeight };
    const updated = updateIncrementalAudit(initialState, next);
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error(updated.message);
    const newState = updated.state;
    expect(
      newState.entries.some(
        (entry) =>
          entry.issue.ruleId === "TEXT_OVERLAP" &&
          entry.issue.nodeIds?.map((id) => id.value).includes("header") === true,
      ),
    ).toBe(true);

    // An older document revision cannot replace the newer state.
    const staleUpdate = updateIncrementalAudit(newState, base);
    expect(staleUpdate.ok).toBe(false);
    if (!staleUpdate.ok) {
      expect(staleUpdate.code).toBe("STALE_REVISION");
      expect(staleUpdate.message).toContain("revision 1");
      expect(staleUpdate.message).toContain("revision 2");
    }
    expect(staleUpdate.state).toBe(newState);
    expect(
      staleUpdate.state.entries.some(
        (entry) =>
          entry.issue.ruleId === "TEXT_OVERLAP" &&
          entry.issue.nodeIds?.map((id) => id.value).includes("header") === true,
      ),
    ).toBe(true);

    // Merging an older-revision outcome (which has no overlap warning) is rejected.
    const staleMerge = mergeAuditOutcome(newState, initialState);
    expect(staleMerge.ok).toBe(false);
    if (!staleMerge.ok) {
      expect(staleMerge.code).toBe("STALE_REVISION");
      expect(staleMerge.state).toBe(newState);
    }
    expect(
      staleMerge.state.entries.some(
        (entry) =>
          entry.issue.ruleId === "TEXT_OVERLAP" &&
          entry.issue.nodeIds?.map((id) => id.value).includes("header") === true,
      ),
    ).toBe(true);
    expect(
      initialState.entries.some(
        (entry) =>
          entry.issue.ruleId === "TEXT_OVERLAP" &&
          entry.issue.nodeIds?.map((id) => id.value).includes("header") === true,
      ),
    ).toBe(false);
  });
});
