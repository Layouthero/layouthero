// @vitest-environment node
// Integration: the real pipeline -> LocalModelGateway -> LocalModelProvider -> fetch against a stub
// HTTP server on 127.0.0.1 that speaks the API shape packages/provider/src/local.ts expects
// (GET /capabilities, POST /propose with {input}). No real model, no external network.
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
import { startStub, type Stub } from "../test/aiStubServer.ts";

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

let stub: Stub | null = null;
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

describe("local stub server: valid proposal -> apply -> undo", () => {
  it("probes capabilities, posts brief + context to /propose, applies once and undoes", async () => {
    stub = await startStub({ propose: () => ({ proposal_id: "stub-1", summary: "Zielona ramka", operations: greenFrameOperations(doc(), "frame-1") }) });
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const result = await runAiProposal(input(stub.profile, { engine, document: store.getDocument() }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(stub.requests.map((r) => `${r.method} ${r.url}`)).toEqual(["GET /v1/capabilities", "POST /v1/propose"]);
    const posted = stub.requests[1]!.body as { input: { prompt: string; context: { revision: number } } };
    expect(posted.input.prompt).toContain("Zmień kolor ramki na zielony");
    expect(posted.input.prompt).toContain('"selected_frames":["frame-1"]');
    expect(posted.input.context.revision).toBe(1);
    expect(result.summary).toBe("Zielona ramka");
    expect(store.getRevision()).toBe(1);

    const applied = engine.applyProposal(store, result.proposal.id, "owner-1");
    expect(applied.ok).toBe(true);
    expect(store.getRevision()).toBe(2);
    const paint = () => store.getDocument().manifest.pages[0]!.nodes[0]!.paint;
    expect(paint()).toEqual({ kind: "solid", r: 16, g: 185, b: 129, a: 255 });

    const undone = engine.undoProposal(store, result.proposal.id);
    expect(undone.ok).toBe(true);
    expect(paint()).toEqual({ kind: "none" });
  });
});

describe("local stub server: failures", () => {
  it("rejects the whole batch for one invalid operation and leaves the document alone", async () => {
    stub = await startStub({
      propose: () => ({
        proposal_id: "bad",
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

  it("reports an unreachable endpoint", async () => {
    const closed = await startStub();
    const profile = closed.profile;
    await closed.close();
    const result = await runAiProposal(input(profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "unreachable" } });
  });

  it("times out when the model does not answer in time", async () => {
    stub = await startStub({ delayMs: 3000 });
    const started = Date.now();
    const result = await runAiProposal(input(stub.profile, { timeoutMs: 300 }));
    expect(result).toMatchObject({ ok: false, failure: { kind: "timeout" } });
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("cancel aborts the in-flight HTTP request", async () => {
    stub = await startStub({ delayMs: 3000 });
    const controller = new AbortController();
    const pending = runAiProposal(input(stub.profile, { signal: controller.signal }));
    for (let i = 0; i < 100 && !stub.requests.some((r) => r.url === "/v1/propose"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(stub.requests.some((r) => r.url === "/v1/propose")).toBe(true);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, failure: { kind: "cancelled" } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stub.aborted()).toBe(true);
  });

  it("denies applying after the document changed (stale) and does not change it", async () => {
    stub = await startStub({ propose: () => ({ proposal_id: "s", summary: "", operations: greenFrameOperations(doc(), "frame-1") }) });
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    const engine = new ProposalEngine();
    const result = await runAiProposal(input(stub.profile, { engine, document: store.getDocument() }));
    if (!result.ok) throw new Error("expected proposal");
    const external = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: "Edited elsewhere" } }],
      actor: createOwnerActor("owner-1"),
    });
    expect(external.ok).toBe(true);
    const applied = engine.applyProposal(store, result.proposal.id, "owner-1");
    expect(applied).toMatchObject({ ok: false, error: { code: "STALE_CONFLICT" } });
    expect(store.getRevision()).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
  });

  it("does not follow redirects (blocked, target never requested)", async () => {
    stub = await startStub({ redirectPropose: true });
    const result = await runAiProposal(input(stub.profile));
    expect(result).toMatchObject({ ok: false, failure: { kind: "endpoint_blocked" } });
    expect(stub.requests.map((r) => r.url)).toEqual(["/v1/capabilities", "/v1/propose"]);
  });

  it("never sends a request to a non-loopback endpoint", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await runAiProposal(
      input({ id: "cloud", name: "Cloud", endpoint: "https://api.example.com/v1", model: "x" }),
    );
    expect(result).toMatchObject({ ok: false, failure: { kind: "endpoint_blocked" } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
