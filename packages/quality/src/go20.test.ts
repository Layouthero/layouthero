// GO20 — moderation queue, appeals, index visibility, SE15 revocation hook.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildCommunityPublication, type CommunityPublishInput } from "./communityPublish";
import {
  createCommunityModerationHub,
  renderModerationCaseRegister,
  type ModerationActor,
} from "./communityModeration";

const EVIDENCE_DIR = resolve(process.cwd(), "../../docs/production-plan/evidence/GO20");

async function fixturePublication() {
  const input: CommunityPublishInput = {
    publicationId: "pub-mod-001",
    author: { id: "author-alice", displayName: "Alice" },
    projectLicense: "MIT",
    document: {
      manifest: {
        format_version: 1,
        document_id: { value: "doc-mod" },
        project_id: { value: "proj-mod" },
        title: "Moderation Fixture",
        created_at: "2026-12-19T00:00:00.000Z",
        updated_at: "2026-12-19T00:00:00.000Z",
        pages: [
          {
            id: { value: "page-1" },
            name: "Page",
            nodes: [
              {
                id: { value: "root" },
                kind: "frame",
                name: "root",
                parent_id: null,
                children: [],
                visible: true,
                locked: false,
                geometry: { x: 0, y: 0, width: 320, height: 240, rotation: 0 },
                layout: { kind: "none" },
                size_mode: ["fixed", "fixed"],
                min: [0, 0],
                max: [10_000, 10_000],
                paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
                asset_ref: null,
                component_ref: null,
                overrides: {},
                semantic_role: null,
              },
            ],
            ordered_root_ids: [{ value: "root" }],
          },
        ],
        active_branch: null,
        revision: 1,
      },
      tokens: [],
      components: [],
    },
    manifest: { assets: {} },
    assets: {},
    assetRights: {},
    bundledExtensions: [{ extensionId: "acme.widget", version: "1.0.0" }],
  };
  const built = await buildCommunityPublication(input);
  if (!built.ok) throw new Error(built.reason);
  return built.publication;
}

const reporter: ModerationActor = { id: "reporter-42", role: "reporter" };
const moderator: ModerationActor = { id: "mod-bob", role: "moderator" };
const authorAlice: ModerationActor = { id: "author-alice", role: "author" };
const appealReviewer: ModerationActor = { id: "review-carol", role: "appeal_reviewer" };
const publicView: ModerationActor = { id: "public", role: "public" };

