// SE06 + SE11: the outbound gate blocks BEFORE the network on every real path (AI pipeline, MCP runtime),
// scopes secrets per service, audits without values, and the consent line follows the gate.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SettingsConnections } from "../routes/Connections";
import { FORMAT_VERSION, parseId, type Document } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { resetPreferencesCacheForTests } from "../preferences.ts";
import { resetSecretVaultForTests, type SecretVault } from "./vault.ts";
import {
  authorizeOutbound,
  getOutboundAudit,
  resetOutboundGateForTests,
  resolveServiceSecret,
  setProviderRequestFlowEnabled,
} from "./outboundGate.ts";
import { runAiProposal, setAiProviderFactoryForTests, buildAiContext, aiRequestDataClasses } from "../ai/aiPipeline.ts";
import { saveAiProfile, type SavedAiProfile } from "../ai/aiProfiles.ts";
import { AiOutboundNotice } from "../ai/AiOutboundNotice.tsx";
import { callMcpTool, testMcpServer } from "../mcp/mcpRuntime.ts";
import { resetMcpServersCacheForTests, saveMcpServer, validateMcpServerDraft, type SavedMcpServer } from "../mcp/mcpServers.ts";

const FAKE_KEY = "fake-key-do-not-leak-0000000000";
const KEY_REF = "sec-aaaaaaaa-1111";

