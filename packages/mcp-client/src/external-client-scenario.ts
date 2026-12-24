// AI19 — independent external MCP client scenario.
// Drives the existing MCP server through @layouthero/mcp-client over an
// injected connection (stdio or remote HTTP): discover tools, read, propose,
// request explicit consent, apply with a one-use approval id. Produces a
// versioned transcript with the shared file and permission scope.
// No Node imports and no real model services.

import {
  canonicalJson,
  sha256Hex,
  type Document,
  type Operation,
} from "@layouthero/core";
import type { McpClient } from "./types";

export const EXTERNAL_CLIENT_INFO = {
  name: "layouthero-external-client",
  version: "0.1.0",
  protocol_version: "2024-11-05",
} as const;

export interface ExternalClientInfo {
  name: string;
  version: string;
  protocol_version: string;
}

export interface ExternalScenarioScope {
  actor_id: string;
  actor_kind: string;
  allowed_scopes: string[];
  file: string;
  file_sha256?: string;
  document_id: string;
  project_id: string;
  base_revision: number;
}

export interface ExternalConsentRequest {
  proposal_id: string;
  base_revision: number;
  operations_digest: string;
  diff: unknown;
  brief: string;
}

export interface ExternalConsentDecision {
  approved: boolean;
  approval_id?: string;
  issued_by?: string;
  expires_at?: string;
  reason?: string;
}

export type ExternalConsentHandler = (
  request: ExternalConsentRequest,
) => ExternalConsentDecision | Promise<ExternalConsentDecision>;

export type ExternalScenarioPhase =
  | "initialize"
  | "discover"
  | "read"
  | "propose"
  | "consent"
  | "apply";

export interface ExternalScenarioStep {
  step: number;
  phase: ExternalScenarioPhase;
  method: string;
  tool?: string;
  ok: boolean;
  summary: string;
  error?: string;
}

export interface ExternalScenarioResult {
  tools: string[];
  document_id: string;
  project_id: string;
  base_revision: number;
  final_revision: number;
  initial_document_sha256: string;
  final_document_sha256: string;
  /** Content hash with manifest.updated_at normalized for cross-transport comparison. */
  initial_content_sha256: string;
  final_content_sha256: string;
  applied: boolean;
  proposal_id: string;
  operations_digest: string;
  changed_ids: string[];
}

export interface ExternalScenarioTranscript {
  schema: "layouthero.external-client-transcript.v1";
  client: ExternalClientInfo;
  server: ExternalClientInfo;
  transport: "stdio" | "http";
  endpoint: string;
  shared: {
    file: string;
    file_sha256: string | null;
    actor_id: string;
    actor_kind: string;
    allowed_scopes: string[];
    document_id: string;
    project_id: string;
    base_revision: number;
  };
  steps: ExternalScenarioStep[];
  consent: ExternalConsentDecision;
  result: ExternalScenarioResult;
}

export interface ExternalClientScenarioOptions {
  client: McpClient;
  transport: "stdio" | "http";
  endpoint: string;
  scope: ExternalScenarioScope;
  operations: Operation[];
  brief?: string;
  consent: ExternalConsentHandler;
  applyActorId?: string;
  /** Reads the current Document for initial/final snapshot hashing. */
  snapshot: () => Document;
  clientInfo?: ExternalClientInfo;
}

