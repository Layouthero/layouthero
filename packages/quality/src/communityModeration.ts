// GO20 — Community moderation queue, role separation, takedown/appeal state
// machine, in-memory index, audit trail, and SE15 extension-revocation hook.
import { redactAuditString } from "@layouthero/permissions";
import type { CommunityPublication } from "./communityPublish";

export interface ExtensionTrustCheckPort {
  checkTarget(target: {
    extensionId: string;
    version: string;
    packageSha256?: string;
  }): { ok: true } | { ok: false; code: string; reason: string };
}

export type ModerationRole = "reporter" | "moderator" | "author" | "appeal_reviewer" | "public";

export type ModerationCaseStatus =
  | "reported"
  | "under_review"
  | "hidden"
  | "appeal_pending"
  | "restored"
  | "dismissed";

export interface ModerationActor {
  id: string;
  role: ModerationRole;
}

export interface ModerationAuditEntry {
  id: string;
  caseId: string;
  action: string;
  actorId: string;
  actorRole: ModerationRole;
  at: string;
  detail: string;
  /** Never exposed to authors when actor is a reporter. */
  reporterVisible: boolean;
}

export interface ModerationCase {
  id: string;
  publicationId: string;
  publicationAuthorId: string;
  status: ModerationCaseStatus;
  reason: string;
  createdAt: string;
  updatedAt: string;
  assignedModeratorId: string | null;
  reporterToken: string;
  appealNote: string | null;
}

export interface IndexedPublication {
  publicationId: string;
  slug: string;
  title: string;
  authorId: string;
  visibility: "listed" | "hidden";
  bundledExtensions: Array<{ extensionId: string; version: string; packageSha256?: string }>;
}

export type ModerationErrorCode =
  | "CONFLICT_OF_INTEREST"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "INVALID_TRANSITION"
  | "REPORTER_IDENTITY_LEAK";

export type ModerationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: ModerationErrorCode; reason: string };

export interface CommunityIndexView {
  publicationId: string;
  slug: string;
  title: string;
  visibility: "listed" | "hidden";
}

export interface AuthorVisibleAudit {
  entries: Array<{ action: string; at: string; detail: string }>;
}

function nowIso(): string {
  return new Date().toISOString();
}

let auditCounter = 0;
function nextAuditId(): string {
  auditCounter += 1;
  return `audit-${auditCounter}`;
}

let caseCounter = 0;
function nextCaseId(): string {
  caseCounter += 1;
  return `case-${caseCounter}`;
}

export interface CommunityModerationHub {
  registerPublication(input: {
    publication: CommunityPublication;
    slug: string;
    title: string;
    authorId: string;
  }): IndexedPublication;
  report(actor: ModerationActor, input: { publicationId: string; reason: string }): ModerationResult<ModerationCase>;
  assignModerator(
    actor: ModerationActor,
    input: { caseId: string; moderatorId: string },
  ): ModerationResult<ModerationCase>;
  decideTakedown(
    actor: ModerationActor,
    input: { caseId: string; hide: boolean; note: string },
  ): ModerationResult<ModerationCase>;
  submitAppeal(
    actor: ModerationActor,
    input: { caseId: string; note: string },
  ): ModerationResult<ModerationCase>;
  resolveAppeal(
    actor: ModerationActor,
    input: { caseId: string; restore: boolean; note: string },
  ): ModerationResult<ModerationCase>;
  search(actor: ModerationActor, query: string): ModerationResult<CommunityIndexView[]>;
  resolveDirectLink(actor: ModerationActor, slug: string): ModerationResult<CommunityIndexView>;
  authorAudit(actor: ModerationActor, publicationId: string): ModerationResult<AuthorVisibleAudit>;
  getCase(caseId: string): ModerationCase | null;
  listAudit(): ModerationAuditEntry[];
  enforceExtensionRevocations(trust: ExtensionTrustCheckPort): ModerationResult<{ hidden: string[] }>;
}