function doc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-gate"),
      project_id: parseId("proj-gate"),
      title: "Gate",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            {
              id: parseId("frame-1"), kind: "frame", name: "Hero", parent_id: null, children: [], visible: true, locked: false,
              geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
              min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
            },
            {
              id: parseId("frame-secret"), kind: "frame", name: "Private", parent_id: null, children: [], visible: true, locked: false,
              geometry: { x: 0, y: 0, width: 50, height: 50, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
              min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: "private",
            },
          ],
          ordered_root_ids: [parseId("frame-1"), parseId("frame-secret")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const profile = (over: Partial<SavedAiProfile> = {}): SavedAiProfile => ({
  id: "local-a", name: "Local A", endpoint: "http://127.0.0.1:11434", model: "m", ...over,
});

beforeEach(() => {
  window.localStorage.clear();
  resetPreferencesCacheForTests();
  resetMcpServersCacheForTests();
  resetOutboundGateForTests();
});
afterEach(() => {
  cleanup();
  setAiProviderFactoryForTests(null);
  resetSecretVaultForTests(null);
  vi.restoreAllMocks();
});

function runInput(p: SavedAiProfile) {
  return { profile: p, brief: "Zmień kolor", document: doc(), selectionIds: [], engine: new ProposalEngine() };
}

describe("AI pipeline (Review, Explore, dock share runAiProposal)", () => {
  it("blocked flow: no provider is created, no fetch, localised failure kind, audit has no secret", async () => {
    const factory = vi.fn();
    setAiProviderFactoryForTests(factory);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    setProviderRequestFlowEnabled(false);
    const result = await runAiProposal(runInput(profile()));
    expect(result).toMatchObject({ ok: false, failure: { kind: "outbound_blocked" } });
    expect(factory).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("public destination is blocked before any provider call (address policy kind)", async () => {
    const factory = vi.fn();
    setAiProviderFactoryForTests(factory);
    const result = await runAiProposal(runInput(profile({ endpoint: "https://api.example.com/v1" })));
    expect(result).toMatchObject({ ok: false, failure: { kind: "endpoint_blocked" } });
    expect(factory).not.toHaveBeenCalled();
  });

  it("allowed loopback request reaches the provider factory; the key is read only after the gate says yes", async () => {
    const reveal = vi.fn(async () => FAKE_KEY);
    resetSecretVaultForTests({
      isInitialised: () => true,
      getState: () => "unlocked",
      reveal,
      lock: () => undefined,
    } as unknown as SecretVault);
    let seenKey: string | undefined;
    setAiProviderFactoryForTests(async (_p, options) => {
      seenKey = options.apiKey;
      throw Object.assign(new Error("stop here"), { code: "ENDPOINT_UNREACHABLE" });
    });
    const result = await runAiProposal(runInput(profile({ api: "openai-chat", keyRef: KEY_REF })));
    expect(result).toMatchObject({ ok: false, failure: { kind: "unreachable" } });
    expect(seenKey).toBe(FAKE_KEY);
    const audit = getOutboundAudit();
    expect(audit.map((e) => [e.action, e.allowed])).toEqual([["session", true], ["connect", true], ["secret", true]]);
    expect(JSON.stringify(audit)).not.toContain(FAKE_KEY);
  });

  it("a key id shared with another saved service is denied before the vault is touched", async () => {
    const reveal = vi.fn(async () => FAKE_KEY);
    resetSecretVaultForTests({ isInitialised: () => true, getState: () => "unlocked", reveal, lock: () => undefined } as unknown as SecretVault);
    const mine = profile({ api: "openai-chat", keyRef: KEY_REF });
    saveAiProfile(mine);
    saveAiProfile({ ...profile({ id: "local-b", name: "Local B", api: "openai-chat", keyRef: KEY_REF }) });
    setAiProviderFactoryForTests(vi.fn());
    const result = await runAiProposal(runInput(mine));
    expect(result).toMatchObject({ ok: false, failure: { kind: "outbound_blocked" } });
    expect(reveal).not.toHaveBeenCalled();
  });

  it("private layers are excluded from the context and the gate refuses them as a data class", async () => {
    const context = await buildAiContext(doc(), []);
    expect(context.summary.excludedPrivate).toEqual(["frame-secret"]);
    expect(context.text).not.toContain("frame-secret");
    expect(context.summary.dataClasses).not.toContain("private-layers");
    const decision = authorizeOutbound({ kind: "ai", id: "x", endpoint: "http://127.0.0.1:1" }, ["document-context", "private-layers"]);
    expect(decision).toMatchObject({ ok: false, code: "data_class_not_allowed", blockedClasses: ["private-layers"] });
  });

  it("export, telemetry and diagnostics classes cannot ride an AI or MCP request", () => {
    for (const kind of ["ai", "mcp"] as const) {
      const decision = authorizeOutbound({ kind, id: "x", endpoint: "http://127.0.0.1:1" }, ["export-file", "telemetry", "diagnostics"]);
      expect(decision).toMatchObject({ ok: false, code: "data_class_not_allowed" });
    }
  });
});

describe("secret scope", () => {
  it("a service without a key id reads nothing; with one it reads exactly that id", async () => {
    const reveal = vi.fn(async (ref: string) => `value-of-${ref}`);
    resetSecretVaultForTests({ isInitialised: () => true, getState: () => "unlocked", reveal, lock: () => undefined } as unknown as SecretVault);
    expect(await resolveServiceSecret({ kind: "ai", id: "n", endpoint: "http://127.0.0.1:1" })).toEqual({ ok: true, key: undefined });
    expect(await resolveServiceSecret({ kind: "ai", id: "k", endpoint: "http://127.0.0.1:1", keyRef: KEY_REF })).toEqual({ ok: true, key: `value-of-${KEY_REF}` });
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});

describe("MCP runtime", () => {
  const TOOLS = { tools: [{ name: "status", description: "s", inputSchema: { type: "object" } }] };
  function fake() {
    const calls: string[] = [];
    const impl = (async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push(body.method);
      const text = JSON.stringify({ jsonrpc: "2.0", id: body.id, result: body.method === "tools/list" ? TOOLS : body.method === "tools/call" ? { content: [{ type: "text", text: "ok" }] } : { protocolVersion: "2025-06-18", capabilities: { tools: {} } } });
      return { status: 200, type: "basic", headers: { get: () => null }, text: async () => text } as unknown as Response;
    }) as unknown as typeof fetch;
    return { fetch: impl, calls };
  }
  const server = (over: Partial<SavedMcpServer> = {}): SavedMcpServer => {
    const draft = validateMcpServerDraft({ name: "Local tools", transport: "http", url: "http://127.0.0.1:7777/mcp" });
    if (!draft.ok) throw new Error("draft");
    return { ...draft.server, tools: [{ name: "status", description: "s", noArgs: true }], toolPermissions: { status: "allow" }, ...over };
  };

  it("allowed: loopback server is called", async () => {
    const f = fake();
    const out = await testMcpServer(server(), { fetchImpl: f.fetch });
    expect(out.ok).toBe(true);
    expect(f.calls.length).toBeGreaterThan(0);
  });

  it("blocked flow: test and call never reach the network and say OUTBOUND_BLOCKED", async () => {
    setProviderRequestFlowEnabled(false);
    const f = fake();
    const tested = await testMcpServer(server(), { fetchImpl: f.fetch });
    expect(tested).toMatchObject({ ok: false, error: { code: "OUTBOUND_BLOCKED" } });
    await expect(callMcpTool(server(), "status", {}, { confirm: async () => true, fetchImpl: f.fetch })).rejects.toMatchObject({ code: "OUTBOUND_BLOCKED" });
    expect(f.calls).toEqual([]);
  });

  it("a token id that belongs to an AI profile cannot be borrowed by an MCP server", async () => {
    const reveal = vi.fn(async () => FAKE_KEY);
    resetSecretVaultForTests({ isInitialised: () => true, getState: () => "unlocked", reveal, lock: () => undefined } as unknown as SecretVault);
    saveAiProfile(profile({ api: "openai-chat", keyRef: KEY_REF }));
    const s = server({ tokenRef: KEY_REF });
    saveMcpServer(s);
    const f = fake();
    const out = await testMcpServer(s, { fetchImpl: f.fetch });
    expect(out).toMatchObject({ ok: false, error: { code: "OUTBOUND_BLOCKED" } });
    expect(reveal).not.toHaveBeenCalled();
    expect(f.calls).toEqual([]);
  });

  it("an MCP request cannot carry document context", () => {
    expect(authorizeOutbound({ kind: "mcp", id: "m", endpoint: "http://127.0.0.1:7777/mcp" }, ["document-context"])).toMatchObject({ ok: false, code: "data_class_not_allowed" });
  });
});

describe("consent line follows the gate", () => {
  it("allowed: shows host, device and data classes; a blocked flow is said", () => {
    const p = profile();
    const { rerender } = render(<AiOutboundNotice profile={p} testId="n" />);
    const note = screen.getByTestId("n");
    expect(note.getAttribute("data-allowed")).toBe("true");
    expect(note.textContent).toContain("127.0.0.1:11434");
    expect(note.textContent).toContain("to urządzenie");
    expect(note.textContent).toContain("kontekst dokumentu");
    expect(note.textContent, "only a block is worth a word").not.toContain("zablokowane");
    setProviderRequestFlowEnabled(false);
    rerender(<AiOutboundNotice profile={{ ...p }} testId="n" />);
    expect(screen.getByTestId("n").getAttribute("data-allowed")).toBe("false");
    expect(screen.getByTestId("n").textContent).toContain("zablokowane");
  });

  it("shows the real request classes: texts only when they were sent", async () => {
    const context = await buildAiContext(doc(), []);
    const classes = aiRequestDataClasses(context.summary, true);
    expect(classes).toEqual(expect.arrayContaining(["user-prompt", "document-context", "credentials"]));
    render(<AiOutboundNotice profile={profile({ keyRef: KEY_REF })} dataClasses={classes} testId="n2" />);
    expect(screen.getByTestId("n2").textContent).toContain("klucz API");
  });
});


describe("Settings probe (Review.tsx detect)", () => {
  it("blocked flow: fetching the model list sends nothing and shows the localised policy error", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    setProviderRequestFlowEnabled(false);
    render(<SettingsConnections />);
    fireEvent.change(screen.getByLabelText("Typ API serwera"), { target: { value: "openai-chat" } });
    fireEvent.change(document.getElementById("local-endpoint")!, { target: { value: "http://127.0.0.1:11434" } });
    fireEvent.click(screen.getByRole("button", { name: "Pobierz listę modeli" }));
    await waitFor(() => expect(document.body.textContent).toContain("Zablokowane przez politykę przepływu danych"));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
