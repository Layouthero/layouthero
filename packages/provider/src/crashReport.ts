// Consent-gated crash report builder — SE07 (M5-03).
// Diagnostics stay local by default. The user sees the report scope and the
// redacted content before anything is sent. Secrets, filesystem paths and
// configured project/client names are redacted from message and stack.
// Cancelling a report or withdrawing consent deletes pending sends.
// Secret pattern redaction reuses ./redact (C5-02); no network is performed
// here — a transport is injected by the caller.

import { redactSecretString } from "./redact";

export type CrashConsentState = "off" | "granted" | "withdrawn";

export interface CrashInput {
  name?: string;
  message: string;
  stack?: string;
}

export interface CrashReport {
  id: string;
  capturedAt: string;
  appVersion: string;
  errorName: string;
  /** Redacted message — never contains secrets, paths or client names. */
  message: string;
  /** Redacted stack. */
  stack: string;
  /** What the report contains, shown to the user before sending. */
  scope: string[];
}

export interface CrashCaptureContext {
  /** Additional project/client identifiers to redact for this capture. */
  sensitiveNames?: string[];
}

export interface CrashReportBuilderOptions {
  appVersion: string;
  /** Project/client names that must never appear in a report. */
  sensitiveNames?: string[];
  now?: () => string;
  idFactory?: () => string;
}

/** What every report contains — presented to the user for informed consent. */
export const CRASH_REPORT_SCOPE: readonly string[] = [
  "error name",
  "error message (redacted: secrets, paths, project/client names removed)",
  "stack trace (redacted)",
  "application version",
  "capture timestamp",
];

const PATH_PATTERNS: RegExp[] = [
  // Windows absolute paths (C:\Users\...).
  /\b[A-Za-z]:\\[^\s'"<>|)]+/g,
  // POSIX absolute paths rooted at user/system directories. Brackets stay in
  // the match so an already-redacted name inside the path is consumed too.
  /\/(?:home|Users|tmp|var|etc|opt|usr|root|mnt|media|private)\/[^\s'"<>|)]*/g,
  // Home-relative paths (~/...). A bare tilde such as "~5" is not a path.
  /(?<![\w~])~\/[^\s'"<>|)]*/g,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Redact secrets (shared patterns), sensitive names, then absolute paths.
 * Names run before paths so identifiers embedded in path segments are removed
 * even when the path contains spaces. */
export function redactCrashText(value: string, sensitiveNames: readonly string[]): string {
  let out = redactSecretString(value);
  for (const name of sensitiveNames) {
    if (name.trim().length === 0) continue;
    out = out.replace(new RegExp(escapeRegExp(name), "g"), "[REDACTED_NAME]");
  }
  for (const pattern of PATH_PATTERNS) {
    out = out.replace(pattern, "[REDACTED_PATH]");
  }
  return out;
}

export type CrashTransport = (report: CrashReport) => Promise<{ ok: boolean }> | { ok: boolean };

export interface CrashSendResult {
  ok: boolean;
  reason?: string;
  report?: CrashReport;
}

export interface CrashReportBuilder {
  consentState(): CrashConsentState;
  grantConsent(): void;
  /** Withdrawing consent deletes all pending sends. */
  withdrawConsent(): void;
  /** Capture always stores a redacted report locally; queued only with consent. */
  capture(input: CrashInput, context?: CrashCaptureContext): CrashReport;
  localDiagnostics(): CrashReport[];
  pendingSends(): CrashReport[];
  /** Show the user the scope and redacted content of a captured report. */
  preview(reportId: string): { report: CrashReport; scope: string[] } | null;
  /** Explicit per-report approval after preview; requires granted consent. */
  approveSend(reportId: string): { ok: boolean; reason?: string };
  /** Cancelling removes the pending send. */
  cancelSend(reportId: string): { ok: boolean; reason?: string };
  /** Send the next pending report through the injected transport. */
  sendNext(transport: CrashTransport): Promise<CrashSendResult>;
}

export function createCrashReportBuilder(options: CrashReportBuilderOptions): CrashReportBuilder {
  let consent: CrashConsentState = "off";
  let counter = 0;
  const local: CrashReport[] = [];
  const pending: CrashReport[] = [];
  const now = options.now ?? (() => new Date().toISOString());
  const idFactory = options.idFactory ?? (() => `crash-${++counter}`);
  const baseNames = options.sensitiveNames ?? [];

  return {
    consentState() {
      return consent;
    },
    grantConsent() {
      consent = "granted";
    },
    withdrawConsent() {
      consent = "withdrawn";
      pending.length = 0;
    },
    capture(input, context) {
      const names = [...baseNames, ...(context?.sensitiveNames ?? [])];
      const report: CrashReport = {
        id: idFactory(),
        capturedAt: now(),
        appVersion: options.appVersion,
        errorName: redactCrashText(input.name ?? "Error", names),
        message: redactCrashText(input.message, names),
        stack: redactCrashText(input.stack ?? "", names),
        scope: [...CRASH_REPORT_SCOPE],
      };
      local.push(report);
      if (consent === "granted") pending.push(report);
      return report;
    },
    localDiagnostics() {
      return [...local];
    },
    pendingSends() {
      return [...pending];
    },
    preview(reportId) {
      const report = local.find((entry) => entry.id === reportId);
      return report ? { report, scope: [...CRASH_REPORT_SCOPE] } : null;
    },
    approveSend(reportId) {
      if (consent !== "granted") {
        return { ok: false, reason: "explicit consent is required before approving a send" };
      }
      const report = local.find((entry) => entry.id === reportId);
      if (!report) return { ok: false, reason: `unknown report '${reportId}'` };
      if (!pending.some((entry) => entry.id === reportId)) pending.push(report);
      return { ok: true };
    },
    cancelSend(reportId) {
      const index = pending.findIndex((entry) => entry.id === reportId);
      if (index === -1) return { ok: false, reason: `no pending send '${reportId}'` };
      pending.splice(index, 1);
      return { ok: true };
    },
    async sendNext(transport) {
      if (consent !== "granted") {
        return { ok: false, reason: "consent is off or withdrawn; nothing is sent" };
      }
      const report = pending.shift();
      if (!report) return { ok: false, reason: "no pending reports" };
      const result = await transport(report);
      if (!result.ok) {
        pending.unshift(report);
        return { ok: false, reason: "transport failed; report kept pending", report };
      }
      return { ok: true, report };
    },
  };
}
