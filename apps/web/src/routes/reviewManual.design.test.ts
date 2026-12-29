// The marks that accept a VALUE_NOT_LINKED finding name it by `design.review.rule`, not by the rule id.
import { describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseDocumentJson, parseId, type Document, type Node } from "@layouthero/core";
import { auditDocument, type QualityIssue } from "@layouthero/quality";
import { RED, apply, layer } from "../../../../packages/core/src/colorChange.fixture.ts";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import { designReviewRecord, markDesignReview, revokeDesignReview } from "./reviewManual.ts";

function empty(): Document {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Reviews", revision: 1,
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null,
      pages: [{ id: "page-1", name: "Main", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  }));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const create = (node: Node) => ({ kind: "CreateNode" as const, page_id: parseId("page-1"), node });
const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });

function project(document: Document): LocalProject {
  const commands = new DocumentStore({ document: structuredClone(document), defaultActor: createOwnerActor("owner-1") });
  const session = { getNamedPoints: () => [], markDirty: () => undefined, save: async () => ({ ok: true }) } as unknown as LocalProject["session"];
  return { opened: { projectId: "project" } as LocalProject["opened"], commands, session };
}

function finding(document: Document): QualityIssue {
  const found = auditDocument(document).issues.find((issue) => issue.ruleId === "VALUE_NOT_LINKED");
  if (!found?.design?.review) throw new Error("no design finding with a review mark");
  return found;
}

describe("design review marks", () => {
  it("marks a finding by its review rule and takes it back", () => {
    const document = apply(empty(),
      { kind: "CreateToken" as const, token: { id: parseId("Primary"), name: "Primary", kind: { kind: "color" as const }, value: RED, alias: null } },
      create(layer("one", { paint: solid(RED) })));
    const issue = finding(document);
    expect(issue.design!.review!.rule).toBe(`VALUE_NOT_LINKED ${issue.design!.key}`);
    expect(designReviewRecord(document, issue)).toBeUndefined();
    const host = project(document);
    const marked = markDesignReview(host, issue);
    expect(marked.ok).toBe(true);
    const after = (marked as { document: Document }).document;
    expect(designReviewRecord(after, issue)).toMatchObject({ rule: issue.design!.review!.rule });
    const back = revokeDesignReview(host, issue);
    expect(back.ok).toBe(true);
    expect((back as { document: Document }).document.quality_reviews ?? []).toHaveLength(0);
  });

  it("refuses a finding without review fields", () => {
    const issue = { ruleId: "VALUE_NOT_LINKED", severity: "info", message: "x", evidence: { revision: 1, snapshotHash: "sha256:x" } } as QualityIssue;
    expect(markDesignReview(project(empty()), issue).ok).toBe(false);
  });
});
