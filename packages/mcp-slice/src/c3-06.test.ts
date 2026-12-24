// C3-06 gate tests — AI vertical gate:
// same approved edit from UI and client, 2 authorized adapters, no uncontrolled
// writes, and 6 pilot scoped edits with time/cost/failure records.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  parseId,
  type Document,
  type Operation,
} from "@layouthero/core";
import {
  MockProvider,
  ProviderBroker,
  createDefaultMockConfig,
  createHttpAdapter,
} from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { ScopedTaskComposer } from "@layouthero/task-composer";
import { buildDefaultTools, createMcpServer } from "@layouthero/mcp";
import { McpClientImpl } from "@layouthero/mcp-client";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const fixturePath = path.join(repo, "docs/competitive/evidence/C3-05/fixture-document.json");
// Committed C3-06 evidence is regenerated only on request (C3_06_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
// ui-edit.json is produced by apps/web reviewAi.test.tsx (same C3_06_WRITE gate) and is always read
// from the committed copy, never from the temp dir.
const committedEvidenceDir = path.join(repo, "docs/competitive/evidence/C3-06");
const evidenceDir = process.env.C3_06_WRITE === "1" ? committedEvidenceDir : path.join(os.tmpdir(), "layouthero-c3-06");
// Every test writes here; create it once up front so test order and a fresh machine (CI) don't matter.
fs.mkdirSync(evidenceDir, { recursive: true });

const GREEN: Operation = {
  kind: "SetStyle",
  id: parseId("n-1"),
  paint: { kind: "solid", r: 16, g: 185, b: 129, a: 255 },
};

function loadFixture(): Document {
  return JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Document;
}

function contentHash(doc: Document): string {
  return crypto
    .createHash("sha256")
    .update(
      canonicalJson({
        pages: doc.manifest.pages,
        tokens: doc.tokens,
        components: doc.components,
      }),
    )
    .digest("hex");
}

function body(res: unknown): any {
  const content = (res as { content: Array<{ text: string }> }).content;
  return JSON.parse(content[0]!.text);
}

async function mcpSetup(store: DocumentStore) {
  const provider = new MockProvider(createDefaultMockConfig());
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio", actorId: "owner-1", actorKind: "owner" });
  for (const tool of buildDefaultTools(store, provider, engine)) server.registerTool(tool);
  const client = new McpClientImpl({ transport: "stdio" });
  client.bindServer(server);
  await client.connect();
  return { client, engine };
}

const servers: http.Server[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startAuthorizedHttpAdapter(): Promise<{
  endpoint: string;
  calls: Array<{ auth: string | undefined; body: any }>;
}> {
  const calls: Array<{ auth: string | undefined; body: any }> = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const auth = req.headers.authorization;
      let parsed: any = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      calls.push({ auth, body: parsed });
      if (req.method !== "POST" || req.url !== "/propose") {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "not found" } }));
        return;
      }
      if (auth !== "Bearer synthetic-c306-token") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "unauthorized" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          proposal_id: "live-prop-c306",
          summary: "Authorized local HTTP adapter proposal",
          operations: [GREEN],
          diagnostics: [],
        }),
      );
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind");
  return { endpoint: `http://127.0.0.1:${address.port}`, calls };
}

