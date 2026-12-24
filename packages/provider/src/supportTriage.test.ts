// GO11 — support triage acceptance and private-project negative warning.

import { describe, expect, it } from "vitest";
import { createCrashReportBuilder } from "./crashReport";
import {
  materializeSubmission,
  privateProjectWarning,
  runSupportTriageDrill,
  validateSupportSubmission,
} from "./supportTriage";

const OWNERS = {
  crash: "owner-diagnostics",
  file_loss: "owner-storage",
  suggestion: "owner-product",
  security: "owner-security",
};

describe("GO11 support submission validation", () => {
  it("Negative test: warns when private project content appears in a public category", () => {
    const body = 'Export failed for file "design.lhproj" with manifest "format_version": 2';
    expect(privateProjectWarning(body, "suggestion")).toContain("Do not put private project content");
    const blocked = validateSupportSubmission({
      id: "s-1",
      category: "suggestion",
      body,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.blocked).toBe(true);
    }

    const allowed = validateSupportSubmission({
      id: "s-2",
      category: "suggestion",
      body,
      acknowledgedNoPrivateProject: true,
    });
    expect(allowed.ok).toBe(true);
  });

  it("security_private bypasses project marker block but needs substance", () => {
    const short = validateSupportSubmission({
      id: "sec-short",
      category: "security_private",
      body: "short",
    });
    expect(short.ok).toBe(false);
    const ok = validateSupportSubmission({
      id: "sec-ok",
      category: "security_private",
      body: "Possible SSRF via preview iframe — revision abc (synthetic).",
    });
    expect(ok.ok).toBe(true);
  });
});

describe("GO11 triage drill", () => {
  it("Acceptance: assigns owner, priority and verification per category; links SE07 crash id", () => {
    const crashBuilder = createCrashReportBuilder({
      appVersion: "0.1.0-go11",
      sensitiveNames: ["ACME Studio"],
    });
    const result = runSupportTriageDrill(
      {
        submissions: [
          {
            id: "t-crash",
            category: "crash",
            body: "App froze after opening /home/user/ACME Studio/proj.lhproj",
            acknowledgedNoPrivateProject: true,
          },
          {
            id: "t-loss",
            category: "file_loss",
            body: "IndexedDB cleared after browser crash; project title was Demo.",
            acknowledgedNoPrivateProject: true,
          },
          {
            id: "t-idea",
            category: "suggestion",
            body: "Add keyboard shortcut reference to Plan stage.",
            acknowledgedNoPrivateProject: true,
          },
          {
            id: "t-sec",
            category: "security_private",
            body: "Report: token leak vector in mock provider configuration (synthetic).",
          },
          {
            id: "t-bad",
            category: "suggestion",
            body: '{"manifest":{"title":"secret"}}',
          },
        ],
        crashBuilder,
        crashCapture: {
          name: "TypeError",
          message: "Cannot read properties of null",
          stack: "TypeError: Cannot read properties of null\n    at render",
        },
      },
      { owners: OWNERS },
    );

    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.id).toBe("t-bad");
    expect(result.accepted).toHaveLength(4);
    expect(result.crashReports).toHaveLength(1);
    expect(result.crashReports[0]?.message).not.toContain("ACME Studio");
    expect(result.crashReports[0]?.message).not.toContain("/home/user");

    const byId = new Map(result.assignments.map((row) => [row.submissionId, row]));
    expect(byId.get("t-crash")).toMatchObject({
      owner: OWNERS.crash,
      priority: "p1",
      verification: "pending",
    });
    expect(byId.get("t-crash")?.crashReportId).toBe(result.crashReports[0]?.id);
    expect(byId.get("t-loss")).toMatchObject({
      owner: OWNERS.file_loss,
      priority: "p0",
      verification: "pending",
    });
    expect(byId.get("t-idea")).toMatchObject({
      owner: OWNERS.suggestion,
      priority: "p3",
      verification: "not_applicable",
    });
    expect(byId.get("t-sec")).toMatchObject({
      owner: OWNERS.security,
      priority: "p0",
      verification: "pending",
    });
    expect(byId.get("t-sec")?.notes.join(" ")).toContain("SECURITY.md");
  });

  it("materializeSubmission redacts secrets in exported body", () => {
    const built = materializeSubmission(
      {
        id: "redact-1",
        category: "crash",
        body: "Token sk-test-go11-secret failed at /home/test/design.lhproj",
        acknowledgedNoPrivateProject: true,
      },
      { owners: OWNERS, sensitiveNames: ["testclient"] },
    );
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.submission.redactedBody).toContain("[REDACTED]");
    expect(built.submission.redactedBody).not.toContain("sk-test-go11-secret");
    expect(built.submission.redactedBody).not.toContain("/home/test");
  });
});