describe("GO20 — Moderation and appeals", () => {
  it("Acceptance: hide from search and direct link, restore after appeal", async () => {
    const hub = createCommunityModerationHub();
    const publication = await fixturePublication();
    hub.registerPublication({
      publication,
      slug: "fixture-design",
      title: "Fixture Design",
      authorId: "author-alice",
    });

    expect(hub.search(publicView, "fixture").ok).toBe(true);
    const listed = hub.search(publicView, "fixture");
    if (!listed.ok) throw new Error("search failed");
    expect(listed.value).toHaveLength(1);

    const report = hub.report(reporter, {
      publicationId: publication.manifest.publicationId,
      reason: "policy probe",
    });
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    expect(
      hub.assignModerator(moderator, { caseId: report.value.id, moderatorId: moderator.id }).ok,
    ).toBe(true);
    const takedown = hub.decideTakedown(moderator, {
      caseId: report.value.id,
      hide: true,
      note: "hidden pending review",
    });
    expect(takedown.ok).toBe(true);

    const searchHidden = hub.search(publicView, "fixture");
    if (!searchHidden.ok) throw new Error("search failed");
    expect(searchHidden.value).toHaveLength(0);

    const directHidden = hub.resolveDirectLink(publicView, "fixture-design");
    expect(directHidden.ok).toBe(false);

    const appeal = hub.submitAppeal(authorAlice, {
      caseId: report.value.id,
      note: "license clarified",
    });
    expect(appeal.ok).toBe(true);

    const restored = hub.resolveAppeal(appealReviewer, {
      caseId: report.value.id,
      restore: true,
      note: "appeal accepted",
    });
    expect(restored.ok).toBe(true);

    const searchAgain = hub.search(publicView, "fixture");
    if (!searchAgain.ok) throw new Error("search failed");
    expect(searchAgain.value).toHaveLength(1);

    const directOk = hub.resolveDirectLink(publicView, "fixture-design");
    expect(directOk.ok).toBe(true);

    if (process.env.GO20_WRITE === "1") {
      mkdirSync(EVIDENCE_DIR, { recursive: true });
      const cases = [report.value].map((c) => hub.getCase(c.id)!).filter(Boolean);
      writeFileSync(
        resolve(EVIDENCE_DIR, "case-register.md"),
        renderModerationCaseRegister(cases, hub.listAudit()),
      );
    }
  });

  it("Negative test: reporter identity is not exposed to the author", async () => {
    const hub = createCommunityModerationHub();
    const publication = await fixturePublication();
    hub.registerPublication({
      publication,
      slug: "hidden-report",
      title: "Hidden Report",
      authorId: "author-alice",
    });
    const report = hub.report(reporter, {
      publicationId: publication.manifest.publicationId,
      reason: "spam",
    });
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    hub.assignModerator(moderator, { caseId: report.value.id, moderatorId: moderator.id });
    hub.decideTakedown(moderator, { caseId: report.value.id, hide: true, note: "hide" });

    const audit = hub.authorAudit(authorAlice, publication.manifest.publicationId);
    expect(audit.ok).toBe(true);
    if (!audit.ok) return;
    const blob = JSON.stringify(audit.value.entries);
    expect(blob).not.toContain("reporter-42");
    expect(blob).not.toContain(report.value.reporterToken);
  });

  it("Negative test: author cannot moderate own publication", async () => {
    const hub = createCommunityModerationHub();
    const publication = await fixturePublication();
    hub.registerPublication({
      publication,
      slug: "self-mod",
      title: "Self mod",
      authorId: "author-alice",
    });
    const report = hub.report(reporter, {
      publicationId: publication.manifest.publicationId,
      reason: "test",
    });
    expect(report.ok).toBe(true);
    if (!report.ok) return;

    const selfMod: ModerationActor = { id: "author-alice", role: "moderator" };
    const assign = hub.assignModerator(moderator, {
      caseId: report.value.id,
      moderatorId: "author-alice",
    });
    expect(assign.ok).toBe(false);
    if (assign.ok) return;
    expect(assign.code).toBe("CONFLICT_OF_INTEREST");

    const takedown = hub.decideTakedown(selfMod, {
      caseId: report.value.id,
      hide: true,
      note: "self takedown",
    });
    expect(takedown.ok).toBe(false);
    if (takedown.ok) return;
    expect(takedown.code).toBe("CONFLICT_OF_INTEREST");
  });

  it("SE15 hook: revoked bundled extension hides publication from index", async () => {
    const hub = createCommunityModerationHub();
    const publication = await fixturePublication();
    hub.registerPublication({
      publication,
      slug: "ext-revoke",
      title: "Extension revoke",
      authorId: "author-alice",
    });

    const trust = {
      checkTarget: (target: { extensionId: string; version: string }) =>
        target.extensionId === "acme.widget" && target.version === "1.0.0"
          ? ({ ok: false, code: "VERSION_REVOKED", reason: "test withdrawal" } as const)
          : ({ ok: true } as const),
    };

    const enforced = hub.enforceExtensionRevocations(trust);
    expect(enforced.ok).toBe(true);
    if (!enforced.ok) return;
    expect(enforced.value.hidden).toContain(publication.manifest.publicationId);

    const search = hub.search(publicView, "ext");
    if (!search.ok) throw new Error("search failed");
    expect(search.value).toHaveLength(0);
  });
});