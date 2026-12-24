// SE07 — consent crash report: acceptance (secret, path and client name in the
// error never reach the report) and negative probe (cancel/withdraw deletes
// pending sends). The intercepted sample is logged for the evidence file.
import { describe, expect, it } from "vitest";
import {
  CRASH_REPORT_SCOPE,
  createCrashReportBuilder,
  redactCrashText,
  type CrashReport,
} from "./crashReport";

const SECRET = "sk-test-se07-synthetic-abcdef123456";
const PATH = "/home/testuser/projects/ACME Corp/design.lhproj";
const CLIENT = "ACME Corp";
const WINDOWS_PATH = "C:\\Users\\testuser\\AppData\\Local\\Temp\\crash.dmp";

const ERROR_INPUT = {
  name: "RenderError",
  message: `Failed to open ${PATH} for client ${CLIENT}: token ${SECRET} rejected`,
  stack: `RenderError: Failed to open ${PATH}\n    at openProject (${PATH}:12:3)\n    at ${WINDOWS_PATH}`,
};

function makeBuilder() {
  return createCrashReportBuilder({
    appVersion: "0.1.0-test",
    sensitiveNames: [CLIENT],
    now: () => "2026-12-19T00:00:00.000Z",
  });
}

describe("SE07 crash report redaction", () => {
  it("Acceptance: secret, path and client name in the error never appear in the report", () => {
    const builder = makeBuilder();
    const report = builder.capture(ERROR_INPUT);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain(PATH);
    expect(serialized).not.toContain(CLIENT);
    expect(serialized).not.toContain(WINDOWS_PATH);
    expect(serialized).not.toContain("/home/testuser");
    // No partial residue of the path or client name either.
    expect(serialized).not.toContain("design.lhproj");
    expect(serialized).not.toContain("Corp");
    expect(serialized).not.toContain("testuser");
    expect(serialized).not.toContain("crash.dmp");
    expect(report.message).toContain("[REDACTED]");
    expect(report.message).toContain("[REDACTED_PATH]");
    expect(report.message).toContain("[REDACTED_NAME]");
    expect(report.errorName).toBe("RenderError");
    expect(report.appVersion).toBe("0.1.0-test");
  });

  it("Acceptance: user sees the scope and redacted content before sending", () => {
    const builder = makeBuilder();
    const report = builder.capture(ERROR_INPUT);
    const preview = builder.preview(report.id);
    expect(preview).not.toBeNull();
    expect(preview!.scope).toEqual([...CRASH_REPORT_SCOPE]);
    expect(preview!.scope.join(" ")).toContain("redacted");
    expect(preview!.report.message).not.toContain(SECRET);
    expect(builder.preview("missing")).toBeNull();
  });

  it("redacts Bearer tokens and credential URLs via the shared patterns", () => {
    const text = redactCrashText(
      "Authorization: Bearer abcdef1234567890abcdef and https://user:pass@example.com/v1?api_key=xyz123",
      [],
    );
    expect(text).not.toContain("abcdef1234567890abcdef");
    expect(text).not.toContain("user:pass@");
    expect(text).not.toContain("xyz123");
  });

  it("per-capture sensitive names are redacted too", () => {
    const builder = makeBuilder();
    const report = builder.capture(
      { message: "project Beta Client GmbH failed" },
      { sensitiveNames: ["Beta Client GmbH"] },
    );
    expect(report.message).not.toContain("Beta Client GmbH");
    expect(report.message).toContain("[REDACTED_NAME]");
  });
});

