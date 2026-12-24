// RS19 — update channels. Fake signed manifests with ephemeral Ed25519 keys only.
// Writes docs/production-plan/evidence/RS19/rs19-matrix.json only when RS19_MATRIX_PATH is set.
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  FaultInjectingMemoryFs,
  applyChannelUpdate,
  atomicSave,
  createSignedChannelUpdate,
  generateEphemeralSigningKey,
  openProjectForWrite,
  recoverAfterInterruption,
  selectChannelUpdate,
  signPackage,
  switchChannel,
  type ChannelInstalledState,
  type ChannelTrust,
  type ChannelUpdateManifest,
  type ChannelUpdateOutcome,
  type OsTargetId,
  type SignedPackage,
  type UpdateChannel,
} from "./index";
import { makeLegacyV0Json, makeRsDocumentJson } from "./rsTestDocuments";

const TARGET: OsTargetId = "linux-x64";
const HOST = "2.0.0";
const stableKey = generateEphemeralSigningKey();
const betaKey = generateEphemeralSigningKey();
const trust: ChannelTrust = {
  stable: { keyId: "test-stable-1", publicKeyPem: stableKey.publicKeyPem },
  beta: { keyId: "test-beta-1", publicKeyPem: betaKey.publicKeyPem },
};
const keyFor = (channel: UpdateChannel) => (channel === "stable" ? stableKey : betaKey);
const matrix: Array<Record<string, unknown>> = [];

function manifest(channel: UpdateChannel, version: string, extra: Partial<ChannelUpdateManifest> = {}): ChannelUpdateManifest {
  return {
    channel,
    version,
    target: TARGET,
    minHostVersion: "1.0.0",
    notes: `fixture ${channel} ${version}`,
    dataFormatVersion: 1,
    minDataFormatVersion: 0,
    ...extra,
  };
}

function offer(channel: UpdateChannel, version: string, extra: Partial<ChannelUpdateManifest> = {}, signWith: UpdateChannel = channel): SignedPackage {
  const key = keyFor(signWith);
  return createSignedChannelUpdate(manifest(channel, version, extra), { projects: {} }, key.privateKeyPem, trust[channel].keyId);
}

function projectWithFormat(format: number): string {
  const raw = JSON.parse(makeRsDocumentJson(`format ${format}`)) as { manifest: Record<string, unknown> };
  raw.manifest.format_version = format;
  return JSON.stringify(raw);
}

function state(channel: UpdateChannel, version: string, projects: Record<string, string>): ChannelInstalledState {
  return { channel, version, projects, preferences: { theme: "dark", autosave: true, recentColors: ["#112233"] } };
}

function record(name: string, from: string, candidate: string, outcome: ChannelUpdateOutcome): void {
  matrix.push({ case: name, from, candidate, ok: outcome.ok, code: outcome.code, stateVersion: outcome.state.version, stateChannel: outcome.state.channel });
}

const stable10 = () => state("stable", "1.0.0", { p1: makeRsDocumentJson("one"), p0: makeLegacyV0Json("legacy") });

describe("RS19 channel separation and pinned signatures", () => {
  it("updates within stable with the stable key and migrates old projects", () => {
    const before = stable10();
    const out = applyChannelUpdate(before, offer("stable", "1.1.0"), trust, TARGET, HOST);
    record("stable-to-stable", "stable 1.0.0", "stable 1.1.0", out);
    expect(out).toMatchObject({ ok: true, code: "OK", migratedProjects: 1 });
    expect(out.state).toMatchObject({ channel: "stable", version: "1.1.0" });
    expect(JSON.parse(out.state.projects.p0!).manifest.format_version).toBe(1);
    expect(out.state.preferences).toEqual(before.preferences);
  });

  it("rejects a beta package offered to a stable install (pinned key id)", () => {
    const before = stable10();
    const out = applyChannelUpdate(before, offer("beta", "1.2.0"), trust, TARGET, HOST);
    record("beta-offer-on-stable", "stable 1.0.0", "beta 1.2.0 (beta key)", out);
    expect(out).toMatchObject({ ok: false, code: "VERIFY_FAILED" });
    expect(out.reason).toContain("KEY_MISMATCH");
    expect(out.state).toEqual(before);
  });

  it("rejects a package that claims the stable key id but is signed with the beta key", () => {
    const before = stable10();
    const forged = offer("stable", "1.1.0", {}, "beta");
    const out = applyChannelUpdate(before, forged, trust, TARGET, HOST);
    record("stable-id-beta-signature", "stable 1.0.0", "stable 1.1.0 (beta signature)", out);
    expect(out).toMatchObject({ ok: false, code: "VERIFY_FAILED" });
    expect(out.reason).toContain("SIGNATURE_INVALID");
  });

  it("rejects a tampered payload and a validly signed package whose manifest names another channel", () => {
    const before = stable10();
    const good = offer("stable", "1.1.0");
    const tampered: SignedPackage = { ...good, payload: good.payload.replace("1.1.0", "9.9.9") };
    const t = applyChannelUpdate(before, tampered, trust, TARGET, HOST);
    record("tampered-payload", "stable 1.0.0", "stable 1.1.0 tampered", t);
    expect(t).toMatchObject({ ok: false, code: "VERIFY_FAILED" });
    expect(t.reason).toContain("DIGEST_MISMATCH");

    const wrongChannel = signPackage(
      JSON.stringify({ manifest: manifest("beta", "1.1.0"), archive: { projects: {} } }),
      stableKey.privateKeyPem,
      trust.stable.keyId,
    );
    const c = applyChannelUpdate(before, wrongChannel, trust, TARGET, HOST);
    record("manifest-channel-mismatch", "stable 1.0.0", "manifest beta, stable key", c);
    expect(c).toMatchObject({ ok: false, code: "CHANNEL_MISMATCH" });
  });

  it("rejects downgrade, wrong target and too-old host without changing state", () => {
    const before = stable10();
    for (const [name, pkg, host, code] of [
      ["downgrade", offer("stable", "0.9.0"), HOST, "DOWNGRADE_REJECTED"],
      ["other-target", offer("stable", "1.1.0", { target: "windows-x64" }), HOST, "TARGET_MISMATCH"],
      ["host-too-old", offer("stable", "1.1.0", { minHostVersion: "3.0.0" }), HOST, "HOST_TOO_OLD"],
    ] as const) {
      const out = applyChannelUpdate(before, pkg, trust, TARGET, host);
      record(name, "stable 1.0.0", name, out);
      expect(out).toMatchObject({ ok: false, code });
      expect(out.state).toEqual(before);
    }
  });
});

