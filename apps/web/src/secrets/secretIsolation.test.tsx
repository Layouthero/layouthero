// D16 isolation: a vault secret never reaches .lhproj, exports, crash reports, logs, error text or
// the rendered page. The fake value is deliberately sk-shaped AND the check also runs on a plain
// token-shaped value, so it does not lean on pattern redaction. Fake values only.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { packArchive, unpackArchiveBytes, type AssetManifest } from "@layouthero/core";
import { ProviderConnectionLog, createCrashReportBuilder } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { MockIndexedDbEnvironment } from "../storage/__tests__/mockIndexedDb.ts";
import { buildExportBundle } from "../export/exportBundle.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { aiFailureDetail } from "../ai/aiFailureText.ts";
import { runAiProposal, setAiProviderFactoryForTests } from "../ai/aiPipeline.ts";
import { saveAiProfile } from "../ai/aiProfiles.ts";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests } from "../preferences.ts";
import { SecretVault, VaultError, resetSecretVaultForTests, setVaultEnvForTests } from "./vault.ts";

const SECRETS = ["sk-test-FAKE-isolation-0000000000", "plainTokenFAKE0123456789abcdefXYZ"];
const PASS = "fake isolation passphrase 1";

let env: MockIndexedDbEnvironment;
let vault: SecretVault;

beforeEach(async () => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  env = new MockIndexedDbEnvironment();
  setVaultEnvForTests({ indexedDB: env.factory, iterations: 1000 });
  vault = new SecretVault();
  resetSecretVaultForTests(vault);
  await vault.create(PASS, PASS);
});
afterEach(() => {
  cleanup();
  setAiProviderFactoryForTests(null);
  resetSecretVaultForTests(null);
  setVaultEnvForTests(null);
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const latin1 = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

function leaks(haystack: string): string[] {
  return SECRETS.filter((secret) => haystack.includes(secret));
}

describe("grep control", () => {
  it("the checker does see a secret that is present (it is not vacuous)", () => {
    expect(leaks(`prefix ${SECRETS[0]} suffix`)).toEqual([SECRETS[0]]);
    expect(leaks(`prefix ${SECRETS[1]} suffix`)).toEqual([SECRETS[1]]);
    expect(leaks("clean")).toEqual([]);
  });
});

describe("secret isolation", () => {
  it("with secrets in the unlocked vault and a keyed profile, exports and .lhproj contain none", async () => {
    const ids: string[] = [];
    for (const [index, secret] of SECRETS.entries()) ids.push(await vault.add(`k${index}`, secret));
    saveAiProfile({ id: "keyed", name: "Keyed", endpoint: "http://127.0.0.1:65502", model: "m", api: "openai-chat", keyRef: ids[0]! });

    const document = makeInspectDocument();
    const bundle = await buildExportBundle(document, {});
    if (!bundle.ok) throw new Error(bundle.error);
    expect(bundle.value.files.some((file) => file.kind === "lhproj")).toBe(true);
    for (const file of bundle.value.files) {
      const body = file.text ?? latin1(file.bytes ?? new Uint8Array());
      expect(leaks(body), file.path).toEqual([]);
      if (file.kind === "lhproj" && file.bytes) {
        const unpacked = await unpackArchiveBytes(file.bytes);
        expect(unpacked.ok).toBe(true);
        expect(leaks(JSON.stringify({ ...unpacked, assets: undefined })), file.path).toEqual([]);
      }
    }

    const manifest: AssetManifest = { assets: {} };
    const packed = await packArchive({ document, assets: {}, manifest });
    expect(packed.ok).toBe(true);
    expect(leaks(latin1(packed.bytes!))).toEqual([]);
    // The only places a profile points at a key is an id, which is not a secret.
    expect(window.localStorage.getItem(PREFERENCES_STORAGE_KEY)).toContain(ids[0]!);
    expect(leaks(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "")).toEqual([]);
  });

  it("crash reports redact a secret that ends up in an error message or stack", () => {
    const crash = createCrashReportBuilder({ appVersion: "test" });
    // Only the sk-shaped value is covered by shared pattern redaction; vault code never puts either into an error.
    const report = crash.capture({ name: "Error", message: `fetch failed for ${SECRETS[0]}`, stack: `at call (${SECRETS[0]})` });
    expect(leaks(JSON.stringify(report))).toEqual([]);
  });

  it("vault errors, AI failures and connection logs never carry a secret", async () => {
    const id = await vault.add("k", SECRETS[1]!);
    const errors: unknown[] = [];
    for (const attempt of [
      () => vault.reveal("missing"),
      () => vault.add("", SECRETS[1]!),
      () => vault.changePassphrase(`${SECRETS[1]}`, "x", "x"),
      () => vault.destroy(SECRETS[1]!, "en"),
    ]) {
      try {
        await attempt();
      } catch (error) {
        errors.push(error);
        expect(error).toBeInstanceOf(VaultError);
      }
    }
    expect(errors).toHaveLength(4);
    expect(leaks(errors.map((error) => `${(error as Error).message}\n${(error as Error).stack}`).join("\n"))).toEqual([]);

    // A real pipeline run against a server that rejects the key: Authorization is sent, nothing leaks.
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      seen.push((init.headers as Record<string, string>).Authorization ?? "");
      return new Response("{}", { status: 401 });
    }));
    saveAiProfile({ id: "keyed", name: "Keyed", endpoint: "http://127.0.0.1:65503", model: "m", api: "openai-chat", keyRef: id });
    const log = new ProviderConnectionLog();
    const result = await runAiProposal({
      profile: { id: "keyed", name: "Keyed", endpoint: "http://127.0.0.1:65503", model: "m", api: "openai-chat", keyRef: id },
      brief: "x",
      document: makeInspectDocument(),
      selectionIds: [],
      engine: new ProposalEngine(),
      log,
    });
    expect(seen).toEqual([`Bearer ${SECRETS[1]}`]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(leaks(JSON.stringify(result.failure))).toEqual([]);
    expect(leaks(JSON.stringify(log.list()))).toEqual([]);

    // TechnicalDetails (the only free-text sink next to errors) and the whole page stay clean.
    render(<TechnicalDetails text={aiFailureDetail(result.failure) ?? ""} />);
    expect(leaks(document.body.innerHTML)).toEqual([]);
    expect(screen.getByText(/rejected the API key/)).toBeInTheDocument();
  });
});
