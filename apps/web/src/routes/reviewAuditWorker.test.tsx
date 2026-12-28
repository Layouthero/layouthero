/**
 * The default audit runner of Review behind a fake Worker: what it does when the worker cannot measure,
 * cannot start or breaks, when it ends, and which project fonts both threads have.
 */
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document } from "@layouthero/core";
import { createScopedReview } from "@layouthero/quality";
import { keptFontFile, type RustRenderer } from "@layouthero/renderer";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { collectWorkerFonts } from "../canvas/rendererAssets.ts";
import { resetCanvasWasmBytesForTests } from "../canvas/wasmArtifact.ts";
import { Review, type QualityAuditRunner } from "./Review";
import { createReviewAuditHost, type ReviewAuditReply, type ReviewAuditRequest } from "./reviewAuditProtocol.ts";

function makeDoc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-worker"),
      project_id: parseId("proj-worker"),
      title: "Worker",
      created_at: "2026-12-28T00:00:00.000Z",
      updated_at: "2026-12-28T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeProject(document: Document, assets: unknown[] = []): LocalProject {
  const commands = new DocumentStore({ document: structuredClone(document), defaultActor: createOwnerActor("owner-1") });
  const session = {
    getNamedPoints: () => [],
    markDirty: () => undefined,
    save: async () => ({ ok: true }),
    listAssets: async () => ({ ok: true, value: { assets, rejected: [] } }),
  } as unknown as LocalProject["session"];
  return { opened: { projectId: "proj-worker" } as LocalProject["opened"], commands, session };
}

const show = (project: LocalProject, runner?: QualityAuditRunner) =>
  render(
    <MemoryRouter>
      <LocalProjectContext.Provider value={project}>
        <Review auditRunner={runner} />
      </LocalProjectContext.Provider>
    </MemoryRouter>,
  );

type Behaviour = (worker: FakeWorker, message: ReviewAuditRequest) => void;

class FakeWorker extends EventTarget {
  static made: FakeWorker[] = [];
  static behaviour: Behaviour = () => {};
  static refuse = false;
  terminated = false;
  runs = 0;
  constructor() {
    super();
    if (FakeWorker.refuse) throw new DOMException("refused by the policy", "SecurityError");
    FakeWorker.made.push(this);
  }
  postMessage(message: ReviewAuditRequest): void {
    if (message.type === "full" || message.type === "scope") this.runs += 1;
    queueMicrotask(() => FakeWorker.behaviour(this, message));
  }
  reply(data: ReviewAuditReply): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  terminate(): void {
    this.terminated = true;
  }
}

const answer: Behaviour = (worker, message) => {
  if (message.type !== "full") return;
  worker.reply({ type: "ready", run: message.run, scoped: createScopedReview(message.document, { assetHashes: [] }), measured: true });
};

const auditWorkers = () => FakeWorker.made.filter((worker) => worker.runs > 0);

beforeEach(() => {
  FakeWorker.made = [];
  FakeWorker.refuse = false;
  FakeWorker.behaviour = answer;
  resetCanvasWasmBytesForTests();
  vi.stubGlobal("Worker", FakeWorker);
  // The bytes only have to arrive; the fake worker never compiles them, and this thread fails to and measures nothing.
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetCanvasWasmBytesForTests();
});

describe("the audit worker of Review", () => {
  it("is ended once its result is here", async () => {
    show(makeProject(makeDoc()));
    await screen.findByTestId("quality-summary");
    expect(auditWorkers()).toHaveLength(1);
    expect(auditWorkers()[0]!.terminated).toBe(true);
  });

  it("is not taken at its word when it has no engine: this thread measures instead", async () => {
    const host: Array<(message: ReviewAuditRequest) => Promise<void>> = [];
    FakeWorker.behaviour = (worker, message) => {
      host[0] ??= createReviewAuditHost(
        (reply) => worker.reply(reply),
        async (): Promise<RustRenderer> => {
          throw new Error("refused by the policy");
        },
      );
      void host[0](message);
    };
    const replies: string[] = [];
    const reply = FakeWorker.prototype.reply;
    vi.spyOn(FakeWorker.prototype, "reply").mockImplementation(function (this: FakeWorker, data: ReviewAuditReply) {
      replies.push(data.type);
      reply.call(this, data);
    });
    show(makeProject(makeDoc()));
    await screen.findByTestId("quality-summary");
    expect(replies).toEqual(["unavailable"]);
    vi.restoreAllMocks();
  });

  it("is done without when it cannot be started", async () => {
    FakeWorker.refuse = true;
    show(makeProject(makeDoc()));
    await screen.findByTestId("quality-summary");
    expect(screen.queryByTestId("quality-loading")).not.toBeInTheDocument();
  });

  it("is done without when it breaks half way", async () => {
    FakeWorker.behaviour = (worker, message) => {
      if (message.type === "full") worker.dispatchEvent(new Event("error"));
    };
    show(makeProject(makeDoc()));
    await screen.findByTestId("quality-summary");
    expect(auditWorkers()[0]!.terminated).toBe(true);
    expect(screen.queryByTestId("quality-loading")).not.toBeInTheDocument();
  });
});

const fontAsset = (sha256: string) => ({ sha256, mimeType: "font/ttf", bytes: new Uint8Array([0, 1, 0, 0]) });

describe("project fonts of a check", () => {
  it("are kept by this thread too, so a check without a worker and the delivery measure with them", async () => {
    const sha = "b".repeat(64);
    let kept: Uint8Array | undefined;
    const runner: QualityAuditRunner = {
      runFull: async (document) => {
        kept = keptFontFile(sha);
        return { scoped: createScopedReview(document, {}), measured: false };
      },
      rerunScope: async () => {
        throw new Error("not asked");
      },
    };
    show(makeProject(makeDoc(), [fontAsset(sha)]), runner);
    await waitFor(() => expect(screen.getByTestId("quality-summary")).toBeInTheDocument());
    expect(kept).toEqual(fontAsset(sha).bytes);
  });

  it("are kept by this thread when the picture worker is given them", async () => {
    const sha = "c".repeat(64);
    const document = { ...makeDoc(), fonts: [{ sha256: sha, family: "Box", weight: 400, style: "normal" }] } as Document;
    const fonts = await collectWorkerFonts(document, { [sha]: "data:font/ttf;base64,AAEAAA==" });
    expect(fonts.map((font) => font.sha256)).toEqual([sha]);
    expect(keptFontFile(sha)).toEqual(new Uint8Array([0, 1, 0, 0]));
  });
});
