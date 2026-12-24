// Project AI memory deletion — AI20.
// Separates project document data (registrations only, never modified) from
// local summaries, vectors, send registry and decision memory. Clearing a
// project removes local AI memory for that project only; another project stays
// unchanged. For data already sent to a provider the report states the real
// limits: local clearing cannot delete or verify provider-side copies/logs/
// caches/backups, and no remote deletion request is made.

import { canonicalJson, sha256Hex, type Document } from "@layouthero/core";
import type { DecisionMemory, DecisionSuggestionInput } from "./decision-memory";

export type AiMemoryCategory =
  | "document_data"
  | "local_summaries"
  | "vectors"
  | "send_registry"
  | "decision_memory";

export interface DocumentDataRegistration {
  project_id: string;
  document_id: string;
  revision: number;
  snapshot_sha256: string;
  page_count: number;
  node_count: number;
  token_count: number;
  component_count: number;
  registered_at: string;
}

export interface RegisterDocumentDataInput {
  project_id: string;
  document: Document;
  registered_at?: string;
}

export interface LocalSummaryInput {
  id: string;
  project_id: string;
  document_id: string;
  text: string;
  title?: string;
  based_on_revision?: number;
  source?: string;
  created_at?: string;
}

export interface LocalSummaryRecord {
  id: string;
  project_id: string;
  document_id: string;
  title: string;
  text: string;
  based_on_revision: number;
  source: string;
  created_at: string;
}

export interface LocalVectorInput {
  id: string;
  project_id: string;
  document_id: string;
  chunk_id: string;
  vector: number[];
  chunk_text?: string;
  source_summary_id?: string;
  embedding_model?: string;
  created_at?: string;
}

export interface LocalVectorRecord {
  id: string;
  project_id: string;
  document_id: string;
  chunk_id: string;
  vector: number[];
  dimension: number;
  chunk_text?: string;
  source_summary_id?: string;
  embedding_model: string;
  created_at: string;
}

export interface SendRegistryInput {
  id: string;
  project_id: string;
  document_id: string;
  provider_id: string;
  destination: string;
  purpose: string;
  payload_sha256: string;
  tokens: number;
  sent_at?: string;
  summary_ids?: string[];
  vector_ids?: string[];
}

export interface SendRegistryRecord {
  id: string;
  project_id: string;
  document_id: string;
  provider_id: string;
  destination: string;
  purpose: string;
  payload_sha256: string;
  tokens: number;
  sent_at: string;
  summary_ids: string[];
  vector_ids: string[];
  status: "sent";
}

export interface RequestMemoryNotesOptions {
  document_id?: string;
  decision_query?: Pick<DecisionSuggestionInput, "targets" | "requirement_ids" | "text">;
}

export interface RequestMemoryNote {
  kind: "local_summary" | "vector" | "send_registry" | "decision_memory";
  record_id: string;
  document_id: string;
  text: string;
}

export interface RequestMemoryNotes {
  schema: "layouthero.request-memory-notes.v1";
  project_id: string;
  document_id: string | null;
  notes: RequestMemoryNote[];
  counts: {
    local_summaries: number;
    vectors: number;
    send_registry: number;
    decision_memory: number;
  };
}

export interface MemoryCategoryReport {
  category: AiMemoryCategory;
  description: string;
  scope: "document_data" | "ai_memory";
  available: boolean;
  before_count: number;
  after_count: number;
  removed_count: number;
  removed_ids: string[];
  cleared: boolean;
  preserved: boolean;
}

export interface RemoteExposure {
  send_id: string;
  project_id: string;
  document_id: string;
  provider_id: string;
  destination: string;
  sent_at: string;
  payload_sha256: string;
  provider_copy_status: "not_deleted";
}

export interface RemoteDeletionLimitation {
  code:
    | "PROVIDER_COPIES_NOT_ACCESSIBLE"
    | "NO_REMOTE_DELETION_REQUEST_SENT"
    | "REMOTE_DELETION_NOT_VERIFIABLE_LOCALLY";
  statement: string;
}

export interface RemoteDeletionReport {
  requested_project_id: string;
  remote_deletions_performed: 0;
  provider_side_deletion_possible: false;
  provider_side_deletion_verified: false;
  exposures_before_clear: RemoteExposure[];
  provider_copy_status: "not_deleted" | "no_remote_exposures";
  limitations: RemoteDeletionLimitation[];
  statement: string;
}

