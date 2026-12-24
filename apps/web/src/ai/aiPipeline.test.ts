import { afterEach, describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { ProviderError, ProviderErrorCode } from "@layouthero/provider";
import { runAiProposal, setAiProviderFactoryForTests, buildAiContext } from "./aiPipeline.ts";
import { FakeProvider, TEST_PROFILE, greenFrameOperations } from "./aiTest.fixture.ts";

function node(id: string, name: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "frame",
    name,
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
    ...extra,
  } as Node;
}

function doc(): Document {
  const iso = "2026-12-20T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ai"),
      project_id: parseId("proj-ai"),
      title: "AI",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [
            node("frame-1", "Hero"),
            node("frame-secret", "Secret", { semantic_role: "private" }),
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

afterEach(() => setAiProviderFactoryForTests(null));

function use(handler: ConstructorParameters<typeof FakeProvider>[0]): FakeProvider {
  const provider = new FakeProvider(handler);
  setAiProviderFactoryForTests(async () => provider);
  return provider;
}

const base = () => ({ profile: TEST_PROFILE, brief: "Zmień kolor", document: doc(), selectionIds: ["frame-1"], engine: new ProposalEngine() });

describe("AI pipeline (D02) with a fake provider", () => {
  it("has no provider without a saved profile and never calls anything", async () => {
    const provider = use(() => ({ proposal_id: "x", summary: "", operations: [] }));
    const result = await runAiProposal({ ...base(), profile: null });
    expect(result).toMatchObject({ ok: false, failure: { kind: "no_profile" } });
    expect(provider.calls).toHaveLength(0);
  });

  it("sends the brief and a compact context of the selection, never private layers", async () => {
    const provider = use(() => ({ proposal_id: "p", summary: "ok", operations: greenFrameOperations(doc(), "frame-1") }));
    const result = await runAiProposal(base());
    expect(result.ok).toBe(true);
    const call = provider.calls[0]!;
    expect(call.prompt).toContain("Zmień kolor");
    expect(call.prompt).toContain('"selected_frames":["frame-1"]');
    expect(call.prompt).not.toContain("frame-secret");
    expect(call.context).toMatchObject({ document_id: "doc-ai", project_id: "proj-ai", revision: 1 });
    if (result.ok) {
      expect(result.proposal.status).toBe("draft");
      expect(result.proposal.base_revision).toBe(1);
      expect(result.context.excludedPrivate).toEqual(["frame-secret"]);
    }
  });

  it("without a selection the context is every public root, still without private layers", async () => {
    const built = await buildAiContext(doc(), []);
    expect(built.summary.frameIds).toEqual(["frame-1"]);
    expect(built.text).not.toContain("frame-secret");
    expect(built.text.length).toBeLessThanOrEqual(12_000);
  });

  it("sends the width ranges, span and overrides the new operations refer to", async () => {
    const document = doc();
    expect((await buildAiContext(document, [])).text).not.toContain('"breakpoints"');
    document.manifest.breakpoints = [{ id: parseId("bp-mobile"), name: "Mobile", min_width: 0, max_width: 600 }];
    const root = document.manifest.pages[0]!.nodes[0]!;
    root.width_overrides = [{ range_ids: [parseId("bp-mobile")], set: { visible: false } }];
    root.grid_span = { columns: 2 };
    const context = JSON.parse((await buildAiContext(document, [])).text) as {
      breakpoints: { id: { value: string } }[];
      nodes: Record<string, { width_overrides?: unknown; grid_span?: unknown }>;
    };
    expect(context.breakpoints.map((range) => range.id.value)).toEqual(["bp-mobile"]);
    expect(context.nodes[root.id.value]!.grid_span).toEqual({ columns: 2 });
    expect(context.nodes[root.id.value]!.width_overrides).toEqual(root.width_overrides);
  });

  it("rejects the whole batch when one operation is invalid (AI06) and creates no proposal", async () => {
    use(() => ({
      proposal_id: "p",
      summary: "",
      operations: [
        ...greenFrameOperations(doc(), "frame-1"),
        { kind: "DropEverything", id: { value: "frame-1" } },
      ],
    }));
    const engine = new ProposalEngine();
    const result = await runAiProposal({ ...base(), engine });
    expect(result).toMatchObject({ ok: false, failure: { kind: "rejected" } });
    expect(engine.listProposals()).toHaveLength(0);
  });

  it("rejects output without an operations list and an empty list", async () => {
    use(() => ({ proposal_id: "p", summary: "no ops" }));
    expect(await runAiProposal(base())).toMatchObject({ ok: false, failure: { kind: "invalid_output" } });
    use(() => ({ proposal_id: "p", summary: "", operations: [] }));
    expect(await runAiProposal(base())).toMatchObject({ ok: false, failure: { kind: "empty" } });
  });

  it("maps provider errors to typed failures", async () => {
    const cases: Array<[ProviderErrorCode, string]> = [
      [ProviderErrorCode.ENDPOINT_UNREACHABLE, "unreachable"],
      [ProviderErrorCode.REQUEST_TIMEOUT, "timeout"],
      [ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED, "endpoint_blocked"],
      [ProviderErrorCode.INTERNAL_ERROR, "provider_error"],
    ];
    for (const [code, kind] of cases) {
      use(() => {
        throw new ProviderError(code);
      });
      expect(await runAiProposal(base())).toMatchObject({ ok: false, failure: { kind } });
    }
  });

  it("aborts an in-flight request and reports cancelled without touching the document", async () => {
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    const provider = use(
      (_input, signal) =>
        new Promise((_resolve, reject) => {
          signal?.onCancel(() => reject(new ProviderError(ProviderErrorCode.REQUEST_CANCELLED)));
        }),
    );
    const controller = new AbortController();
    const pending = runAiProposal({ ...base(), signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(provider.calls).toHaveLength(1);
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, failure: { kind: "cancelled" } });
    expect(store.getRevision()).toBe(1);
  });

  it("an already aborted signal never calls the provider", async () => {
    const provider = use(() => ({ proposal_id: "p", summary: "", operations: [] }));
    const controller = new AbortController();
    controller.abort();
    expect(await runAiProposal({ ...base(), signal: controller.signal })).toMatchObject({
      ok: false,
      failure: { kind: "cancelled" },
    });
    expect(provider.calls).toHaveLength(0);
  });
});
