// GO16 — product page content. Every claim is derived from code or tied to a
// repo evidence file; a feature appears as available only when the GO07
// feature map says it is implemented or experimental. Nothing here is
// deployed: the page is part of the local build.

import {
  WORKSPACE_ACTION_INVENTORY,
  inventorySummary,
  type WorkspaceAction,
} from "../workspaceFeatureMap";
import { FIRST_FIFTEEN_STEPS, type FirstFifteenStep } from "../firstFifteenMinutes";
import { localizedFields, translateNow } from "../../i18n/index.ts";
import type { MessageKey } from "../../i18n/pl.ts";

export const REPOSITORY_URL = "https://github.com/layouthero/layouthero";

/** Status line shown at the top of the page. Changing it needs matching evidence. */
export const PRODUCT_STATUS = localizedFields(
  { stage: "pre-alpha" as const },
  { label: "productContent.status" },
);

/**
 * What a person gets from the app, in the order of the work. `actions` are entries of the feature map the
 * sentence stands on; a test keeps every one of them implemented, so a benefit is never a promise.
 */
export const PRODUCT_BENEFITS = [
  { id: "canvas", title: "productContent.benefit.canvas.title", body: "productContent.benefit.canvas.body", actions: [] },
  { id: "widths", title: "productContent.benefit.widths.title", body: "productContent.benefit.widths.body", actions: [] },
  { id: "play", title: "productContent.benefit.play.title", body: "productContent.benefit.play.body", actions: [] },
  { id: "audit", title: "productContent.benefit.audit.title", body: "productContent.benefit.audit.body", actions: ["review-run-quality-audit"] },
  { id: "files", title: "productContent.benefit.files.title", body: "productContent.benefit.files.body", actions: ["deliver-generate-export", "deliver-download-bundle-file"] },
  { id: "local", title: "productContent.benefit.local.title", body: "productContent.benefit.local.body", actions: [] },
] as const satisfies readonly { id: string; title: MessageKey; body: MessageKey; actions: readonly string[] }[];

// --- distribution ---------------------------------------------------------------

/** A downloadable build, as far as the project can honestly offer one. */
export interface InstallerCandidate {
  url: string;
  version: string;
  sha256: string;
  /** Exact source commit of the build (SE02). */
  sourceCommit: string;
  /** GO15 gate of the release candidate this file belongs to. */
  rcGate: "OPEN" | "BLOCKED";
  /** An independent tester installed and opened a trial file (GO15 acceptance). */
  independentAcceptance: boolean;
}

export type DownloadState =
  | { kind: "none"; readonly reason: string }
  | { kind: "installer"; installer: InstallerCandidate };

/**
 * Only a complete, verified candidate becomes a download. Anything missing
 * (hash, commit, https URL, open RC gate, independent acceptance) falls back
 * to the honest "no installer" description.
 */
export function resolveDownload(candidate: InstallerCandidate | null): DownloadState {
  if (!candidate) {
    // `reason` is read at display time, so it follows the active locale.
    return { kind: "none", get reason() { return translateNow("productContent.download.noneReason"); } };
  }
  const problems: MessageKey[] = [];
  if (!candidate.url.startsWith("https://")) problems.push("productContent.download.problem.notHttps");
  if (!/^[0-9a-f]{64}$/.test(candidate.sha256)) problems.push("productContent.download.problem.noSha");
  if (!/^[0-9a-f]{40}$/.test(candidate.sourceCommit)) problems.push("productContent.download.problem.noCommit");
  if (candidate.rcGate !== "OPEN") problems.push("productContent.download.problem.gate");
  if (!candidate.independentAcceptance) problems.push("productContent.download.problem.noAcceptance");
  if (problems.length > 0) {
    return {
      kind: "none",
      get reason() {
        return translateNow("productContent.download.notReady", {
          problems: problems.map((key) => translateNow(key)).join("; "),
        });
      },
    };
  }
  return { kind: "installer", installer: candidate };
}

/** Current state of the project: no installer has been released. */
export const CURRENT_INSTALLER: InstallerCandidate | null = null;

// --- supported systems ----------------------------------------------------------

export type SupportLevel = "verified" | "untested" | "unavailable";

export interface SystemRow {
  id: string;
  label: string;
  labelKey: MessageKey;
  level: SupportLevel;
  note: string;
  noteKey: MessageKey;
  /** Repo-relative evidence file, shown as text (not a link). */
  evidence: string | null;
}

export const SUPPORTED_SYSTEMS: readonly SystemRow[] = [
  localizedFields(
    { id: "desktop-chromium", level: "verified" as const, evidence: "docs/production-plan/evidence/M5-04/README.md" as string | null },
    { label: "productContent.system.chromium.label", note: "productContent.system.chromium.note" },
  ),
  localizedFields(
    { id: "desktop-firefox", level: "verified" as const, evidence: "docs/production-plan/evidence/M5-04/README.md" as string | null },
    { label: "productContent.system.firefox.label", note: "productContent.system.firefox.note" },
  ),
  localizedFields(
    { id: "desktop-safari", level: "untested" as const, evidence: "docs/production-plan/evidence/BROWSERS/README.md" as string | null },
    { label: "productContent.system.safari.label", note: "productContent.system.safari.note" },
  ),
  localizedFields(
    { id: "phone-layout", level: "verified" as const, evidence: "docs/production-plan/evidence/GO16/README.md" as string | null },
    { label: "productContent.system.phoneLayout.label", note: "productContent.system.phoneLayout.note" },
  ),
  localizedFields(
    { id: "phone-device", level: "untested" as const, evidence: null as string | null },
    { label: "productContent.system.phoneDevice.label", note: "productContent.system.phoneDevice.note" },
  ),
  localizedFields(
    { id: "native-apps", level: "unavailable" as const, evidence: null as string | null },
    { label: "productContent.system.native.label", note: "productContent.system.native.note" },
  ),
];

