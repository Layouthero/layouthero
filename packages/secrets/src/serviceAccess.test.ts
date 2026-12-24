// SE11 — service access: acceptance (allowed local model works only for its
// profile; revocation ends the session) and negative probe (out-of-scope
// redirect halts data and strips Authorization headers). No network calls.
import { describe, expect, it } from "vitest";
import { createServiceAccessGateway, type ServiceProfile } from "./serviceAccess";
import { isMetadataHost, isPrivateNetworkHost } from "./endpoint";

const LOCAL_PROFILE: ServiceProfile = {
  clientId: "editor-local",
  allowedHosts: [],
  requireTls: false,
  allowPrivateNetwork: true,
  localModelUrl: "http://127.0.0.1:11434/v1",
};

const REMOTE_PROFILE: ServiceProfile = {
  clientId: "editor-remote",
  allowedHosts: ["api.provider.example"],
  requireTls: true,
};

function makeGateway() {
  const gateway = createServiceAccessGateway([LOCAL_PROFILE, REMOTE_PROFILE]);
  gateway.startSession("editor-local");
  gateway.startSession("editor-remote");
  return gateway;
}

describe("SE11 service access gateway", () => {
  it("Acceptance: allowed local model works only for the proper profile", () => {
    const gateway = makeGateway();
    const local = gateway.authorize("editor-local", "http://127.0.0.1:11434/v1");
    expect(local.allowed).toBe(true);

    // The remote profile has no local-model permission.
    const wrongProfile = gateway.authorize("editor-remote", "http://127.0.0.1:11434/v1");
    expect(wrongProfile.allowed).toBe(false);

    // The local profile cannot reach the remote provider host.
    const crossScope = gateway.authorize("editor-local", "https://api.provider.example/v1");
    expect(crossScope.allowed).toBe(false);

    // The remote profile reaches its own provider.
    expect(gateway.authorize("editor-remote", "https://api.provider.example/v1").allowed).toBe(true);
    // Unknown client has no session.
    expect(gateway.authorize("stranger", "https://api.provider.example/v1").allowed).toBe(false);
  });

  it("Acceptance: revocation ends the session", () => {
    const gateway = makeGateway();
    expect(gateway.isActive("editor-remote")).toBe(true);
    expect(gateway.authorize("editor-remote", "https://api.provider.example/v1").allowed).toBe(true);

    gateway.revokeClient("editor-remote");
    expect(gateway.isActive("editor-remote")).toBe(false);
    const after = gateway.authorize("editor-remote", "https://api.provider.example/v1");
    expect(after.allowed).toBe(false);
    expect(after.reason).toContain("no active session");
    // Redirects are denied for revoked clients too.
    const redirect = gateway.authorizeRedirect(
      "editor-remote",
      "https://api.provider.example/v1",
      "https://api.provider.example/v2",
    );
    expect(redirect.allowed).toBe(false);
    expect(redirect.stripAuthorization).toBe(true);
    expect(redirect.haltData).toBe(true);
  });

  it("Negative test: out-of-scope redirect halts data and strips Authorization", () => {
    const gateway = makeGateway();
    const decision = gateway.authorizeRedirect(
      "editor-remote",
      "https://api.provider.example/v1",
      "https://evil.example.com/steal",
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("out of scope");
    expect(decision.stripAuthorization).toBe(true);
    expect(decision.haltData).toBe(true);
  });

  it("Negative test: redirect to metadata or private addresses is halted", () => {
    const gateway = makeGateway();
    for (const target of [
      "http://169.254.169.254/latest/meta-data/",
      "http://127.0.0.1:9999/",
      "http://10.0.0.5/",
    ]) {
      const decision = gateway.authorizeRedirect(
        "editor-remote",
        "https://api.provider.example/v1",
        target,
      );
      expect(decision.allowed).toBe(false);
      expect(decision.stripAuthorization).toBe(true);
      expect(decision.haltData).toBe(true);
    }
    // Even the local profile cannot be redirected to cloud metadata.
    const metadata = gateway.authorizeRedirect(
      "editor-local",
      "http://127.0.0.1:11434/v1",
      "http://169.254.169.254/",
    );
    expect(metadata.allowed).toBe(false);
    expect(metadata.haltData).toBe(true);
  });

  it("in-scope redirect keeps data and headers", () => {
    const gateway = makeGateway();
    const decision = gateway.authorizeRedirect(
      "editor-remote",
      "https://api.provider.example/v1",
      "https://api.provider.example/v2",
    );
    expect(decision.allowed).toBe(true);
    expect(decision.stripAuthorization).toBe(false);
    expect(decision.haltData).toBe(false);
  });

  it("address change to a lookalike host is rejected", () => {
    const gateway = makeGateway();
    const decision = gateway.authorizeRedirect(
      "editor-remote",
      "https://api.provider.example/v1",
      "https://api.provider.example.evil.com/v1",
    );
    expect(decision.allowed).toBe(false);
    expect(decision.haltData).toBe(true);
  });

  it("unknown client cannot start a session", () => {
    const gateway = makeGateway();
    expect(gateway.startSession("stranger").ok).toBe(false);
    expect(gateway.isActive("stranger")).toBe(false);
  });
});

describe("SE11 address classification", () => {
  it("classifies metadata hosts", () => {
    expect(isMetadataHost("169.254.169.254")).toBe(true);
    expect(isMetadataHost("metadata.google.internal")).toBe(true);
    expect(isMetadataHost("fd00:ec2::254")).toBe(true);
    expect(isMetadataHost("api.provider.example")).toBe(false);
  });

  it("classifies private network hosts without false positives on public names", () => {
    for (const host of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1", "169.254.1.1", "localhost", "app.localhost", "::1", "fd00::1", "fe80::1"]) {
      expect(isPrivateNetworkHost(host)).toBe(true);
    }
    for (const host of ["8.8.8.8", "172.32.0.1", "api.provider.example", "fd.example.com", "100.128.0.1"]) {
      expect(isPrivateNetworkHost(host)).toBe(false);
    }
  });
});

describe("SE11 secret scope and audit (single choke point)", () => {
  const profile = { clientId: "ai:local", allowedHosts: ["127.0.0.1"], requireTls: false, allowPrivateNetwork: true, secretRefs: ["sec-aaaaaaaa"] };

  it("lets a client read only the secret ids in its profile, and only with an active session", () => {
    const gateway = createServiceAccessGateway([profile]);
    expect(gateway.authorizeSecret("ai:local", "sec-aaaaaaaa").allowed).toBe(false); // no session yet
    gateway.startSession("ai:local");
    expect(gateway.authorizeSecret("ai:local", "sec-aaaaaaaa").allowed).toBe(true);
    expect(gateway.authorizeSecret("ai:local", "sec-bbbbbbbb")).toMatchObject({ allowed: false });
    gateway.revokeClient("ai:local");
    expect(gateway.authorizeSecret("ai:local", "sec-aaaaaaaa").allowed).toBe(false);
  });

  it("a client without secretRefs reads no secret", () => {
    const gateway = createServiceAccessGateway([{ ...profile, secretRefs: undefined }]);
    gateway.startSession("ai:local");
    expect(gateway.authorizeSecret("ai:local", "sec-aaaaaaaa").allowed).toBe(false);
  });

  it("audit has ids and origins only: no path, query, token or secret value", () => {
    const gateway = createServiceAccessGateway([profile], { now: () => 1 });
    gateway.startSession("ai:local");
    gateway.authorize("ai:local", "http://127.0.0.1:11434/v1/chat?token=SUPERSECRET");
    gateway.authorize("ai:local", "http://evil.example/steal?token=SUPERSECRET");
    gateway.authorizeSecret("ai:local", "sec-aaaaaaaa");
    const log = gateway.auditLog();
    expect(log.map((entry) => [entry.action, entry.allowed])).toEqual([
      ["session", true],
      ["connect", true],
      ["connect", false],
      ["secret", true],
    ]);
    expect(JSON.stringify(log)).not.toContain("SUPERSECRET");
    expect(JSON.stringify(log)).not.toContain("/v1/chat");
    expect(log[1]!.target).toBe("http://127.0.0.1:11434");
  });

  it("upsertProfile replaces the profile and ends its session; audit is bounded", () => {
    const gateway = createServiceAccessGateway([profile], { maxAudit: 3 });
    gateway.startSession("ai:local");
    gateway.upsertProfile({ ...profile, allowedHosts: ["localhost"] });
    expect(gateway.isActive("ai:local")).toBe(false);
    for (let i = 0; i < 10; i += 1) gateway.authorize("ai:local", "http://localhost/");
    expect(gateway.auditLog()).toHaveLength(3);
  });
});