export interface OtherProjectMemoryCounts {
  project_id: string;
  local_summaries: number;
  vectors: number;
  send_registry: number;
  document_data_registrations: number;
  decision_memory_accepted: number;
}

export interface ProjectMemoryClearReport {
  schema: "layouthero.project-memory-clear-report.v1";
  project_id: string;
  cleared_at: string;
  categories: MemoryCategoryReport[];
  document_data: {
    preserved: true;
    registrations: DocumentDataRegistration[];
    statement: string;
  };
  remote_deletion: RemoteDeletionReport;
  other_projects_after_clear: OtherProjectMemoryCounts[];
}

export interface ProjectAiMemoryOptions {
  /** Optional AI09 decision memory cleared together with project AI memory. */
  decision_memory?: DecisionMemory;
}

export interface ProjectMemoryClearOptions {
  now?: string;
}

function requireText(value: string, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Project AI memory field "${field}" requires a non-empty string.`);
  }
  return value;
}

function cloneVector(record: LocalVectorRecord): LocalVectorRecord {
  return { ...record, vector: [...record.vector] };
}

export class ProjectAiMemory {
  private decisionMemory?: DecisionMemory;
  private documentData: DocumentDataRegistration[] = [];
  private summaries = new Map<string, LocalSummaryRecord>();
  private vectors = new Map<string, LocalVectorRecord>();
  private sends = new Map<string, SendRegistryRecord>();

  constructor(options: ProjectAiMemoryOptions = {}) {
    this.decisionMemory = options.decision_memory;
  }

  /** Register document metadata only (digest/counts); the document is never mutated or stored. */
  async registerDocumentData(input: RegisterDocumentDataInput): Promise<DocumentDataRegistration> {
    const projectId = requireText(input.project_id, "project_id");
    const document = input.document;
    const snapshotSha = await sha256Hex(canonicalJson(document));
    const pageCount = document.manifest.pages.length;
    const nodeCount = document.manifest.pages.reduce((sum, page) => sum + page.nodes.length, 0);
    const registration: DocumentDataRegistration = {
      project_id: projectId,
      document_id: document.manifest.document_id.value,
      revision: document.manifest.revision,
      snapshot_sha256: snapshotSha,
      page_count: pageCount,
      node_count: nodeCount,
      token_count: document.tokens.length,
      component_count: document.components.length,
      registered_at: input.registered_at ?? new Date().toISOString(),
    };
    this.documentData.push(registration);
    return { ...registration };
  }

  addSummary(input: LocalSummaryInput): LocalSummaryRecord {
    const id = requireText(input.id, "id");
    const projectId = requireText(input.project_id, "project_id");
    const documentId = requireText(input.document_id, "document_id");
    const text = requireText(input.text, "text");
    if (this.summaries.has(id)) throw new Error(`Local summary "${id}" already exists.`);
    const record: LocalSummaryRecord = {
      id,
      project_id: projectId,
      document_id: documentId,
      title: input.title ?? id,
      text,
      based_on_revision: input.based_on_revision ?? 0,
      source: input.source ?? "local",
      created_at: input.created_at ?? new Date().toISOString(),
    };
    this.summaries.set(id, record);
    return { ...record };
  }

  addVector(input: LocalVectorInput): LocalVectorRecord {
    const id = requireText(input.id, "id");
    const projectId = requireText(input.project_id, "project_id");
    const documentId = requireText(input.document_id, "document_id");
    const chunkId = requireText(input.chunk_id, "chunk_id");
    if (!Array.isArray(input.vector) || input.vector.length === 0) {
      throw new Error("Vector requires a non-empty numeric array.");
    }
    if (input.vector.some((value) => typeof value !== "number" || !Number.isFinite(value))) {
      throw new Error("Vector values must be finite numbers.");
    }
    if (this.vectors.has(id)) throw new Error(`Vector "${id}" already exists.`);
    const record: LocalVectorRecord = {
      id,
      project_id: projectId,
      document_id: documentId,
      chunk_id: chunkId,
      vector: [...input.vector],
      dimension: input.vector.length,
      ...(input.chunk_text !== undefined ? { chunk_text: input.chunk_text } : {}),
      ...(input.source_summary_id !== undefined ? { source_summary_id: input.source_summary_id } : {}),
      embedding_model: input.embedding_model ?? "local",
      created_at: input.created_at ?? new Date().toISOString(),
    };
    this.vectors.set(id, record);
    return cloneVector(record);
  }

  recordSend(input: SendRegistryInput): SendRegistryRecord {
    const id = requireText(input.id, "id");
    const projectId = requireText(input.project_id, "project_id");
    const documentId = requireText(input.document_id, "document_id");
    requireText(input.provider_id, "provider_id");
    requireText(input.destination, "destination");
    requireText(input.purpose, "purpose");
    const digest = requireText(input.payload_sha256, "payload_sha256");
    if (this.sends.has(id)) throw new Error(`Send registry entry "${id}" already exists.`);
    const record: SendRegistryRecord = {
      id,
      project_id: projectId,
      document_id: documentId,
      provider_id: input.provider_id,
      destination: input.destination,
      purpose: input.purpose,
      payload_sha256: digest,
      tokens: input.tokens,
      sent_at: input.sent_at ?? new Date().toISOString(),
      summary_ids: [...(input.summary_ids ?? [])],
      vector_ids: [...(input.vector_ids ?? [])],
      status: "sent",
    };
    this.sends.set(id, record);
    return {
      ...record,
      summary_ids: [...record.summary_ids],
      vector_ids: [...record.vector_ids],
    };
  }

  /**
   * Notes that would be included in the next AI request for a project. After
   * clearing project A the returned notes contain no previous summaries,
   * vectors, send registry or decisions from A; project B is untouched.
   */
  buildRequestNotes(projectId: string, options: RequestMemoryNotesOptions = {}): RequestMemoryNotes {
    const documentId = options.document_id;
    const matchesDocument = (docId: string): boolean => documentId === undefined || docId === documentId;
    const notes: RequestMemoryNote[] = [];
    const summaries = Array.from(this.summaries.values()).filter(
      (record) => record.project_id === projectId && matchesDocument(record.document_id),
    );
    for (const record of summaries) {
      notes.push({
        kind: "local_summary",
        record_id: record.id,
        document_id: record.document_id,
        text: record.text,
      });
    }
    const vectors = Array.from(this.vectors.values()).filter(
      (record) => record.project_id === projectId && matchesDocument(record.document_id),
    );
    for (const record of vectors) {
      notes.push({
        kind: "vector",
        record_id: record.id,
        document_id: record.document_id,
        text: record.chunk_text ?? record.chunk_id,
      });
    }
    const sends = Array.from(this.sends.values()).filter(
      (record) => record.project_id === projectId && matchesDocument(record.document_id),
    );
    for (const record of sends) {
      notes.push({
        kind: "send_registry",
        record_id: record.id,
        document_id: record.document_id,
        text: `sent ${record.payload_sha256} to ${record.provider_id} (${record.destination})`,
      });
    }

    let decisionNoteCount = 0;
    if (this.decisionMemory) {
      const documentIds = new Set<string>();
      if (documentId) {
        documentIds.add(documentId);
      } else {
        for (const registration of this.documentData) {
          if (registration.project_id === projectId) documentIds.add(registration.document_id);
        }
        for (const record of [...summaries, ...vectors, ...sends]) documentIds.add(record.document_id);
      }
      const seenDecisions = new Set<string>();
      for (const docId of Array.from(documentIds).sort()) {
        const suggestion = this.decisionMemory.suggest({
          document_id: docId,
          ...(options.decision_query?.targets ? { targets: options.decision_query.targets } : {}),
          ...(options.decision_query?.requirement_ids
            ? { requirement_ids: options.decision_query.requirement_ids }
            : {}),
          ...(options.decision_query?.text ? { text: options.decision_query.text } : {}),
        });
        for (const citation of suggestion.cited_decisions) {
          if (seenDecisions.has(citation.id)) continue;
          seenDecisions.add(citation.id);
          decisionNoteCount += 1;
          notes.push({
            kind: "decision_memory",
            record_id: citation.id,
            document_id: docId,
            text: citation.decision,
          });
        }
      }
    }

    return {
      schema: "layouthero.request-memory-notes.v1",
      project_id: projectId,
      document_id: documentId ?? null,
      notes,
      counts: {
        local_summaries: summaries.length,
        vectors: vectors.length,
        send_registry: sends.length,
        decision_memory: decisionNoteCount,
      },
    };
  }

  /**
   * Clear local AI memory for one project. Document data registrations are
   * preserved. Send registry entries are removed locally; the report states
   * the real limits for provider-side copies of already-sent data.
   */
  clearProject(projectId: string, options: ProjectMemoryClearOptions = {}): ProjectMemoryClearReport {
    const requestedProject = requireText(projectId, "project_id");
    const clearedAt = options.now ?? new Date().toISOString();

    const documentRegistrations = this.documentData
      .filter((registration) => registration.project_id === requestedProject)
      .map((registration) => ({ ...registration }));
    const projectDocumentIds = new Set<string>(documentRegistrations.map((r) => r.document_id));

    const removedSummaries = Array.from(this.summaries.values()).filter(
      (record) => record.project_id === requestedProject,
    );
    const removedVectors = Array.from(this.vectors.values()).filter(
      (record) => record.project_id === requestedProject,
    );
    const removedSends = Array.from(this.sends.values()).filter(
      (record) => record.project_id === requestedProject,
    );
    for (const record of [...removedSummaries, ...removedVectors, ...removedSends]) {
      projectDocumentIds.add(record.document_id);
    }

    const decisionIdsBefore = this.collectDecisionIds(requestedProject, projectDocumentIds);
    let removedDecisionIds: string[] = [];
    if (this.decisionMemory) {
      const removed = new Set<string>();
      for (const id of this.decisionMemory.clearProject({ project_id: requestedProject })) {
        removed.add(id);
      }
      for (const docId of Array.from(projectDocumentIds).sort()) {
        for (const id of this.decisionMemory.clearProject({ document_id: docId })) {
          removed.add(id);
        }
      }
      removedDecisionIds = Array.from(removed).sort();
    }
    const decisionIdsAfter = this.collectDecisionIds(requestedProject, projectDocumentIds);

    const exposures: RemoteExposure[] = removedSends.map((record) => ({
      send_id: record.id,
      project_id: record.project_id,
      document_id: record.document_id,
      provider_id: record.provider_id,
      destination: record.destination,
      sent_at: record.sent_at,
      payload_sha256: record.payload_sha256,
      provider_copy_status: "not_deleted",
    }));

    const limitations: RemoteDeletionLimitation[] =
      exposures.length > 0
        ? [
            {
              code: "PROVIDER_COPIES_NOT_ACCESSIBLE",
              statement:
                "Provider-side copies, request logs, caches and backups of already sent data are outside this local memory and cannot be deleted by clearing local AI memory.",
            },
            {
              code: "NO_REMOTE_DELETION_REQUEST_SENT",
              statement:
                "This operation removes only local summaries, vectors, send registry entries and decisions; it does not send a deletion request to any provider.",
            },
            {
              code: "REMOTE_DELETION_NOT_VERIFIABLE_LOCALLY",
              statement:
                "Verification of remote deletion is not possible from local storage; any provider deletion must be requested and confirmed through the provider's own process and retention policy.",
            },
          ]
        : [];

    for (const record of removedSummaries) this.summaries.delete(record.id);
    for (const record of removedVectors) this.vectors.delete(record.id);
    for (const record of removedSends) this.sends.delete(record.id);

    const category = (
      name: AiMemoryCategory,
      description: string,
      beforeCount: number,
      afterCount: number,
      removedIds: string[],
      extra: Partial<MemoryCategoryReport> = {},
    ): MemoryCategoryReport => ({
      category: name,
      description,
      scope: name === "document_data" ? "document_data" : "ai_memory",
      available: true,
      before_count: beforeCount,
      after_count: afterCount,
      removed_count: removedIds.length,
      removed_ids: removedIds,
      cleared: removedIds.length > 0,
      preserved: false,
      ...extra,
    });

    const documentRegistrationsAfter = this.documentData.filter(
      (registration) => registration.project_id === requestedProject,
    );
    const categories: MemoryCategoryReport[] = [
      category(
        "document_data",
        "Project document data registrations (documents themselves are preserved and not modified)",
        documentRegistrations.length,
        documentRegistrationsAfter.length,
        [],
        { scope: "document_data", cleared: false, preserved: true },
      ),
      category(
        "local_summaries",
        "Local AI summaries and notes stored for the project",
        removedSummaries.length,
        0,
        removedSummaries.map((record) => record.id).sort(),
      ),
      category(
        "vectors",
        "Local vector embeddings stored for the project",
        removedVectors.length,
        0,
        removedVectors.map((record) => record.id).sort(),
      ),
      category(
        "send_registry",
        "Local registry of provider sends (metadata only; provider copies are not deleted)",
        removedSends.length,
        0,
        removedSends.map((record) => record.id).sort(),
      ),
      category(
        "decision_memory",
        "Approved decision memory scoped to the project/documents (AI09)",
        decisionIdsBefore.length,
        decisionIdsAfter.length,
        removedDecisionIds,
        { available: Boolean(this.decisionMemory) },
      ),
    ];

    const otherProjectIds = new Set<string>();
    for (const registration of this.documentData) otherProjectIds.add(registration.project_id);
    for (const record of this.summaries.values()) otherProjectIds.add(record.project_id);
    for (const record of this.vectors.values()) otherProjectIds.add(record.project_id);
    for (const record of this.sends.values()) otherProjectIds.add(record.project_id);
    if (this.decisionMemory) {
      for (const decision of this.decisionMemory.listAccepted()) {
        if (decision.scope.project_id) otherProjectIds.add(decision.scope.project_id);
      }
    }
    otherProjectIds.delete(requestedProject);
    const otherProjectsAfterClear: OtherProjectMemoryCounts[] = Array.from(otherProjectIds)
      .sort()
      .map((pid) => {
        const otherDocs = new Set(
          this.documentData
            .filter((registration) => registration.project_id === pid)
            .map((registration) => registration.document_id),
        );
        const acceptedDecisions = this.decisionMemory
          ? this.decisionMemory
              .listAccepted()
              .filter(
                (decision) =>
                  decision.scope.project_id === pid ||
                  (decision.scope.project_id === undefined && otherDocs.has(decision.scope.document_id)),
              ).length
          : 0;
        return {
          project_id: pid,
          local_summaries: Array.from(this.summaries.values()).filter(
            (record) => record.project_id === pid,
          ).length,
          vectors: Array.from(this.vectors.values()).filter((record) => record.project_id === pid)
            .length,
          send_registry: Array.from(this.sends.values()).filter(
            (record) => record.project_id === pid,
          ).length,
          document_data_registrations: this.documentData.filter(
            (registration) => registration.project_id === pid,
          ).length,
          decision_memory_accepted: acceptedDecisions,
        };
      });

    const remote_deletion: RemoteDeletionReport = {
      requested_project_id: requestedProject,
      remote_deletions_performed: 0,
      provider_side_deletion_possible: false,
      provider_side_deletion_verified: false,
      exposures_before_clear: exposures,
      provider_copy_status: exposures.length > 0 ? "not_deleted" : "no_remote_exposures",
      limitations,
      statement:
        exposures.length > 0
          ? `Removed ${removedSends.length} local send registry entries; ${exposures.length} provider-side copy record(s) remain and cannot be deleted or verified locally.`
          : "No provider sends recorded for this project; no provider-side copies are known from local memory.",
    };

    return {
      schema: "layouthero.project-memory-clear-report.v1",
      project_id: requestedProject,
      cleared_at: clearedAt,
      categories,
      document_data: {
        preserved: true,
        registrations: documentRegistrations,
        statement:
          "Document data registrations are preserved; clearing AI memory does not modify project documents.",
      },
      remote_deletion,
      other_projects_after_clear: otherProjectsAfterClear,
    };
  }

  snapshotCounts(projectId: string): {
    document_data: number;
    local_summaries: number;
    vectors: number;
    send_registry: number;
  } {
    return {
      document_data: this.documentData.filter((r) => r.project_id === projectId).length,
      local_summaries: Array.from(this.summaries.values()).filter((r) => r.project_id === projectId)
        .length,
      vectors: Array.from(this.vectors.values()).filter((r) => r.project_id === projectId).length,
      send_registry: Array.from(this.sends.values()).filter((r) => r.project_id === projectId)
        .length,
    };
  }

  private collectDecisionIds(projectId: string, documentIds: Set<string>): string[] {
    if (!this.decisionMemory) return [];
    return this.decisionMemory
      .listAccepted()
      .filter(
        (decision) =>
          decision.scope.project_id === projectId ||
          (decision.scope.project_id !== projectId && documentIds.has(decision.scope.document_id)),
      )
      .map((decision) => decision.id)
      .sort();
  }
}

export function createProjectAiMemory(options: ProjectAiMemoryOptions = {}): ProjectAiMemory {
  return new ProjectAiMemory(options);
}

export function clearProjectAiMemory(
  memory: ProjectAiMemory,
  projectId: string,
  options: ProjectMemoryClearOptions = {},
): ProjectMemoryClearReport {
  return memory.clearProject(projectId, options);
}