describe("SE07 consent and pending sends", () => {
  it("diagnostics are local by default; nothing is pending or sent without consent", async () => {
    const builder = makeBuilder();
    expect(builder.consentState()).toBe("off");
    const report = builder.capture(ERROR_INPUT);
    expect(builder.localDiagnostics()).toHaveLength(1);
    expect(builder.pendingSends()).toHaveLength(0);
    expect(builder.approveSend(report.id).ok).toBe(false);
    const sent = await builder.sendNext(() => ({ ok: true }));
    expect(sent.ok).toBe(false);
    expect(sent.reason).toContain("consent");
  });

  it("Acceptance: with consent and explicit approval the intercepted payload is fully redacted", async () => {
    const builder = makeBuilder();
    builder.grantConsent();
    const report = builder.capture(ERROR_INPUT);
    expect(builder.pendingSends().map((entry) => entry.id)).toEqual([report.id]);

    const intercepted: CrashReport[] = [];
    const result = await builder.sendNext((payload) => {
      intercepted.push(payload);
      return { ok: true };
    });
    expect(result.ok).toBe(true);
    expect(intercepted).toHaveLength(1);
    const serialized = JSON.stringify(intercepted[0]);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain(PATH);
    expect(serialized).not.toContain(CLIENT);
    expect(builder.pendingSends()).toHaveLength(0);
    // Intercepted sample for docs/production-plan/evidence/SE07 (synthetic data).
    console.log(`[se07-sample] ${JSON.stringify(intercepted[0])}`);
  });

  it("Negative test: cancelling removes the pending send", async () => {
    const builder = makeBuilder();
    builder.grantConsent();
    const report = builder.capture(ERROR_INPUT);
    expect(builder.pendingSends()).toHaveLength(1);
    expect(builder.cancelSend(report.id).ok).toBe(true);
    expect(builder.pendingSends()).toHaveLength(0);
    const sent = await builder.sendNext(() => ({ ok: true }));
    expect(sent.ok).toBe(false);
    expect(sent.reason).toContain("no pending");
    // Local diagnostics remain available to the user.
    expect(builder.localDiagnostics()).toHaveLength(1);
  });

  it("Negative test: withdrawing consent deletes all pending sends and blocks sending", async () => {
    const builder = makeBuilder();
    builder.grantConsent();
    builder.capture(ERROR_INPUT);
    builder.capture({ message: "second failure" });
    expect(builder.pendingSends()).toHaveLength(2);

    builder.withdrawConsent();
    expect(builder.consentState()).toBe("withdrawn");
    expect(builder.pendingSends()).toHaveLength(0);
    const sent = await builder.sendNext(() => ({ ok: true }));
    expect(sent.ok).toBe(false);

    // Captures after withdrawal stay local only.
    builder.capture({ message: "third failure" });
    expect(builder.pendingSends()).toHaveLength(0);
    expect(builder.localDiagnostics()).toHaveLength(3);
  });

  it("failed transport keeps the report pending; approveSend requires consent", async () => {
    const builder = makeBuilder();
    builder.grantConsent();
    const report = builder.capture(ERROR_INPUT);
    const failed = await builder.sendNext(() => ({ ok: false }));
    expect(failed.ok).toBe(false);
    expect(builder.pendingSends()).toHaveLength(1);

    builder.withdrawConsent();
    expect(builder.approveSend(report.id).ok).toBe(false);
    builder.grantConsent();
    expect(builder.approveSend(report.id).ok).toBe(true);
    expect(builder.pendingSends()).toHaveLength(1);
    expect(builder.approveSend("missing").ok).toBe(false);
  });
});

describe("SE07 regression (was gfi-02): home-relative paths are redacted", () => {
  it.each(["at ~/work/client-acme/app.ts:1:2", "open ~/Documents/Klient/plan.lhproj failed"])(
    "redacts the path in: %s",
    (text) => {
      const out = redactCrashText(text, []);
      expect(out).toContain("[REDACTED_PATH]");
      expect(out).not.toMatch(/client-acme|Klient|Documents|\/work\//);
    },
  );

  it("keeps absolute-path redaction and leaves a bare tilde alone", () => {
    expect(redactCrashText("at /home/jan/work/app.ts:1:2", [])).toBe("at [REDACTED_PATH]");
    expect(redactCrashText("about ~5 items remain", [])).toBe("about ~5 items remain");
  });
});