/** The same rows in one short sentence for each level. A message key; the page translates it. */
export const SYSTEMS_SUMMARY_KEYS = {
  verified: "productContent.systems.verified",
  untested: "productContent.systems.untested",
  unavailable: "productContent.systems.unavailable",
} as const satisfies Record<SystemRow["level"], MessageKey>;

// --- code terms -----------------------------------------------------------------

/** Message keys; the page translates them. */
export const CODE_TERMS_KEYS = [
  "productContent.code.1",
  "productContent.code.2",
  "productContent.code.3",
  "productContent.code.4",
] as const satisfies readonly MessageKey[];

// --- local work and services ----------------------------------------------------

/** Message keys; the page translates them. */
export const LOCAL_FACTS_KEYS = [
  "productContent.local.1",
  "productContent.local.2",
  "productContent.local.3",
] as const satisfies readonly MessageKey[];

/** Message keys; the page translates them. */
export const SERVICES_FACTS_KEYS = [
  "productContent.services.1",
  "productContent.services.2",
] as const satisfies readonly MessageKey[];

export interface FeatureRow {
  id: string;
  label: string;
  stage: WorkspaceAction["stage"];
  rollout: WorkspaceAction["rollout"];
}

function row(a: WorkspaceAction): FeatureRow {
  return { id: a.id, label: a.label, stage: a.stage, rollout: a.rollout };
}

/** Available now: everything the GO07 map marks implemented or experimental. */
export function availableFeatures(): FeatureRow[] {
  return WORKSPACE_ACTION_INVENTORY.filter((a) => a.active).map(row);
}

/** Not available: the GO07 map marks these planned. They never read as working. */
export function plannedFeatures(): FeatureRow[] {
  return WORKSPACE_ACTION_INVENTORY.filter((a) => !a.active).map(row);
}

export function featureCounts(): { total: number; active: number; planned: number } {
  const s = inventorySummary();
  return { total: s.total, active: s.active, planned: s.byRollout.planned };
}

/**
 * GO14 route matrix snapshot (docs/production-plan/evidence/GO14/route-matrix.json).
 * A test compares these numbers with the committed matrix so the page cannot drift.
 */
export const ROUTE_MATRIX_SNAPSHOT = {
  revision: "e97d2754",
  routes: { total: 65, pass: 0, partial: 58, fail: 0, unverified: 3, unavailable: 4 },
} as const;

// --- first session --------------------------------------------------------------

/** The real first-session path (GO08), as steps a person can follow now. */
export function firstSessionSteps(): readonly FirstFifteenStep[] {
  return FIRST_FIFTEEN_STEPS.filter((s) => !s.requiresHostedAi);
}

// --- links ----------------------------------------------------------------------

export type LinkKind = "internal" | "external";
export interface PageLink {
  id: string;
  kind: LinkKind;
  href: string;
  label: string;
  labelKey: MessageKey;
  purpose: "first-start" | "download" | "source" | "bug-report" | "security" | "docs";
}

export const BUILD_INSTRUCTIONS_COMMAND = "pnpm install --frozen-lockfile && pnpm --filter web run dev";

export const PRODUCT_PAGE_LINKS: readonly PageLink[] = [
  localizedFields({ id: "first-start", kind: "internal" as const, href: "/projects/new", purpose: "first-start" as const }, { label: "productContent.link.firstStart" }),
  localizedFields({ id: "starter-materials", kind: "internal" as const, href: "/starter-materials", purpose: "docs" as const }, { label: "productContent.link.starterMaterials" }),
  localizedFields({ id: "build-from-source", kind: "external" as const, href: `${REPOSITORY_URL}#development`, purpose: "download" as const }, { label: "productContent.link.buildFromSource" }),
  localizedFields({ id: "source", kind: "external" as const, href: REPOSITORY_URL, purpose: "source" as const }, { label: "productContent.link.source" }),
  localizedFields({ id: "license", kind: "external" as const, href: `${REPOSITORY_URL}/blob/main/LICENSING.md`, purpose: "source" as const }, { label: "productContent.link.license" }),
  localizedFields({ id: "bug-report", kind: "external" as const, href: `${REPOSITORY_URL}/issues/new?template=bug_report.yml`, purpose: "bug-report" as const }, { label: "productContent.link.bugReport" }),
  localizedFields({ id: "security", kind: "external" as const, href: `${REPOSITORY_URL}/security/advisories/new`, purpose: "security" as const }, { label: "productContent.link.security" }),
];

/** Problems with the links: external ones must stay inside the project repository, https only. */
export function validatePageLinks(links: readonly PageLink[] = PRODUCT_PAGE_LINKS, knownRoutes: readonly string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const link of links) {
    if (seen.has(link.id)) problems.push(`${link.id}: duplicate id`);
    seen.add(link.id);
    if (link.kind === "internal") {
      if (!link.href.startsWith("/") || !knownRoutes.includes(link.href.split("?")[0]!)) {
        problems.push(`${link.id}: ${link.href} is not a route of the app`);
      }
    } else if (!(link.href === REPOSITORY_URL || link.href.startsWith(`${REPOSITORY_URL}/`) || link.href.startsWith(`${REPOSITORY_URL}#`))) {
      problems.push(`${link.id}: ${link.href} points outside the project repository`);
    }
  }
  for (const purpose of ["first-start", "download", "source", "bug-report"] as const) {
    if (!links.some((l) => l.purpose === purpose)) problems.push(`no link for ${purpose}`);
  }
  return problems;
}
