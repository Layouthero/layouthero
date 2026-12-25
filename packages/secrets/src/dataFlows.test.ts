// SE06 — privacy data flows: acceptance (every category names recipient,
// verifiable basis and deletion path) and negative probe (unknown flows are
// disabled before sharing; disabled flows never share).
import { describe, expect, it } from "vitest";
import {
  createDataFlowGate,
  defaultDataFlowRegister,
  validateFlowRecord,
  type DataFlowRecord,
} from "./dataFlows";

describe("SE06 data-flow register", () => {
  it("Acceptance: every category has recipient, verifiable basis and deletion path", () => {
    const gate = createDataFlowGate();
    const report = gate.reviewReport();
    const categories = report.map((row) => row.category).sort();
    expect(categories).toEqual([
      "agent-access",
      "ai-memory",
      "ai-recipes",
      "backups",
      "bundled-extension",
      "diagnostics",
      "google-fonts",
      "local-project",
      "local-secrets",
      "logs",
      "provider-request",
      "site-comparison",
      "telemetry",
    ]);
    for (const row of report) {
      expect(row.recipient.trim().length).toBeGreaterThan(0);
      expect(row.legalBasisVerification.trim().length).toBeGreaterThan(0);
      expect(row.deletion.trim().length).toBeGreaterThan(0);
    }
    for (const record of gate.flows()) {
      expect(validateFlowRecord(record).ok).toBe(true);
    }
  });

  it("Acceptance: local flows stay local; provider requests and diagnostics are opt-in", () => {
    const gate = createDataFlowGate();
    expect(gate.canShare("local-project")).toBe(true);
    expect(gate.canShare("provider-request")).toBe(false);
    expect(gate.canShare("diagnostics")).toBe(false);
    expect(gate.canShare("telemetry")).toBe(false);
    const provider = gate.flows().find((flow) => flow.id === "provider-request")!;
    expect(provider.enabledByDefault).toBe(false);
    expect(provider.optional).toBe(true);
    expect(provider.recipient).toContain("User-configured");
  });

  it("Negative test: unknown flow is disabled before sharing", () => {
    const gate = createDataFlowGate();
    expect(gate.canShare("unknown-exfiltration")).toBe(false);
    const decision = gate.share("unknown-exfiltration");
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("unknown data flow");
    expect(gate.setEnabled("unknown-exfiltration", true).ok).toBe(false);
  });

  it("Negative test: disabling a flow blocks sharing; re-enabling restores it", () => {
    const gate = createDataFlowGate();
    expect(gate.share("local-project").allowed).toBe(true);
    expect(gate.setEnabled("local-project", false).ok).toBe(true);
    expect(gate.canShare("local-project")).toBe(false);
    expect(gate.share("local-project").allowed).toBe(false);
    expect(gate.setEnabled("local-project", true).ok).toBe(true);
    expect(gate.share("local-project").allowed).toBe(true);
  });

  it("Negative test: incomplete record (no deletion path) cannot be registered", () => {
    const gate = createDataFlowGate();
    const incomplete: DataFlowRecord = {
      id: "new-flow",
      category: "logs",
      description: "some new flow",
      recipient: "third party",
      purpose: "unknown",
      legalBasisVerification: "",
      retention: "forever",
      deletion: "",
      enabledByDefault: true,
      optional: false,
    };
    const result = gate.registerFlow(incomplete);
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(expect.arrayContaining(["legalBasisVerification", "deletion"]));
    expect(gate.canShare("new-flow")).toBe(false);
  });

  it("opt-in provider flow shares only after explicit enable", () => {
    const gate = createDataFlowGate();
    expect(gate.share("provider-request").allowed).toBe(false);
    gate.setEnabled("provider-request", true);
    expect(gate.share("provider-request").allowed).toBe(true);
  });

  it("default register is valid and telemetry is absent by default", () => {
    const records = defaultDataFlowRegister();
    expect(records.length).toBe(13);
    const telemetry = records.find((record) => record.category === "telemetry")!;
    expect(telemetry.enabledByDefault).toBe(false);
    expect(telemetry.recipient).toContain("none");
  });
});

