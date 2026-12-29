// AI19 — independent external MCP client test.
// Acceptance: stdio and remote (local loopback HTTP) connections use the same
// file and scope; discovery, read, propose and explicit consent work.
// Negative: reusing an expired approval creates no operation.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  canonicalJson,
  createOwnerActor,
  fromJson,
  parseId,
  sha256Hex,
  type Document,
  type Operation,
} from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { ROLE_SCOPES, createPermissionManager } from "@layouthero/permissions";
import {
  buildDefaultTools,
  createMcpServer,
  type McpServer,
} from "@layouthero/mcp";
import {
  EXTERNAL_CLIENT_INFO,
  McpClientImpl,
  runExternalClientScenario,
  type ExternalConsentHandler,
  type ExternalScenarioScope,
  type ExternalScenarioTranscript,
} from "@layouthero/mcp-client";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
const fixtureRel = "benchmarks/native/adapter/fixtures/m1-04-rects.json";
const fixtureAbs = path.join(repo, fixtureRel);

const OP: Operation = {
  kind: "SetStyle",
  id: parseId("card"),
  paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
};

interface Harness {
  store: DocumentStore;
  engine: ProposalEngine;
  permissions: ReturnType<typeof createPermissionManager>;
  clock: { current: string };
  server: McpServer;
}

function writeArtifactIfRequested(name: string, data: unknown): void {
  const dir = process.env.AI19_TRANSCRIPT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `${JSON.stringify(data, null, 2)}\n`);
}

async function loadFixtureDocument(): Promise<Document> {
  return fromJson(fs.readFileSync(fixtureAbs, "utf8"));
}

/** Of this test alone, so that the transcripts prove the version of the server reaches a client. */
const SERVER_VERSION = "9.9.9-test";

function makeHarness(document: Document, transport: "stdio" | "http"): Harness {
  const store = new DocumentStore({
    document,
    defaultActor: createOwnerActor("owner-1"),
  });
  const provider = new MockProvider(createDefaultMockConfig());
  const engine = new ProposalEngine();
  const permissions = createPermissionManager({
    actor_id: "external-client-1",
    actor_kind: "mcp_tool",
  });
  const clock = { current: "2026-12-19T12:00:00.000Z" };
  const server = createMcpServer({
    transport,
    version: SERVER_VERSION,
    actorId: "external-client-1",
    actorKind: "mcp_tool",
    permissions,
  });
  const tools = buildDefaultTools(store, provider, engine, {
    approval: {
      permissions,
      ttl_ms: 5000,
      issued_by: "human-owner",
      now: () => clock.current,
    },
  });
  for (const tool of tools) server.registerTool(tool);
  return { store, engine, permissions, clock, server };
}

function makeConsent(harness: Harness, ttlMs = 5000): ExternalConsentHandler {
  return (request) => {
    const approval = harness.permissions.createApproval(
      request.base_revision,
      request.operations_digest,
      { ttl_ms: ttlMs, issued_by: "human-owner", now: harness.clock.current },
    );
    return {
      approved: true,
      approval_id: approval.id,
      issued_by: "human-owner",
      expires_at: approval.expires_at,
    };
  };
}

function parseToolText(raw: unknown): Record<string, unknown> {
  const content = (raw as { content: Array<{ text: string }> }).content;
  return JSON.parse(content[0]!.text) as Record<string, unknown>;
}

