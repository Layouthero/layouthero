// @vitest-environment node
// B3: the real pipeline -> OpenAiChatProvider -> fetch against a stub OpenAI-compatible server on
// 127.0.0.1 (GET /v1/models, POST /v1/chat/completions). No real model, no external network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
} from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { runAiProposal, setAiProviderFactoryForTests } from "./aiPipeline.ts";
import { greenFrameOperations } from "./aiTest.fixture.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";
import { startOpenAiStub, type OpenAiStub } from "../test/openaiStubServer.ts";

function doc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-stub"),
      project_id: parseId("proj-stub"),
      title: "Stub",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            {
              id: parseId("frame-1"),
              kind: "frame",
              name: "Hero",
              parent_id: null,
              children: [],
              visible: true,
              locked: false,
              geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
              layout: { kind: "none" },
              size_mode: ["fixed", "fixed"],
              min: [0, 0],
              max: [10000, 10000],
              paint: { kind: "none" },
              asset_ref: null,
              component_ref: null,
              overrides: {},
              semantic_role: null,
            },
          ],
          ordered_root_ids: [parseId("frame-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

let stub: OpenAiStub | null = null;
beforeEach(() => setAiProviderFactoryForTests(null));
afterEach(async () => {
  vi.restoreAllMocks();
  await stub?.close();
  stub = null;
});

const input = (profile: SavedAiProfile, extra: Partial<Parameters<typeof runAiProposal>[0]> = {}) => ({
  profile,
  brief: "Zmień kolor ramki na zielony",
  document: doc(),
  selectionIds: ["frame-1"],
  engine: new ProposalEngine(),
  ...extra,
});

const green = () => JSON.stringify({ summary: "Zielona ramka", operations: greenFrameOperations(doc(), "frame-1") });

describe("openai-chat stub: valid proposal -> apply -> undo", () => {
  it("probes /v1/models, posts a non-streaming JSON-mode chat, applies once and undoes", async () => {
    stub = await startOpenAiStub({ content: green });
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const result = await runAiProposal(input(stub.profile, { engine, document: store.getDocument() }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(stub.requests.map((r) => `${r.method} ${r.url}`)).toEqual(["GET /v1/models", "POST /v1/chat/completions"]);
    const chat = stub.requests[1]!;
    expect(chat.body).toMatchObject({ model: "stub-model", stream: false, response_format: { type: "json_object" } });
    const [system, user] = chat.body!.messages;
    expect(system).toMatchObject({ role: "system" });
    expect(system!.content).toContain("SetStyle");
    expect(system!.content).toContain("CreateToken");
    expect(user).toMatchObject({ role: "user" });
    expect(user!.content).toContain("Zmień kolor ramki na zielony");
    expect(user!.content).toContain('"selected_frames":["frame-1"]');
    // No key, no token: nothing authorization-shaped is ever sent.
    for (const request of stub.requests) expect(request.headers.authorization).toBeUndefined();
    expect(result.summary).toBe("Zielona ramka");
    expect(store.getRevision()).toBe(1);

    const applied = engine.applyProposal(store, result.proposal.id, "owner-1");
    expect(applied.ok).toBe(true);
    expect(store.getRevision()).toBe(2);
    const paint = () => store.getDocument().manifest.pages[0]!.nodes[0]!.paint;
    expect(paint()).toEqual({ kind: "solid", r: 16, g: 185, b: 129, a: 255 });
    expect(engine.undoProposal(store, result.proposal.id).ok).toBe(true);
    expect(paint()).toEqual({ kind: "none" });
  });

  it("parses JSON that the model wrapped in prose and a code fence", async () => {
    stub = await startOpenAiStub({ content: () => `Jasne! Oto propozycja:\n\`\`\`json\n${green()}\n\`\`\`\nMiłej pracy.` });
    const result = await runAiProposal(input(stub.profile));
    expect(result.ok).toBe(true);
  });

  it("parses the first JSON object inside plain prose", async () => {
    stub = await startOpenAiStub({ content: () => `Proponuję tak: ${green()} — to wszystko.` });
    const result = await runAiProposal(input(stub.profile));
    expect(result.ok).toBe(true);
  });

  it("retries once without response_format when the server rejects JSON mode", async () => {
    stub = await startOpenAiStub({ content: green, rejectResponseFormat: true });
    const result = await runAiProposal(input(stub.profile));
    expect(result.ok).toBe(true);
    const posts = stub.requests.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[0]!.body!.response_format).toEqual({ type: "json_object" });
    expect(posts[1]!.body!.response_format).toBeUndefined();
  });

  it("keeps private layers out of the prompt", async () => {
    stub = await startOpenAiStub({ content: green });
    const document = doc();
    const frame = document.manifest.pages[0]!.nodes[0]!;
    const secret = { ...frame, id: parseId("secret-frame"), name: "TAJNE", semantic_role: "private" };
    document.manifest.pages[0]!.nodes.push(secret);
    document.manifest.pages[0]!.ordered_root_ids.push(secret.id);
    const result = await runAiProposal(input(stub.profile, { document, selectionIds: [] }));
    expect(result.ok).toBe(true);
    const sent = JSON.stringify(stub.requests.find((r) => r.method === "POST")!.body);
    expect(sent).not.toContain("secret-frame");
    expect(sent).not.toContain("TAJNE");
  });
});

describe("openai-chat stub: failures", () => {
  it("non-JSON answer is invalid_output", async () => {
    stub = await startOpenAiStub({ content: () => "Przepraszam, nie umiem tego zrobić." });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "invalid_output" } });
  });

  it("M3-01.01: broken JSON fails once and no part of it becomes a command", async () => {
    stub = await startOpenAiStub({ content: () => green().slice(0, -20) });
    const engine = new ProposalEngine();
    const result = await runAiProposal(input(stub.profile, { engine }));
    expect(result).toMatchObject({ ok: false, failure: { kind: "invalid_output" } });
    expect(engine.listProposals()).toHaveLength(0);
  });

  it("M3-01.01: a cancelled request ends as cancelled and proposes nothing", async () => {
    stub = await startOpenAiStub({ content: green, delayMs: 5_000 });
    const engine = new ProposalEngine();
    const controller = new AbortController();
    const run = runAiProposal(input(stub.profile, { engine, signal: controller.signal }));
    await vi.waitFor(() => expect(stub!.requests.some((r) => r.method === "POST")).toBe(true));
    controller.abort();
    expect(await run).toMatchObject({ ok: false, failure: { kind: "cancelled" } });
    expect(engine.listProposals()).toHaveLength(0);
  });

  it("JSON without an operations list is invalid_output", async () => {
    stub = await startOpenAiStub({ content: () => JSON.stringify({ summary: "x" }) });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "invalid_output" } });
  });

  it("rejects the whole batch for one invalid operation and leaves the document alone", async () => {
    stub = await startOpenAiStub({
      content: () =>
        JSON.stringify({
          summary: "",
          operations: [
            ...greenFrameOperations(doc(), "frame-1"),
            { kind: "SetStyle", id: { value: "frame-1" }, paint: "not-a-paint" },
          ],
        }),
    });
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const result = await runAiProposal(input(stub.profile, { engine }));
    expect(result).toMatchObject({ ok: false, failure: { kind: "rejected" } });
    if (!result.ok) expect(result.failure.issues?.length).toBeGreaterThan(0);
    expect(engine.listProposals()).toHaveLength(0);
    expect(store.getRevision()).toBe(1);
  });

  it("an operation kind the model invented is rejected", async () => {
    stub = await startOpenAiStub({ content: () => JSON.stringify({ operations: [{ kind: "FormatDisk" }] }) });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "rejected" } });
  });

  it("401 on the probe says a token is required and unsupported", async () => {
    stub = await startOpenAiStub({ requireToken: true });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "auth_failed" } });
    if (!result.ok) expect(result.failure.message).toContain("token wymagany — nieobsługiwane");
    for (const request of stub.requests) expect(request.headers.authorization).toBeUndefined();
  });

  it("does not follow redirects (blocked, target never requested)", async () => {
    stub = await startOpenAiStub({ redirectChat: true });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "endpoint_blocked" } });
    expect(stub.requests.map((r) => r.url)).toEqual(["/v1/models", "/v1/chat/completions"]);
  });

  it("cancel aborts the in-flight HTTP request", async () => {
    stub = await startOpenAiStub({ delayMs: 3000 });
    const controller = new AbortController();
    const pending = runAiProposal(input(stub.profile, { signal: controller.signal }));
    for (let i = 0; i < 100 && !stub.requests.some((r) => r.method === "POST"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(stub.requests.some((r) => r.method === "POST")).toBe(true);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, failure: { kind: "cancelled" } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stub.aborted()).toBe(true);
  });

  it("times out when the model does not answer in time", async () => {
    stub = await startOpenAiStub({ delayMs: 3000 });
    const started = Date.now();
    const result = await runAiProposal(input(stub.profile, { timeoutMs: 300 }));
    expect(result).toMatchObject({ ok: false, failure: { kind: "timeout" } });
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("discards an oversized response (> 1 MiB)", async () => {
    stub = await startOpenAiStub({ oversizeBytes: 1_300_000 });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "invalid_output" } });
    if (!result.ok) expect(result.failure.message).toContain("limit");
  });

  it("reports an unreachable endpoint", async () => {
    const closed = await startOpenAiStub();
    const profile = closed.profile;
    await closed.close();
    const result = await runAiProposal(input(profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "unreachable" } });
  });

  it("never sends a request to a non-loopback endpoint", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await runAiProposal(
      input({ id: "cloud", name: "Cloud", endpoint: "https://api.example.com", model: "x", api: "openai-chat" }),
    );
    expect(result).toMatchObject({ ok: false, failure: { kind: "endpoint_blocked" } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