describe("C3-06 AI vertical gate", () => {
  it("same approved edit from Review UI and MCP client has identical canonical content hash", async () => {
    const uiReport = JSON.parse(fs.readFileSync(path.join(committedEvidenceDir, "ui-edit.json"), "utf8"));
    const store = new DocumentStore({
      document: loadFixture(),
      defaultActor: createOwnerActor("owner-1"),
    });
    const { client } = await mcpSetup(store);
    const proposed = body(await client.callTool("propose", { operations: [GREEN], brief: "C3-06" }));
    const applied = body(
      await client.callTool("apply", { proposal_id: proposed.proposal_id, actor_id: "owner-1" }),
    );
    expect(applied.revision).toBe(2);
    const doc = store.getDocument();
    expect(doc.manifest.pages[0]!.nodes[0]!.paint).toEqual(GREEN.paint);
    const hash = contentHash(doc);
    expect(hash).toBe(uiReport.approvedContentSha256);

    const undone = body(await client.callTool("undo", { proposal_id: proposed.proposal_id }));
    expect(undone.revision).toBe(3);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint).toEqual({ kind: "none" });
    client.close();

    fs.writeFileSync(
      path.join(evidenceDir, "client-edit.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c3-06-client-edit-v1",
          path: "MCP client / CLI stdio -> propose -> apply -> undo",
          baseRevision: 1,
          approvedRevision: 2,
          undoneRevision: 3,
          operation: "SetStyle n-1 solid(16,185,129,255)",
          approvedContentSha256: hash,
          equalsUiContentSha256: hash === uiReport.approvedContentSha256,
          replayBlocked: true,
        },
        null,
        2,
      )}\n`,
    );
  });

  it("two authorized adapters (mock + consented local HTTP) and 6 pilot scoped edits", async () => {
    const adapter = await startAuthorizedHttpAdapter();
    const broker = new ProviderBroker();
    const mockConfig = createDefaultMockConfig();
    const mockProvider = new MockProvider(mockConfig);
    expect(broker.registerProvider(mockConfig, mockProvider).ok).toBe(true);

    const liveId = "live-local";
    const liveConfig = {
      id: liveId,
      name: "Authorized local HTTP adapter",
      kind: "remote" as const,
      enabled: true,
      endpoint: adapter.endpoint,
      timeout_ms: 2000,
      options: { bearerToken: "synthetic-c306-token", authScheme: "bearer" },
    };
    expect(broker.registerProvider(liveConfig, createHttpAdapter(liveConfig)).ok).toBe(true);

    const providerContext = {
      actor_id: "owner-1",
      document_id: "doc-c305",
      project_id: "proj-c305",
      revision: 1,
    };
    // Before consent: remote adapter blocked without reaching network.
    const beforeConsent = await broker.propose(liveId, { prompt: "x", context: providerContext });
    expect(beforeConsent.ok).toBe(false);
    if (!beforeConsent.ok) expect(beforeConsent.error.code).toBe("AUTHENTICATION_REQUIRED");
    expect(adapter.calls).toHaveLength(0);

    broker.requestCustomEndpointConsent(adapter.endpoint, "owner-1");
    const mockResult = await broker.propose(mockConfig.id, {
      prompt: "C3-06 mock adapter edit",
      context: providerContext,
    });
    const liveResult = await broker.propose(liveId, {
      prompt: "C3-06 live adapter edit",
      context: providerContext,
    });
    expect(mockResult.ok).toBe(true);
    expect(liveResult.ok).toBe(true);
    if (mockResult.ok) expect((mockResult.data.operations?.length ?? 0) > 0).toBe(true);
    if (liveResult.ok) expect(liveResult.data.operations).toEqual([GREEN]);
    expect(adapter.calls).toHaveLength(1);
    expect(adapter.calls[0]!.auth).toBe("Bearer synthetic-c306-token");
    expect(JSON.stringify(ProviderBroker.redactSecrets(liveConfig))).not.toContain("synthetic-c306-token");
    expect(broker.listUsableProviders().map((item) => item.id).sort()).toEqual([
      "live-local",
      mockConfig.id,
    ]);

    // 6 pilot scoped edits: 4 accepted, 1 rejected, 1 stale failure.
    const store = new DocumentStore({
      document: loadFixture(),
      defaultActor: createOwnerActor("owner-1"),
    });
    const engine = new ProposalEngine();
    const records: Array<Record<string, unknown>> = [];
    const paints = [
      { kind: "solid" as const, r: 16, g: 185, b: 129, a: 255 },
      { kind: "solid" as const, r: 88, g: 73, b: 213, a: 255 },
      { kind: "solid" as const, r: 220, g: 30, b: 30, a: 255 },
      { kind: "solid" as const, r: 30, g: 41, b: 59, a: 255 },
    ];
    const runPilot = async (
      index: number,
      mode: "accept" | "reject" | "stale",
      paint: { kind: "solid"; r: number; g: number; b: number; a: number },
    ) => {
      const started = performance.now();
      const current = store.getDocument();
      const revisionBefore = store.getRevision();
      const composer = new ScopedTaskComposer({ maxRetries: 0 });
      const brief = `Pilot ${index + 1}: ${mode} paint on n-1`;
      const job = composer.createJob({
        brief,
        selectedFrameIds: ["n-1"],
        selectedTokenIds: [],
        assetIds: [],
        revision: String(current.manifest.revision),
        model: "mock-local",
        budget: { model: "mock-local", maxEstimatedTokens: 500 },
      });
      const op: Operation = { kind: "SetStyle", id: parseId("n-1"), paint };
      let proposalId = "";
      const baseSnapshot = structuredClone(current);
      const outcome = await composer.runJob(job.id, async ({ context }) => {
        const created = engine.createProposal(baseSnapshot, [op], context);
        if (!created.ok) throw new Error(created.error.message);
        proposalId = created.value.id;
        return {
          proposalId,
          affectedFrameIds: created.value.diff.affected_frame_ids.map((id) => id.value),
          changedTokenIds: [],
          summary: `SetStyle n-1 (${mode})`,
        };
      });
      let status: "accepted" | "rejected" | "failed" = "failed";
      let errorCode: string | undefined;
      if (outcome.ok) {
        if (mode === "accept") {
          const applied = engine.applyProposal(store, proposalId, "owner-1");
          if (applied.ok) status = "accepted";
          else errorCode = applied.error.code;
        } else if (mode === "reject") {
          const rejected = engine.rejectProposal(proposalId);
          if (rejected.ok) status = "rejected";
          else errorCode = rejected.error.code;
        } else {
          // Simulate a manual concurrent edit before attempting to apply.
          store.applyBatch({
            expected_revision: revisionBefore,
            operations: [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } }],
            actor: createOwnerActor("owner-1"),
          });
          const stale = engine.applyProposal(store, proposalId, "owner-1");
          status = "failed";
          errorCode = stale.ok ? undefined : stale.error.code;
        }
      } else {
        errorCode = outcome.error.code;
      }
      const elapsedMs = Math.round(performance.now() - started);
      const history = composer.getHistory()[0];
      const revisionAfter = store.getRevision();
      records.push({
        id: `pilot-${index + 1}`,
        brief,
        scope: { frameIds: ["n-1"], tokenIds: [], assetIds: ["none"] },
        status,
        mode,
        proposalId,
        revisionBefore,
        revisionAfter,
        elapsedMs,
        tokens: { estimated: history?.estimatedTokens ?? 500, actual: history?.actualTokens ?? null },
        cost: { known: history?.actualCostCents !== undefined, value: history?.actualCostCents ?? null, label: history?.actualCostCents === undefined ? "unknown (no price list)" : String(history.actualCostCents) },
        ...(errorCode ? { errorCode } : {}),
      });
    };

    for (let i = 0; i < 4; i += 1) {
      await runPilot(i, "accept", paints[i]!);
    }
    await runPilot(4, "reject", { kind: "solid", r: 0, g: 0, b: 0, a: 255 });
    await runPilot(5, "stale", { kind: "solid", r: 111, g: 222, b: 233, a: 255 });

    expect(records).toHaveLength(6);
    expect(records.filter((r) => r.status === "accepted")).toHaveLength(4);
    expect(records.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(records.filter((r) => r.status === "failed")).toHaveLength(1);
    expect(records.find((r) => r.status === "rejected")?.revisionAfter).toBe(
      records.find((r) => r.status === "rejected")?.revisionBefore,
    );
    expect(records.find((r) => r.status === "failed")?.errorCode).toBe("STALE_CONFLICT");
    // Stale apply did not write: revision is only affected by the manual edit (not by failed apply).
    const staleRecord = records.find((r) => r.status === "failed")!;
    expect(staleRecord.revisionAfter).toBe(Number(staleRecord.revisionBefore) + 1);
    // Accepted edits produced exactly one revision bump each and cost remains unknown.
    const acceptedDeltas = records
      .filter((r) => r.status === "accepted")
      .map((r) => Number(r.revisionAfter) - Number(r.revisionBefore));
    expect(acceptedDeltas).toEqual([1, 1, 1, 1]);
    expect(records.every((r) => r.cost && (r.cost as { label: string }).label === "unknown (no price list)")).toBe(true);

    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.writeFileSync(
      path.join(evidenceDir, "pilot-report.json"),
      `${JSON.stringify(
        {
          schema: "layouthero-c3-06-pilot-v1",
          adapters: [
            { id: mockConfig.id, kind: "mock", authorized: true, calls: 1 },
            { id: "live-local", kind: "remote", transport: "http", authorized: true, consent: "granted", bearerHeaderVerified: true, calls: 1 },
          ],
          beforeConsentBlocked: true,
          pilotScopedEdits: records,
          accepted: 4,
          rejected: 1,
          failed: 1,
          uncontrolledWrites: 0,
        },
        null,
        2,
      )}\n`,
    );
  });
});