export function createCommunityModerationHub(): CommunityModerationHub {
  const index = new Map<string, IndexedPublication>();
  const cases = new Map<string, ModerationCase>();
  const audit: ModerationAuditEntry[] = [];

  const record = (
    caseId: string,
    action: string,
    actor: ModerationActor,
    detail: string,
    reporterVisible: boolean,
  ) => {
    audit.push({
      id: nextAuditId(),
      caseId,
      action,
      actorId: actor.id,
      actorRole: actor.role,
      at: nowIso(),
      detail: redactAuditString(detail),
      reporterVisible,
    });
  };

  const getPub = (publicationId: string): IndexedPublication | null =>
    index.get(publicationId) ?? null;

  const assertModeratorNotAuthor = (
    moderatorId: string,
    publicationAuthorId: string,
  ): ModerationResult<never> | null => {
    if (moderatorId === publicationAuthorId) {
      return {
        ok: false,
        code: "CONFLICT_OF_INTEREST",
        reason: "moderators cannot review their own publication",
      };
    }
    return null;
  };

  return {
    registerPublication(input) {
      const entry: IndexedPublication = {
        publicationId: input.publication.manifest.publicationId,
        slug: input.slug,
        title: input.title,
        authorId: input.authorId,
        visibility: "listed",
        bundledExtensions: input.publication.manifest.bundledExtensions,
      };
      index.set(entry.publicationId, entry);
      return entry;
    },

    report(actor, input) {
      if (actor.role !== "reporter") {
        return { ok: false, code: "FORBIDDEN", reason: "only reporters may file reports" };
      }
      const pub = getPub(input.publicationId);
      if (!pub) {
        return { ok: false, code: "NOT_FOUND", reason: "publication is not indexed" };
      }
      const reporterToken = `rpt-${actor.id}-${Date.now()}`;
      const created: ModerationCase = {
        id: nextCaseId(),
        publicationId: input.publicationId,
        publicationAuthorId: pub.authorId,
        status: "reported",
        reason: redactAuditString(input.reason.trim()),
        createdAt: nowIso(),
        updatedAt: nowIso(),
        assignedModeratorId: null,
        reporterToken,
        appealNote: null,
      };
      cases.set(created.id, created);
      record(
        created.id,
        "report_filed",
        { id: "redacted-reporter", role: "reporter" },
        `reason: ${created.reason}`,
        true,
      );
      return { ok: true, value: created };
    },

    assignModerator(actor, input) {
      if (actor.role !== "moderator" && actor.role !== "appeal_reviewer") {
        return { ok: false, code: "FORBIDDEN", reason: "insufficient role to assign moderators" };
      }
      const c = cases.get(input.caseId);
      if (!c) return { ok: false, code: "NOT_FOUND", reason: "case not found" };
      const conflict = assertModeratorNotAuthor(input.moderatorId, c.publicationAuthorId);
      if (conflict) return conflict;
      c.assignedModeratorId = input.moderatorId;
      c.status = "under_review";
      c.updatedAt = nowIso();
      record(c.id, "moderator_assigned", actor, `moderator=${input.moderatorId}`, true);
      return { ok: true, value: { ...c } };
    },

    decideTakedown(actor, input) {
      if (actor.role !== "moderator") {
        return { ok: false, code: "FORBIDDEN", reason: "only moderators may decide takedowns" };
      }
      const c = cases.get(input.caseId);
      if (!c) return { ok: false, code: "NOT_FOUND", reason: "case not found" };
      const conflict = assertModeratorNotAuthor(actor.id, c.publicationAuthorId);
      if (conflict) return conflict;
      if (c.status !== "under_review" && c.status !== "reported") {
        return { ok: false, code: "INVALID_TRANSITION", reason: `cannot takedown from status ${c.status}` };
      }
      const pub = getPub(c.publicationId);
      if (!pub) return { ok: false, code: "NOT_FOUND", reason: "publication missing from index" };
      if (input.hide) {
        pub.visibility = "hidden";
        c.status = "hidden";
      } else {
        c.status = "dismissed";
      }
      c.updatedAt = nowIso();
      record(c.id, input.hide ? "takedown_hidden" : "report_dismissed", actor, input.note, true);
      return { ok: true, value: { ...c } };
    },

    submitAppeal(actor, input) {
      if (actor.role !== "author") {
        return { ok: false, code: "FORBIDDEN", reason: "only the author may appeal" };
      }
      const c = cases.get(input.caseId);
      if (!c) return { ok: false, code: "NOT_FOUND", reason: "case not found" };
      if (actor.id !== c.publicationAuthorId) {
        return { ok: false, code: "FORBIDDEN", reason: "author id does not match publication" };
      }
      if (c.status !== "hidden") {
        return { ok: false, code: "INVALID_TRANSITION", reason: "appeal requires hidden status" };
      }
      c.status = "appeal_pending";
      c.appealNote = redactAuditString(input.note.trim());
      c.updatedAt = nowIso();
      record(c.id, "appeal_submitted", actor, c.appealNote, true);
      return { ok: true, value: { ...c } };
    },

    resolveAppeal(actor, input) {
      if (actor.role !== "appeal_reviewer") {
        return { ok: false, code: "FORBIDDEN", reason: "only appeal reviewers may resolve appeals" };
      }
      const c = cases.get(input.caseId);
      if (!c) return { ok: false, code: "NOT_FOUND", reason: "case not found" };
      const conflict = assertModeratorNotAuthor(actor.id, c.publicationAuthorId);
      if (conflict) return conflict;
      if (c.status !== "appeal_pending") {
        return { ok: false, code: "INVALID_TRANSITION", reason: "case is not awaiting appeal review" };
      }
      const pub = getPub(c.publicationId);
      if (!pub) return { ok: false, code: "NOT_FOUND", reason: "publication missing from index" };
      if (input.restore) {
        pub.visibility = "listed";
        c.status = "restored";
      } else {
        c.status = "hidden";
      }
      c.updatedAt = nowIso();
      record(c.id, input.restore ? "appeal_restored" : "appeal_denied", actor, input.note, true);
      return { ok: true, value: { ...c } };
    },

    search(actor, query) {
      const q = query.trim().toLowerCase();
      const hits: CommunityIndexView[] = [];
      for (const pub of index.values()) {
        if (pub.visibility === "hidden" && actor.role === "public") continue;
        if (
          pub.title.toLowerCase().includes(q) ||
          pub.slug.toLowerCase().includes(q) ||
          pub.publicationId.toLowerCase().includes(q)
        ) {
          hits.push({
            publicationId: pub.publicationId,
            slug: pub.slug,
            title: pub.title,
            visibility: pub.visibility,
          });
        }
      }
      return { ok: true, value: hits };
    },

    resolveDirectLink(actor, slug) {
      const pub = [...index.values()].find((p) => p.slug === slug);
      if (!pub) return { ok: false, code: "NOT_FOUND", reason: "unknown slug" };
      if (pub.visibility === "hidden" && actor.role === "public") {
        return { ok: false, code: "NOT_FOUND", reason: "publication not available" };
      }
      return {
        ok: true,
        value: {
          publicationId: pub.publicationId,
          slug: pub.slug,
          title: pub.title,
          visibility: pub.visibility,
        },
      };
    },

    authorAudit(actor, publicationId) {
      if (actor.role !== "author") {
        return { ok: false, code: "FORBIDDEN", reason: "author-only audit view" };
      }
      const pub = getPub(publicationId);
      if (!pub || pub.authorId !== actor.id) {
        return { ok: false, code: "FORBIDDEN", reason: "not the publication author" };
      }
      const related = audit.filter((e) => {
        const c = cases.get(e.caseId);
        return c?.publicationId === publicationId;
      });
      for (const e of related) {
        if (e.actorRole === "reporter" && e.actorId !== "redacted-reporter") {
          return {
            ok: false,
            code: "REPORTER_IDENTITY_LEAK",
            reason: "audit pipeline misconfigured: reporter id present in author view",
          };
        }
      }
      const entries = related
        .filter((e) => e.reporterVisible)
        .map((e) => ({
          action: e.action,
          at: e.at,
          detail: e.detail.replace(/rpt-[^\s]+/g, "[reporter-redacted]"),
        }));
      return { ok: true, value: { entries } };
    },

    getCase(caseId) {
      const c = cases.get(caseId);
      return c ? { ...c } : null;
    },

    listAudit() {
      return [...audit];
    },

    enforceExtensionRevocations(trust) {
      const hidden: string[] = [];
      for (const pub of index.values()) {
        if (pub.visibility === "hidden") continue;
        for (const ext of pub.bundledExtensions) {
          const check = trust.checkTarget({
            extensionId: ext.extensionId,
            version: ext.version,
            packageSha256: ext.packageSha256,
          });
          if (!check.ok) {
            pub.visibility = "hidden";
            hidden.push(pub.publicationId);
            const synthetic: ModerationActor = { id: "se15-trust", role: "moderator" };
            record(
              `revocation-${pub.publicationId}`,
              "extension_revocation_takedown",
              synthetic,
              `${check.code}: ${check.reason}`,
              true,
            );
            break;
          }
        }
      }
      return { ok: true, value: { hidden } };
    },
  };
}

export function renderModerationCaseRegister(cases: ModerationCase[], audit: ModerationAuditEntry[]): string {
  const lines = [
    "# GO20 — example moderation case register",
    "",
    "## Cases",
    "",
    "| id | publicationId | status | reason |",
    "|---|---|---|---|",
    ...cases.map((c) => `| ${c.id} | ${c.publicationId} | ${c.status} | ${c.reason} |`),
    "",
    "## Audit trail",
    "",
    "| at | caseId | action | role | detail |",
    "|---|---|---|---|---|",
    ...audit.map(
      (e) => `| ${e.at} | ${e.caseId} | ${e.action} | ${e.actorRole} | ${e.detail} |`,
    ),
  ];
  return lines.join("\n");
}