describe("RS19 pinned minimum data version", () => {
  it("refuses an update whose data window excludes an installed project, before migrating anything", () => {
    const newer = state("stable", "1.0.0", { p1: makeRsDocumentJson("one"), pNew: projectWithFormat(2) });
    const tooNew = applyChannelUpdate(newer, offer("stable", "1.1.0"), trust, TARGET, HOST);
    record("data-too-new", "stable 1.0.0 + format-2 project", "stable 1.1.0 (writes ≤1)", tooNew);
    expect(tooNew).toMatchObject({ ok: false, code: "DATA_TOO_NEW", migratedProjects: 0 });
    expect(tooNew.state).toEqual(newer);

    const tooOld = applyChannelUpdate(stable10(), offer("stable", "1.1.0", { minDataFormatVersion: 1 }), trust, TARGET, HOST);
    record("data-too-old", "stable 1.0.0 + format-0 project", "stable 1.1.0 (migrates ≥1)", tooOld);
    expect(tooOld).toMatchObject({ ok: false, code: "DATA_TOO_OLD" });
  });

  it("older client opens a newer-format project neither for writing nor by rewriting it", () => {
    const raw = projectWithFormat(2);
    const before = raw;
    const opened = openProjectForWrite(raw);
    expect(opened).toMatchObject({ ok: false, code: "NEWER_FORMAT_READ_ONLY" });
    expect(opened.ok === false && "notice" in opened ? opened.notice.downgrade : null).toBe("forbidden");
    expect(raw).toBe(before);
    const current = openProjectForWrite(makeRsDocumentJson("ok"));
    expect(current).toMatchObject({ ok: true, formatVersion: 1 });
    const legacy = openProjectForWrite(makeLegacyV0Json("old"));
    expect(legacy.ok).toBe(true);
    matrix.push({ case: "older-client-newer-format", opened: "NEWER_FORMAT_READ_ONLY", originalBytesUnchanged: true });
  });
});

