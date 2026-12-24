// RS19 — update channels (stable / beta): per-channel pinned signing keys, pinned minimum data
// version, explicit beta <-> stable switch with a project copy and preserved preferences.
// Builds on release.ts (Ed25519 verify, applySignedUpdate with backup/rollback) and core
// migrations. Only ephemeral test keys are used by tests; no update server is contacted.
import {
  CURRENT_DOCUMENT_FORMAT_VERSION,
  inspectRawDocumentForNewerFormat,
  migrateWithBackup,
  toJson,
  type NewerFormatNotice,
} from "@layouthero/core";
import {
  compareVersions,
  signPackage,
  verifyPackage,
  type InstalledState,
  type OsTargetId,
  type SignedPackage,
  type UpdateArchive,
  type UpdateManifest,
} from "./release";

export type UpdateChannel = "stable" | "beta";
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ["stable", "beta"];

export interface ChannelUpdateManifest extends UpdateManifest {
  channel: UpdateChannel;
  /** Newest project format_version this build opens for writing. */
  dataFormatVersion: number;
  /** Oldest project format_version this build migrates. */
  minDataFormatVersion: number;
}

/** Public key pinned in the client for one channel. Stable and beta never share a key. */
export interface ChannelPin {
  keyId: string;
  publicKeyPem: string;
}
export type ChannelTrust = Record<UpdateChannel, ChannelPin>;

export interface ChannelInstalledState extends InstalledState {
  channel: UpdateChannel;
  /** User preferences; the update flow never rewrites them. */
  preferences: Record<string, unknown>;
}

export type ChannelUpdateCode =
  | "OK"
  | "VERIFY_FAILED"
  | "MALFORMED_PAYLOAD"
  | "CHANNEL_MISMATCH"
  | "TARGET_MISMATCH"
  | "HOST_TOO_OLD"
  | "DOWNGRADE_REJECTED"
  | "DATA_TOO_NEW"
  | "DATA_TOO_OLD"
  | "DATA_UNREADABLE"
  | "CONFIRMATION_REQUIRED"
  | "SAME_CHANNEL"
  | "MIGRATION_FAILED"
  | "INSTALL_FAILED";

export interface ChannelUpdateOutcome {
  ok: boolean;
  code: ChannelUpdateCode;
  reason?: string;
  /** State after the call. Equal to the input state whenever ok is false. */
  state: ChannelInstalledState;
  /** Verbatim copy of every project taken before a channel switch changed anything. */
  projectCopy: Record<string, string> | null;
  /** Full pre-update state (projects and preferences) for rollback. */
  backup: ChannelInstalledState | null;
  migratedProjects: number;
  rolledBack: boolean;
  log: string[];
}

export function createSignedChannelUpdate(
  manifest: ChannelUpdateManifest,
  archive: UpdateArchive,
  privateKeyPem: string,
  keyId: string,
): SignedPackage {
  return signPackage(JSON.stringify({ manifest, archive }), privateKeyPem, keyId);
}

function cloneState(state: ChannelInstalledState): ChannelInstalledState {
  return {
    version: state.version,
    channel: state.channel,
    projects: { ...state.projects },
    preferences: structuredClone(state.preferences),
  };
}

function fail(
  state: ChannelInstalledState,
  code: ChannelUpdateCode,
  reason: string,
  log: string[],
  extra: Partial<ChannelUpdateOutcome> = {},
): ChannelUpdateOutcome {
  log.push(`${code}`);
  return {
    ok: false,
    code,
    reason,
    state: cloneState(state),
    projectCopy: null,
    backup: null,
    migratedProjects: 0,
    rolledBack: false,
    log,
    ...extra,
  };
}

interface Candidate {
  manifest: ChannelUpdateManifest;
  archive: UpdateArchive;
}


type Checked = { ok: true; candidate: Candidate } | { ok: false; outcome: ChannelUpdateOutcome };