describe("SE06 authorizeSend: destination and data class are checked before the network", () => {
  const send = (gate: ReturnType<typeof createDataFlowGate>, policyId: string, url: string, dataClasses: Parameters<typeof gate.authorizeSend>[0]["dataClasses"]) =>
    gate.authorizeSend({ policyId, url, dataClasses });

  function enabled() {
    const gate = createDataFlowGate();
    gate.setEnabled("provider-request", true);
    return gate;
  }

  it("allows document context to a loopback AI endpoint", () => {
    const decision = send(enabled(), "ai-provider", "http://127.0.0.1:11434/v1/chat", ["user-prompt", "document-context", "document-text"]);
    expect(decision).toMatchObject({ allowed: true, destination: "loopback" });
  });

  // M9-02.01: reading a page the person allowed carries nothing of the design.
  it("downloads a font only after the person agreed, and nothing of theirs goes with it", () => {
    const gate = createDataFlowGate();
    const url = "https://raw.githubusercontent.com/google/fonts/0123456789012345678901234567890123456789/ofl/lato/Lato-Regular.ttf";
    const send = (dataClasses: Parameters<typeof gate.authorizeSend>[0]["dataClasses"], to = url) =>
      gate.authorizeSend({ policyId: "google-fonts", url: to, dataClasses });
    expect(send(["none"]).code).toBe("flow_blocked");
    gate.setEnabled("google-fonts", true);
    expect(send(["none"]).allowed).toBe(true);
    expect(send(["document-context"]).code).toBe("data_class_not_allowed");
    expect(send(["none"], "http://127.0.0.1/a.ttf").code).toBe("destination_not_allowed");
    const flow = gate.flows().find((entry) => entry.id === "google-fonts")!;
    expect(flow.enabledByDefault).toBe(false);
    expect(flow.recipient).toContain("raw.githubusercontent.com");
  });

  it("lets the site comparison ask for a page and carry nothing", () => {
    const gate = createDataFlowGate();
    const url = "https://shop.example.com/";
    expect(send(gate, "site-comparison", url, ["none"]).code).toBe("flow_blocked");
    gate.setEnabled("site-comparison", true);
    expect(send(gate, "site-comparison", url, ["none"]).allowed).toBe(true);
    expect(send(gate, "site-comparison", url, ["document-context"]).code).toBe("data_class_not_allowed");
    expect(send(gate, "site-comparison", "http://192.168.0.10/", ["none"]).code).toBe("destination_not_allowed");
  });

  it("blocks a public destination for the AI policy", () => {
    const decision = send(enabled(), "ai-provider", "https://api.example.com/v1", ["document-context"]);
    expect(decision).toMatchObject({ allowed: false, code: "destination_not_allowed", destination: "public" });
  });

  it("blocks private layers, exports and telemetry classes even on loopback", () => {
    const decision = send(enabled(), "ai-provider", "http://localhost:8080", ["document-context", "private-layers", "export-file", "telemetry"]);
    expect(decision.code).toBe("data_class_not_allowed");
    expect(decision.blockedClasses).toEqual(["private-layers", "export-file", "telemetry"]);
  });

  it("blocks while the flow is disabled (default) and for unknown policies", () => {
    expect(send(createDataFlowGate(), "ai-provider", "http://127.0.0.1:1", ["none"]).code).toBe("flow_blocked");
    expect(send(enabled(), "telemetry-upload", "http://127.0.0.1:1", ["telemetry"]).code).toBe("unknown_policy");
  });

  it("blocks non-http destinations and classifies private ranges", () => {
    expect(send(enabled(), "ai-provider", "file:///etc/passwd", ["none"]).code).toBe("invalid_destination");
    expect(send(enabled(), "ai-provider", "http://192.168.1.5/", ["none"])).toMatchObject({ code: "destination_not_allowed", destination: "private-network" });
  });

  it("MCP policy takes tool arguments, never document context", () => {
    const gate = enabled();
    expect(send(gate, "mcp-server", "https://tools.example.com/mcp", ["tool-arguments", "credentials"]).allowed).toBe(true);
    expect(send(gate, "mcp-server", "https://tools.example.com/mcp", ["document-context"]).code).toBe("data_class_not_allowed");
  });
});