describe("RS19 beta to stable with project copy and preferences", () => {
  const beta13 = () =>
    state("beta", "1.3.0", { p1: makeRsDocumentJson("beta one"), p2: makeRsDocumentJson("beta two", 55) });

  it("requires explicit confirmation and a different channel", () => {
    const before = beta13();
    const noConfirm = switchChannel(before, "stable", offer("stable", "1.2.0"), trust, TARGET, HOST, { confirmed: false });
    record("switch-unconfirmed", "beta 1.3.0", "stable 1.2.0", noConfirm);
    expect(noConfirm).toMatchObject({ ok: false, code: "CONFIRMATION_REQUIRED" });
    expect(noConfirm.state).toEqual(before);
    expect(switchChannel(before, "beta", offer("beta", "1.4.0"), trust, TARGET, HOST, { confirmed: true }).code).toBe("SAME_CHANNEL");
  });

  it("switches to an older stable build, copies every project verbatim and keeps preferences", () => {
    const before = beta13();
    const out = switchChannel(before, "stable", offer("stable", "1.2.0"), trust, TARGET, HOST, { confirmed: true });
    record("beta-to-stable", "beta 1.3.0", "stable 1.2.0", out);
    expect(out).toMatchObject({ ok: true, code: "OK" });
    expect(out.state).toMatchObject({ channel: "stable", version: "1.2.0" });
    expect(out.projectCopy).toEqual(before.projects);
    expect(out.state.preferences).toEqual(before.preferences);
    expect(out.state.preferences).not.toBe(before.preferences);
    expect(Object.keys(out.state.projects)).toEqual(["p1", "p2"]);
    // The same older version is not accepted as an ordinary same-channel update.
    const sameChannel = applyChannelUpdate(state("stable", "1.3.0", before.projects), offer("stable", "1.2.0"), trust, TARGET, HOST);
    expect(sameChannel.code).toBe("DOWNGRADE_REJECTED");
  });

  it("blocks the switch when beta already wrote a newer data format, leaving everything untouched", () => {
    const before = state("beta", "2.0.0", { p1: makeRsDocumentJson("one"), pNew: projectWithFormat(2) });
    const out = switchChannel(before, "stable", offer("stable", "1.2.0"), trust, TARGET, HOST, { confirmed: true });
    record("beta-to-stable-newer-data", "beta 2.0.0 + format-2 project", "stable 1.2.0", out);
    expect(out).toMatchObject({ ok: false, code: "DATA_TOO_NEW", projectCopy: null });
    expect(out.state).toEqual(before);
  });

  it("rejects a stable package signed with the beta key during the switch", () => {
    const before = beta13();
    const out = switchChannel(before, "stable", offer("stable", "1.2.0", {}, "beta"), trust, TARGET, HOST, { confirmed: true });
    expect(out).toMatchObject({ ok: false, code: "VERIFY_FAILED" });
    expect(out.state).toEqual(before);
  });

  it("interrupted migration or installer failure rolls back: state equals the input, copy is still returned", () => {
    const before = beta13();
    const interrupted = switchChannel(before, "stable", offer("stable", "1.2.0"), trust, TARGET, HOST, { confirmed: true, failOnProject: "p2" });
    record("switch-interrupted-before-p2", "beta 1.3.0", "stable 1.2.0", interrupted);
    expect(interrupted).toMatchObject({ ok: false, code: "MIGRATION_FAILED", rolledBack: true, migratedProjects: 0 });
    expect(interrupted.state).toEqual(before);
    expect(interrupted.projectCopy).toEqual(before.projects);
    const installerFail = switchChannel(before, "stable", offer("stable", "1.2.0"), trust, TARGET, HOST, { confirmed: true, failAfterMigration: true });
    expect(installerFail).toMatchObject({ ok: false, code: "INSTALL_FAILED", rolledBack: true });
    expect(installerFail.state).toEqual(before);
  });

  it("persists the project copy through RS18 atomic save; a disconnect keeps the previous files", () => {
    const before = beta13();
    const out = switchChannel(before, "stable", offer("stable", "1.2.0"), trust, TARGET, HOST, { confirmed: true });
    const memory = new FaultInjectingMemoryFs();
    const enc = new TextEncoder();
    for (const [id, raw] of Object.entries(out.projectCopy!)) {
      expect(atomicSave(memory, `/copies/${id}.lhproj`, enc.encode(raw), { baseSha256: null }).ok).toBe(true);
    }
    memory.seed("/data/p1.lhproj", enc.encode(before.projects.p1!));
    memory.failAt(3, "torn-write");
    const failed = atomicSave(memory, "/data/p1.lhproj", enc.encode(out.state.projects.p1!));
    memory.reconnect();
    expect(failed.ok).toBe(false);
    expect(new TextDecoder().decode(memory.readFile("/data/p1.lhproj")!)).toBe(before.projects.p1);
    expect(recoverAfterInterruption(memory, "/data/p1.lhproj").target.valid).toBe(true);
    expect(memory.list("/copies").sort()).toEqual(["p1.lhproj", "p2.lhproj"]);
  });
});

describe("RS19 offer selection from an untrusted feed", () => {
  it("picks the newest valid stable offer and reports why the others were ignored", () => {
    const before = stable10();
    const feed: SignedPackage[] = [
      offer("beta", "1.5.0"),
      offer("stable", "1.9.0", {}, "beta"),
      offer("stable", "1.1.0"),
      offer("stable", "1.0.5"),
      offer("stable", "1.2.0", { target: "macos-arm64" }),
      offer("stable", "1.0.0"),
    ];
    const selection = selectChannelUpdate(before, feed, trust, TARGET, HOST);
    expect(selection.bestVersion).toBe("1.1.0");
    expect(selection.decisions.map((d) => `${d.code}${d.version ? `:${d.version}` : ""}`)).toEqual([
      "VERIFY_FAILED",
      "VERIFY_FAILED",
      "OK:1.1.0",
      "NOT_NEWER:1.0.5",
      "TARGET_MISMATCH",
      "NOT_NEWER:1.0.0",
    ]);
    matrix.push({ case: "feed-selection", selected: selection.bestVersion, decisions: selection.decisions.map((d) => d.code) });
    const none = selectChannelUpdate(before, [offer("beta", "1.5.0")], trust, TARGET, HOST);
    expect(none.best).toBeNull();
  });
});

afterAll(() => {
  const out = process.env.RS19_MATRIX_PATH;
  if (!out) return;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(
    out,
    `${JSON.stringify(
      {
        card: "RS19",
        host: { node: process.version, platform: process.platform, arch: process.arch },
        note: "Ephemeral Ed25519 test keys and fake manifests; no update server, no real signing key, no installer.",
        rows: matrix,
      },
      null,
      2,
    )}\n`,
  );
});
