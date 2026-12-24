// GO11 — support intake categories and local triage drill (M5-05).
// Builds on SE07 crash reports for crash category. No network or real ticketing.

import {
  type CrashReport,
  type CrashReportBuilder,
  redactCrashText,
} from "./crashReport";

export type SupportCategory = "crash" | "file_loss" | "suggestion" | "security_private";

export type SupportPriority = "p0" | "p1" | "p2" | "p3";

export type FixVerification = "pending" | "verified" | "not_applicable";

export interface SupportSubmissionInput {
  id: string;
  category: SupportCategory;
  /** User description — may contain sensitive data; redacted in exports. */
  body: string;
  /**
   * Required for non-security categories when the user confirms they did not paste
   * private project files into the description.
   */
  acknowledgedNoPrivateProject?: boolean;
}

export interface SupportSubmission extends SupportSubmissionInput {
  createdAt: string;
  /** Redacted body safe to attach to triage exports. */
  redactedBody: string;
  warnings: string[];
}

export interface TriageAssignment {
  submissionId: string;
  category: SupportCategory;
  owner: string;
  priority: SupportPriority;
  verification: FixVerification;
  crashReportId?: string;
  notes: string[];
}

export interface SupportTriageOptions {
  /** Synthetic owner ids for the drill — not staffing commitments. */
  owners: {
    crash: string;
    file_loss: string;
    suggestion: string;
    security: string;
  };
  now?: () => string;
  sensitiveNames?: string[];
}

const PRIVATE_PROJECT_MARKERS = [
  /\.lhproj\b/i,
  /"format_version"/,
  /"manifest"\s*:/,
  /recovery-export\.json/i,
  /IndexedDB/i,
];

const PRIVATE_PROJECT_WARNING =
  "Do not put private project content, .lhproj files or recovery copies in the description. " +
  "For a crash use the report with consent (SE07); for security holes use only the private channel (SECURITY.md).";

export function privateProjectWarning(body: string, category: SupportCategory): string | null {
  if (category === "security_private") return null;
  for (const pattern of PRIVATE_PROJECT_MARKERS) {
    if (pattern.test(body)) return PRIVATE_PROJECT_WARNING;
  }
  return null;
}

export type ValidateSubmissionResult =
  | { ok: true; warnings: string[] }
  | { ok: false; warnings: string[]; blocked: true };

export function validateSupportSubmission(
  input: SupportSubmissionInput,
  options?: Pick<SupportTriageOptions, "sensitiveNames">,
): ValidateSubmissionResult {
  const warnings: string[] = [];
  const marker = privateProjectWarning(input.body, input.category);
  if (marker) warnings.push(marker);

  if (input.category === "security_private") {
    if (input.body.trim().length < 10) {
      return { ok: false, warnings: [...warnings, "The description of a security report is too short."], blocked: true };
    }
    return { ok: true, warnings };
  }

  if (marker && !input.acknowledgedNoPrivateProject) {
    return { ok: false, warnings, blocked: true };
  }

  if (input.body.trim().length === 0) {
    return { ok: false, warnings: [...warnings, "The description must not be empty."], blocked: true };
  }

  const redacted = redactCrashText(input.body, options?.sensitiveNames ?? []);
  if (redacted !== input.body) {
    warnings.push("The description had sensitive parts; they will be redacted before the triage export.");
  }
  return { ok: true, warnings };
}

export function materializeSubmission(
  input: SupportSubmissionInput,
  options: SupportTriageOptions,
): { ok: true; submission: SupportSubmission } | { ok: false; warnings: string[] } {
  const validated = validateSupportSubmission(input, options);
  if (!validated.ok) {
    return { ok: false, warnings: validated.warnings };
  }
  const now = options.now ?? (() => new Date().toISOString());
  return {
    ok: true,
    submission: {
      ...input,
      createdAt: now(),
      redactedBody: redactCrashText(input.body, options.sensitiveNames ?? []),
      warnings: validated.warnings,
    },
  };
}

function priorityFor(category: SupportCategory): SupportPriority {
  switch (category) {
    case "crash":
      return "p1";
    case "file_loss":
      return "p0";
    case "security_private":
      return "p0";
    case "suggestion":
      return "p3";
  }
}

function ownerFor(category: SupportCategory, owners: SupportTriageOptions["owners"]): string {
  switch (category) {
    case "crash":
      return owners.crash;
    case "file_loss":
      return owners.file_loss;
    case "suggestion":
      return owners.suggestion;
    case "security_private":
      return owners.security;
  }
}

export interface TriageDrillInput {
  submissions: SupportSubmissionInput[];
  /** When category is crash, attach pending SE07 report id after capture. */
  crashBuilder?: CrashReportBuilder;
  crashCapture?: { name?: string; message: string; stack?: string };
}

export interface TriageDrillResult {
  accepted: SupportSubmission[];
  rejected: Array<{ id: string; warnings: string[] }>;
  assignments: TriageAssignment[];
  crashReports: CrashReport[];
}

export function runSupportTriageDrill(
  input: TriageDrillInput,
  options: SupportTriageOptions,
): TriageDrillResult {
  const accepted: SupportSubmission[] = [];
  const assignments: TriageAssignment[] = [];
  const crashReports: CrashReport[] = [];
  const rejectLog: Array<{ id: string; warnings: string[] }> = [];

  for (const raw of input.submissions) {
    const materialized = materializeSubmission(raw, options);
    if (!materialized.ok) {
      rejectLog.push({ id: raw.id, warnings: materialized.warnings });
      continue;
    }
    const submission = materialized.submission;
    accepted.push(submission);

    let crashReportId: string | undefined;
    if (submission.category === "crash" && input.crashBuilder && input.crashCapture) {
      const captured = input.crashBuilder.capture(input.crashCapture);
      crashReports.push(captured);
      crashReportId = captured.id;
    }

    const verification: FixVerification =
      submission.category === "suggestion" ? "not_applicable" : "pending";

    assignments.push({
      submissionId: submission.id,
      category: submission.category,
      owner: ownerFor(submission.category, options.owners),
      priority: priorityFor(submission.category),
      verification,
      crashReportId,
      notes: [
        submission.category === "security_private"
          ? "Route only via private channel per SECURITY.md — no public ticket body."
          : "Local triage drill export; no hosted queue.",
        ...submission.warnings,
      ],
    });
  }

  return { accepted, rejected: rejectLog, assignments, crashReports };
}