async function startLoopbackHttp(server: McpServer): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const httpServer = http.createServer(async (req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "POST only" }));
      return;
    }
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString("utf8");
      const response = await server.handleRequest(raw);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(response ?? "");
    } catch (error) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", () => resolve());
  });
  const address = httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Loopback HTTP server has no port");
  }
  const url = `http://127.0.0.1:${address.port}/mcp`;
  return {
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function phaseSequence(transcript: ExternalScenarioTranscript): string[] {
  return transcript.steps.map(
    (step) => `${step.phase}:${step.method}${step.tool ? `:${step.tool}` : ""}:${step.ok ? "ok" : "fail"}`,
  );
}

describe("AI19 — external MCP client (stdio + remote loopback)", () => {
  it("discovers tools, reads, proposes and applies with explicit consent over stdio and remote with the same file and scope", async () => {
    const fileSha = await sha256Hex(fs.readFileSync(fixtureAbs, "utf8"));
    const initialRevision = (await loadFixtureDocument()).manifest.revision;
    expect(initialRevision).toBe(7);
    const scope: ExternalScenarioScope = {
      actor_id: "external-client-1",
      actor_kind: "mcp_tool",
      allowed_scopes: [...ROLE_SCOPES.mcp_tool],
      file: fixtureRel,
      file_sha256: fileSha,
      document_id: "doc-m104",
      project_id: "proj-m104",
      base_revision: initialRevision,
    };

    // ---- stdio (existing client in-process bound to the existing MCP server) ----
    const stdioDocument = await loadFixtureDocument();
    const stdioHarness = makeHarness(stdioDocument, "stdio");
    const stdioClient = new McpClientImpl({ transport: "stdio" });
    stdioClient.bindServer(stdioHarness.server);
    const stdioTranscript = await runExternalClientScenario({
      client: stdioClient,
      transport: "stdio",
      endpoint: "stdio://in-process",
      scope,
      operations: [OP],
      brief: "AI19 external stdio apply",
      consent: makeConsent(stdioHarness),
      snapshot: () => stdioHarness.store.getDocument(),
      applyActorId: "external-client-1",
    });
    writeArtifactIfRequested("transcript-stdio.json", stdioTranscript);

    // ---- remote loopback HTTP ----
    const httpDocument = await loadFixtureDocument();
    const httpHarness = makeHarness(httpDocument, "http");
    const loop = await startLoopbackHttp(httpHarness.server);
    let httpTranscript: ExternalScenarioTranscript;
    try {
      const httpClient = new McpClientImpl({
        transport: "http",
        url: loop.url,
        // Loopback test server: explicit opt-in to private ranges (default policy blocks them).
        ssrfPolicy: { allowedHosts: [], blockPrivateRanges: false },
      });
      httpTranscript = await runExternalClientScenario({
        client: httpClient,
        transport: "http",
        endpoint: loop.url,
        scope,
        operations: [OP],
        brief: "AI19 external remote apply",
        consent: makeConsent(httpHarness),
        snapshot: () => httpHarness.store.getDocument(),
        applyActorId: "external-client-1",
      });
      writeArtifactIfRequested("transcript-http.json", httpTranscript);
    } finally {
      await loop.close();
    }

    for (const [label, transcript, harness, expectedTransport] of [
      ["stdio", stdioTranscript, stdioHarness, "stdio"],
      ["http", httpTranscript, httpHarness, "http"],
    ] as const) {
      expect(transcript.schema, label).toBe("layouthero.external-client-transcript.v1");
      expect(transcript.transport, label).toBe(expectedTransport);
      expect(transcript.client, label).toEqual(EXTERNAL_CLIENT_INFO);
      expect(transcript.client, label).toEqual({
        name: "layouthero-external-client",
        version: "0.1.0",
        protocol_version: "2024-11-05",
      });
      expect(transcript.server, label).toEqual({
        name: "layouthero",
        version: SERVER_VERSION,
        protocol_version: "2024-11-05",
      });
      expect(transcript.shared, label).toEqual({
        file: fixtureRel,
        file_sha256: fileSha,
        actor_id: "external-client-1",
        actor_kind: "mcp_tool",
        allowed_scopes: [...ROLE_SCOPES.mcp_tool],
        document_id: "doc-m104",
        project_id: "proj-m104",
        base_revision: initialRevision,
      });
      expect(transcript.steps.every((step) => step.ok), label).toBe(true);
      expect(phaseSequence(transcript), label).toEqual([
        "initialize:initialize:ok",
        "discover:tools/list:ok",
        "read:tools/call:read:ok",
        "propose:tools/call:propose:ok",
        "consent:consent:ok",
        "apply:tools/call:apply:ok",
        "read:tools/call:read:ok",
      ]);
      expect(transcript.result.tools, label).toEqual([
        "read",
        "propose",
        "apply",
        "reject",
        "undo",
        "render",
      ]);
      expect(transcript.consent.approved, label).toBe(true);
      expect(transcript.consent.issued_by, label).toBe("human-owner");
      expect(transcript.consent.approval_id, label).toBeTruthy();
      expect(transcript.consent.expires_at, label).toBe("2026-12-19T12:00:05.000Z");
      expect(transcript.result, label).toMatchObject({
        document_id: "doc-m104",
        project_id: "proj-m104",
        base_revision: initialRevision,
        final_revision: initialRevision + 1,
        applied: true,
        operations_digest: canonicalJson([OP]),
        changed_ids: ["card"],
      });
      expect(transcript.result.initial_content_sha256, label).not.toBe(
        transcript.result.final_content_sha256,
      );
      expect(harness.store.getRevision(), label).toBe(initialRevision + 1);
      const card = harness.store
        .getDocument()
        .manifest.pages[0]!.nodes.find((node) => node.id.value === "card")!;
      expect(card.paint, label).toEqual({ kind: "solid", r: 29, g: 78, b: 216, a: 255 });
      const consumeAudit = harness.permissions
        .getAuditLog()
        .filter(
          (entry) =>
            entry.action === `consume_approval:${transcript.consent.approval_id}` &&
            entry.result === "allowed",
        );
      expect(consumeAudit, label).toHaveLength(1);
    }

    // Same file, scope, tool list and final content across stdio and remote.
    expect(httpTranscript.endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(stdioTranscript.endpoint).toBe("stdio://in-process");
    expect(httpTranscript.shared).toEqual(stdioTranscript.shared);
    expect(httpTranscript.result.tools).toEqual(stdioTranscript.result.tools);
    expect(httpTranscript.result.initial_document_sha256).toBe(
      stdioTranscript.result.initial_document_sha256,
    );
    expect(httpTranscript.result.initial_content_sha256).toBe(
      stdioTranscript.result.initial_content_sha256,
    );
    expect(httpTranscript.result.final_content_sha256).toBe(
      stdioTranscript.result.final_content_sha256,
    );
    expect(httpTranscript.result.final_revision).toBe(stdioTranscript.result.final_revision);
    expect(httpTranscript.result.changed_ids).toEqual(stdioTranscript.result.changed_ids);
    expect(httpTranscript.result.operations_digest).toBe(stdioTranscript.result.operations_digest);
    expect(phaseSequence(httpTranscript)).toEqual(phaseSequence(stdioTranscript));
  });

  it("denies reusing an expired approval without creating any operation", async () => {
    const document = await loadFixtureDocument();
    const initialRevision = document.manifest.revision;
    expect(initialRevision).toBe(7);
    const harness = makeHarness(document, "http");
    const initialCard = canonicalJson(
      document.manifest.pages[0]!.nodes.find((node) => node.id.value === "card"),
    );
    const loop = await startLoopbackHttp(harness.server);
    const negatives: Record<string, unknown> = {};
    try {
      const client = new McpClientImpl({
        transport: "http",
        url: loop.url,
        // Loopback test server: explicit opt-in to private ranges (default policy blocks them).
        ssrfPolicy: { allowedHosts: [], blockPrivateRanges: false },
      });
      await client.connect();
      const proposal = parseToolText(
        await client.callTool("propose", {
          operations: [OP],
          brief: "AI19 expired approval negative",
        }),
      );
      const proposalId = String(proposal.proposal_id);
      const baseRevision = Number(proposal.base_revision);
      const digest = String(proposal.operations_digest);
      expect(proposal.requires_approval).toBe(true);
      expect(baseRevision).toBe(initialRevision);
      expect(digest).toBe(canonicalJson([OP]));

      // Explicit consent is required: apply without approval_id is denied and mutates nothing.
      let missingApprovalError = "";
      try {
        await client.callTool("apply", {
          proposal_id: proposalId,
          actor_id: "external-client-1",
        });
      } catch (error) {
        missingApprovalError = error instanceof Error ? error.message : String(error);
      }
      expect(missingApprovalError).toMatch(/APPROVAL_REQUIRED/);
      expect(harness.store.getRevision()).toBe(initialRevision);
      expect(harness.engine.getProposal(proposalId)?.status).toBe("draft");

      // Human approval issued at 12:00:00 with 1000 ms TTL expires at 12:00:01.
      const approval = harness.permissions.createApproval(baseRevision, digest, {
        ttl_ms: 1000,
        issued_by: "human-owner",
        now: harness.clock.current,
      });
      expect(approval.issued_by).toBe("human-owner");
      expect(approval.expires_at).toBe("2026-12-19T12:00:01.000Z");
      expect(approval.consumed).toBe(false);

      // Clock advances past expiry.
      harness.clock.current = "2026-12-19T12:00:02.000Z";
      const beforeHash = canonicalJson(harness.store.getDocument());

      let firstExpiredError = "";
      try {
        await client.callTool("apply", {
          proposal_id: proposalId,
          actor_id: "external-client-1",
          approval_id: approval.id,
        });
      } catch (error) {
        firstExpiredError = error instanceof Error ? error.message : String(error);
      }
      expect(firstExpiredError).toMatch(/APPROVAL_DENIED: approval expired/);
      expect(harness.store.getRevision()).toBe(initialRevision);
      expect(canonicalJson(harness.store.getDocument())).toBe(beforeHash);
      expect(harness.engine.getProposal(proposalId)?.status).toBe("draft");

      // Reuse of the same expired approval also creates no operation.
      let reuseError = "";
      try {
        await client.callTool("apply", {
          proposal_id: proposalId,
          actor_id: "external-client-1",
          approval_id: approval.id,
        });
      } catch (error) {
        reuseError = error instanceof Error ? error.message : String(error);
      }
      expect(reuseError).toMatch(/APPROVAL_DENIED: approval expired/);
      expect(harness.store.getRevision()).toBe(initialRevision);
      expect(canonicalJson(harness.store.getDocument())).toBe(beforeHash);
      expect(harness.engine.getProposal(proposalId)?.status).toBe("draft");
      expect(
        canonicalJson(
          harness.store
            .getDocument()
            .manifest.pages[0]!.nodes.find((node) => node.id.value === "card"),
        ),
      ).toBe(initialCard);

      const consumeEntries = harness.permissions
        .getAuditLog()
        .filter((entry) => entry.action === `consume_approval:${approval.id}`);
      expect(consumeEntries).toHaveLength(2);
      expect(consumeEntries.every((entry) => entry.result === "denied")).toBe(true);
      expect(consumeEntries.every((entry) => entry.reason === "approval expired")).toBe(true);

      Object.assign(negatives, {
        schema: "layouthero.external-client-approval-negative.v1",
        client: EXTERNAL_CLIENT_INFO,
        transport: "http",
        endpoint: loop.url,
        proposal_id: proposalId,
        base_revision: baseRevision,
        operations_digest: digest,
        approval: {
          id: approval.id,
          issued_by: approval.issued_by,
          created_at: approval.created_at,
          expires_at: approval.expires_at,
          consumed: approval.consumed,
        },
        missing_approval: {
          error: missingApprovalError,
          revision: initialRevision,
          proposal_status: "draft",
        },
        expired_first_attempt: {
          error: firstExpiredError,
          revision: initialRevision,
          proposal_status: "draft",
          document_unchanged: true,
        },
        expired_reuse_attempt: {
          error: reuseError,
          revision: initialRevision,
          proposal_status: "draft",
          document_unchanged: true,
        },
        audit_consume_entries: consumeEntries,
      });
      client.close();
    } finally {
      await loop.close();
    }
    writeArtifactIfRequested("negative-expired-approval.json", negatives);
  });
});