function checkCandidate(
  state: ChannelInstalledState,
  signed: SignedPackage,
  channel: UpdateChannel,
  trust: ChannelTrust,
  hostTarget: OsTargetId,
  hostVersion: string,
  log: string[],
): Checked {
  const pin = trust[channel];
  const verified = verifyPackage(signed, pin.publicKeyPem, pin.keyId);
  if (!verified.ok) {
    return {
      ok: false,
      outcome: fail(state, "VERIFY_FAILED", `${verified.code}: ${verified.reason}`, log),
    };
  }
  log.push(`verify:${channel}:ok`);
  let parsed: Candidate;
  try {
    parsed = JSON.parse(signed.payload) as Candidate;
  } catch {
    return { ok: false, outcome: fail(state, "MALFORMED_PAYLOAD", "payload is not valid JSON", log) };
  }
  const m = parsed.manifest;
  if (
    !m ||
    typeof m.version !== "string" ||
    typeof m.minHostVersion !== "string" ||
    !Number.isInteger(m.dataFormatVersion) ||
    !Number.isInteger(m.minDataFormatVersion) ||
    !parsed.archive ||
    typeof parsed.archive.projects !== "object"
  ) {
    return { ok: false, outcome: fail(state, "MALFORMED_PAYLOAD", "manifest fields are missing", log) };
  }
  if (m.channel !== channel) {
    return {
      ok: false,
      outcome: fail(state, "CHANNEL_MISMATCH", `manifest is for '${m.channel}', expected '${channel}'`, log),
    };
  }
  if (m.target !== hostTarget) {
    return {
      ok: false,
      outcome: fail(state, "TARGET_MISMATCH", `update is for ${m.target}, host is ${hostTarget}`, log),
    };
  }
  const hostCmp = compareVersions(hostVersion, m.minHostVersion);
  if (hostCmp === null || hostCmp < 0) {
    return {
      ok: false,
      outcome: fail(state, "HOST_TOO_OLD", `needs host ${m.minHostVersion}, have ${hostVersion}`, log),
    };
  }
  // Pinned data-version window: refuse before anything is migrated or replaced.
  for (const [projectId, raw] of Object.entries(state.projects)) {
    const version = readFormatVersion(raw);
    if (version === null) {
      return {
        ok: false,
        outcome: fail(state, "DATA_UNREADABLE", `project '${projectId}' has no readable format_version`, log),
      };
    }
    if (version > m.dataFormatVersion) {
      return {
        ok: false,
        outcome: fail(
          state,
          "DATA_TOO_NEW",
          `project '${projectId}' uses format ${version}; ${channel} ${m.version} writes up to ${m.dataFormatVersion}`,
          log,
        ),
      };
    }
    if (version < m.minDataFormatVersion) {
      return {
        ok: false,
        outcome: fail(
          state,
          "DATA_TOO_OLD",
          `project '${projectId}' uses format ${version}; ${channel} ${m.version} migrates from ${m.minDataFormatVersion}`,
          log,
        ),
      };
    }
  }
  log.push("data-window:ok");
  return { ok: true, candidate: parsed };
}

function readFormatVersion(raw: string): number | null {
  try {
    const parsed = JSON.parse(raw) as { manifest?: { format_version?: unknown } };
    const version = parsed.manifest?.format_version;
    return typeof version === "number" && Number.isInteger(version) ? version : null;
  } catch {
    return null;
  }
}

export interface ChannelUpdateOptions {
  /** Simulate an interrupted migration before this project id. */
  failOnProject?: string;
  failAfterMigration?: boolean;
}

/** Migrate every installed project on a copy, then commit the new state in one step. */
function install(
  state: ChannelInstalledState,
  targetChannel: UpdateChannel,
  manifest: ChannelUpdateManifest,
  options: ChannelUpdateOptions,
  log: string[],
  withCopy: boolean,
): ChannelUpdateOutcome {
  const backup = cloneState(state);
  const projectCopy = withCopy ? { ...state.projects } : null;
  if (projectCopy) log.push(`copy:${Object.keys(projectCopy).length}-projects`);
  const rolledBack = (code: ChannelUpdateCode, reason: string, migrated: number): ChannelUpdateOutcome =>
    fail(state, code, reason, log, { projectCopy, backup, migratedProjects: migrated, rolledBack: true });

  const nextProjects: Record<string, string> = {};
  let migrated = 0;
  for (const [projectId, raw] of Object.entries(state.projects)) {
    if (options.failOnProject === projectId) {
      log.push(`migrate-interrupted:${projectId}`);
      return rolledBack("MIGRATION_FAILED", `migration interrupted before project '${projectId}'`, migrated);
    }
    const result = migrateWithBackup(raw);
    if (!result.ok) {
      return rolledBack("MIGRATION_FAILED", `project '${projectId}': ${result.error.message}`, migrated);
    }
    if (result.value.migrated) migrated += 1;
    nextProjects[projectId] = toJson(result.value.document);
    log.push(`migrate:${projectId}:${result.value.migrated ? "migrated" : "unchanged"}`);
  }
  if (options.failAfterMigration) {
    return rolledBack("INSTALL_FAILED", "simulated installer failure after migration", migrated);
  }
  log.push(`install:${state.channel}->${targetChannel}:${manifest.version}`);
  return {
    ok: true,
    code: "OK",
    state: {
      version: manifest.version,
      channel: targetChannel,
      projects: nextProjects,
      preferences: structuredClone(state.preferences),
    },
    projectCopy,
    backup,
    migratedProjects: migrated,
    rolledBack: false,
    log,
  };
}

/**
 * Same-channel update. Verifies against the key pinned for the installed channel, checks the
 * pinned data window, rejects downgrades, then migrates the installed projects on a copy.
 * Any failure leaves the input state untouched. Preferences and channel are carried over.
 */