function parseToolText(raw: unknown): Record<string, unknown> {
  const content = (raw as { content?: Array<{ text?: string }> }).content;
  const text = content?.find((entry) => typeof entry.text === "string")?.text;
  if (!text) throw new Error("MCP tool response has no text content");
  return JSON.parse(text) as Record<string, unknown>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function documentHashes(document: Document): Promise<{ full: string; content: string }> {
  const full = await sha256Hex(canonicalJson(document));
  const normalized = structuredClone(document) as Document;
  normalized.manifest.updated_at = "1970-01-01T00:00:00Z";
  const content = await sha256Hex(canonicalJson(normalized));
  return { full, content };
}

function idValues(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  return ids.map((id) =>
    typeof id === "string" ? id : String((id as { value?: unknown })?.value ?? ""),
  );
}

export async function runExternalClientScenario(
  options: ExternalClientScenarioOptions,
): Promise<ExternalScenarioTranscript> {
  const {
    client,
    transport,
    endpoint,
    scope,
    operations,
    brief = "External MCP client scenario",
    consent,
    applyActorId,
    snapshot,
  } = options;
  const clientInfo: ExternalClientInfo = { ...(options.clientInfo ?? EXTERNAL_CLIENT_INFO) };
  const steps: ExternalScenarioStep[] = [];
  let stepNumber = 0;
  const record = (step: Omit<ExternalScenarioStep, "step">): void => {
    stepNumber += 1;
    steps.push({ step: stepNumber, ...step });
  };

  const initialHashes = await documentHashes(snapshot());
  let serverInfo: ExternalClientInfo = {
    name: "unknown",
    version: "unknown",
    protocol_version: "unknown",
  };
  let tools: string[] = [];
  let readState = {
    revision: scope.base_revision,
    document_id: scope.document_id,
    project_id: scope.project_id,
  };
  let proposalId = "";
  let operationsDigest = "";
  let baseRevision = scope.base_revision;
  let consentDecision: ExternalConsentDecision = { approved: false, reason: "not requested" };
  let applied = false;
  let finalRevision = scope.base_revision;
  let changedIds: string[] = [];

  try {
    await client.connect();

    const init = (await client.request("initialize", {
      clientInfo: { name: clientInfo.name, version: clientInfo.version },
      protocolVersion: clientInfo.protocol_version,
    })) as {
      protocolVersion?: string;
      serverInfo?: { name?: string; version?: string };
    };
    serverInfo = {
      name: init.serverInfo?.name ?? "unknown",
      version: init.serverInfo?.version ?? "unknown",
      protocol_version: init.protocolVersion ?? "unknown",
    };
    record({
      phase: "initialize",
      method: "initialize",
      ok: true,
      summary: `client ${clientInfo.name}@${clientInfo.version} -> server ${serverInfo.name}@${serverInfo.version} (protocol ${serverInfo.protocol_version})`,
    });

    const listed = await client.listTools();
    tools = listed.map((tool) => tool.name);
    record({
      phase: "discover",
      method: "tools/list",
      ok: true,
      summary: `discovered tools: ${tools.join(", ")}`,
    });

    const read = parseToolText(await client.callTool("read", {}));
    readState = {
      revision: Number(read.revision),
      document_id: String(read.document_id),
      project_id: String(read.project_id),
    };
    const readMatchesScope =
      readState.document_id === scope.document_id && readState.project_id === scope.project_id;
    record({
      phase: "read",
      method: "tools/call",
      tool: "read",
      ok: readMatchesScope,
      summary: `revision ${readState.revision}, document ${readState.document_id}, project ${readState.project_id}, title ${String(read.title ?? "")}`,
      ...(readMatchesScope
        ? {}
        : { error: `document/project scope mismatch: expected ${scope.document_id}/${scope.project_id}` }),
    });
    if (!readMatchesScope) {
      throw new Error(
        `Read scope mismatch: got ${readState.document_id}/${readState.project_id}, expected ${scope.document_id}/${scope.project_id}`,
      );
    }

    const proposed = parseToolText(
      await client.callTool("propose", { operations, brief }),
    );
    proposalId = String(proposed.proposal_id);
    baseRevision = Number(proposed.base_revision);
    operationsDigest =
      typeof proposed.operations_digest === "string"
        ? proposed.operations_digest
        : canonicalJson(operations);
    record({
      phase: "propose",
      method: "tools/call",
      tool: "propose",
      ok: true,
      summary: `proposal ${proposalId}, base revision ${baseRevision}, operations_digest ${operationsDigest}, requires_approval ${String(Boolean(proposed.requires_approval))}`,
    });

    consentDecision = await consent({
      proposal_id: proposalId,
      base_revision: baseRevision,
      operations_digest: operationsDigest,
      diff: proposed.diff,
      brief,
    });
    record({
      phase: "consent",
      method: "consent",
      ok: consentDecision.approved,
      summary: consentDecision.approved
        ? `approved by ${consentDecision.issued_by ?? "unknown"}; approval_id ${consentDecision.approval_id ?? "missing"}${consentDecision.expires_at ? `; expires_at ${consentDecision.expires_at}` : ""}`
        : `denied: ${consentDecision.reason ?? "no reason"}`,
    });

    if (consentDecision.approved) {
      if (!consentDecision.approval_id) {
        throw new Error("Consent approved without approval_id");
      }
      try {
        const appliedBody = parseToolText(
          await client.callTool("apply", {
            proposal_id: proposalId,
            actor_id: applyActorId ?? scope.actor_id,
            approval_id: consentDecision.approval_id,
          }),
        );
        applied = true;
        finalRevision = Number(appliedBody.revision);
        changedIds = idValues(appliedBody.changed_ids);
        record({
          phase: "apply",
          method: "tools/call",
          tool: "apply",
          ok: true,
          summary: `applied proposal ${proposalId}; revision ${finalRevision}; changed [${changedIds.join(", ")}]`,
        });
      } catch (error) {
        record({
          phase: "apply",
          method: "tools/call",
          tool: "apply",
          ok: false,
          summary: "apply failed; no operation applied",
          error: errorMessage(error),
        });
        throw error;
      }
    }

    const finalRead = parseToolText(await client.callTool("read", {}));
    finalRevision = Number(finalRead.revision);
    record({
      phase: "read",
      method: "tools/call",
      tool: "read",
      ok: true,
      summary: `final revision ${finalRevision}, document ${String(finalRead.document_id)}`,
    });
  } finally {
    client.close();
  }

  const finalHashes = await documentHashes(snapshot());
  return {
    schema: "layouthero.external-client-transcript.v1",
    client: clientInfo,
    server: serverInfo,
    transport,
    endpoint,
    shared: {
      file: scope.file,
      file_sha256: scope.file_sha256 ?? null,
      actor_id: scope.actor_id,
      actor_kind: scope.actor_kind,
      allowed_scopes: [...scope.allowed_scopes],
      document_id: scope.document_id,
      project_id: scope.project_id,
      base_revision: scope.base_revision,
    },
    steps,
    consent: consentDecision,
    result: {
      tools,
      document_id: readState.document_id,
      project_id: readState.project_id,
      base_revision: baseRevision,
      final_revision: finalRevision,
      initial_document_sha256: initialHashes.full,
      final_document_sha256: finalHashes.full,
      initial_content_sha256: initialHashes.content,
      final_content_sha256: finalHashes.content,
      applied,
      proposal_id: proposalId,
      operations_digest: operationsDigest,
      changed_ids: changedIds,
    },
  };
}