export function applyChannelUpdate(
  state: ChannelInstalledState,
  signed: SignedPackage,
  trust: ChannelTrust,
  hostTarget: OsTargetId,
  hostVersion: string,
  options: ChannelUpdateOptions = {},
): ChannelUpdateOutcome {
  const log: string[] = [];
  const checked = checkCandidate(state, signed, state.channel, trust, hostTarget, hostVersion, log);
  if (!checked.ok) return checked.outcome;
  const { manifest } = checked.candidate;
  const order = compareVersions(manifest.version, state.version);
  if (order === null || order < 0) {
    return fail(state, "DOWNGRADE_REJECTED", `candidate ${manifest.version} is older than ${state.version}`, log);
  }
  return install(state, state.channel, manifest, options, log, false);
}

/**
 * Explicit channel switch (for example beta -> stable). The candidate may carry a lower version
 * than the installed one, so the no-downgrade rule is replaced by the data window: the target
 * build must be able to write every project at its current format. A verbatim copy of every
 * project is returned before any migration. Preferences are preserved. Any failure leaves the
 * input state untouched.
 */
export function switchChannel(
  state: ChannelInstalledState,
  targetChannel: UpdateChannel,
  signed: SignedPackage,
  trust: ChannelTrust,
  hostTarget: OsTargetId,
  hostVersion: string,
  options: ChannelUpdateOptions & { confirmed: boolean },
): ChannelUpdateOutcome {
  const log: string[] = [];
  if (targetChannel === state.channel) {
    return fail(state, "SAME_CHANNEL", `already on ${targetChannel}`, log);
  }
  if (!options.confirmed) {
    return fail(state, "CONFIRMATION_REQUIRED", "switching channel needs explicit confirmation", log);
  }
  const checked = checkCandidate(state, signed, targetChannel, trust, hostTarget, hostVersion, log);
  if (!checked.ok) return checked.outcome;
  return install(state, targetChannel, checked.candidate.manifest, options, log, true);
}

export interface OfferDecision {
  channel: UpdateChannel;
  accepted: boolean;
  version: string | null;
  code: ChannelUpdateCode | "NOT_NEWER" | "OK";
  reason?: string;
}

export interface OfferSelection {
  best: SignedPackage | null;
  bestVersion: string | null;
  decisions: OfferDecision[];
}

/**
 * Choose the newest acceptable offer for the installed channel from an untrusted feed.
 * Offers that fail signature, channel, target, host, data-window or version checks are listed
 * with the reason and never selected.
 */
export function selectChannelUpdate(
  state: ChannelInstalledState,
  offers: readonly SignedPackage[],
  trust: ChannelTrust,
  hostTarget: OsTargetId,
  hostVersion: string,
): OfferSelection {
  const decisions: OfferDecision[] = [];
  let best: SignedPackage | null = null;
  let bestVersion: string | null = null;
  for (const offer of offers) {
    const log: string[] = [];
    const checked = checkCandidate(state, offer, state.channel, trust, hostTarget, hostVersion, log);
    if (!checked.ok) {
      decisions.push({
        channel: state.channel,
        accepted: false,
        version: null,
        code: checked.outcome.code,
        reason: checked.outcome.reason,
      });
      continue;
    }
    const version = checked.candidate.manifest.version;
    const newer = compareVersions(version, bestVersion ?? state.version);
    if (newer === null || newer <= 0) {
      decisions.push({ channel: state.channel, accepted: false, version, code: "NOT_NEWER" });
      continue;
    }
    best = offer;
    bestVersion = version;
    decisions.push({ channel: state.channel, accepted: true, version, code: "OK" });
  }
  return { best, bestVersion, decisions };
}

export type ProjectOpenResult =
  | { ok: true; json: string; formatVersion: number }
  | { ok: false; code: "NEWER_FORMAT_READ_ONLY"; notice: NewerFormatNotice; reason: string }
  | { ok: false; code: "INVALID_PROJECT"; reason: string };

/**
 * Open a project for writing with an older client. A project whose format or required features
 * are newer than this build is refused (no writable document, original bytes untouched); the
 * returned notice tells the user to update. Reuses the core RS09 inspection.
 */
export function openProjectForWrite(raw: string): ProjectOpenResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { ok: false, code: "INVALID_PROJECT", reason: error instanceof Error ? error.message : String(error) };
  }
  const inspected = inspectRawDocumentForNewerFormat(parsed);
  if (inspected.newerFormat) {
    return {
      ok: false,
      code: "NEWER_FORMAT_READ_ONLY",
      notice: inspected.newerFormat,
      reason: inspected.newerFormat.message,
    };
  }
  const migrated = migrateWithBackup(raw);
  if (!migrated.ok) return { ok: false, code: "INVALID_PROJECT", reason: migrated.error.message };
  return { ok: true, json: toJson(migrated.value.document), formatVersion: CURRENT_DOCUMENT_FORMAT_VERSION };
}

