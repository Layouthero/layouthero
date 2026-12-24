// AI20 — project AI memory deletion.
// Acceptance: clear AI memory in A; the next request contains no previous
// notes; B is unchanged. Document data is separated and preserved.
// Negative: for data already sent to a provider, report real deletion limits.
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  canonicalJson,
  parseId,
  sha256Hex,
  type Document,
} from "@layouthero/core";
import {
  clearProjectAiMemory,
  createDecisionMemory,
  createProjectAiMemory,
  type ProjectMemoryClearReport,
} from "./index";

function writeArtifactIfRequested(name: string, data: unknown): void {
  const maybeProcess = globalThis as unknown as {
    process?: {
      env?: Record<string, string | undefined>;
    };
  };
  const env = maybeProcess.process?.env;
  if (!env || env.AI20_REPORT_DIR === undefined) return;
  // Print one line so a real report run can be captured as evidence without
  // adding Node dependencies to this package.
  console.log(`AI20_ARTIFACT ${name} ${JSON.stringify(data)}`);
}

function makeDocument(documentId: string, projectId: string, title: string): Document {
  const node = {
    id: parseId("node-1"),
    kind: "rect",
    name: "node-1",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100, 100],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(documentId),
      project_id: parseId(projectId),
      title,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Main",
          nodes: [node],
          ordered_root_ids: [parseId("node-1")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
}

function category(report: ProjectMemoryClearReport, name: string) {
  const found = report.categories.find((entry) => entry.category === name);
  expect(found, name).toBeDefined();
  return found!;
}

describe("AI20 — clearing project AI memory", () => {
  it("clears AI memory in A, removes previous notes from the next request and leaves B unchanged", async () => {
    const decisionMemory = createDecisionMemory();
    const memory = createProjectAiMemory({ decision_memory: decisionMemory });
    const docA = makeDocument("doc-a", "proj-a", "Project A");
    const docB = makeDocument("doc-b", "proj-b", "Project B");
    const docASnapshot = canonicalJson(docA);
    const docBSnapshot = canonicalJson(docB);
    const payloadSha = await sha256Hex("A payload already sent to provider");

    const registrationA = await memory.registerDocumentData({
      project_id: "proj-a",
      document: docA,
      registered_at: "2026-12-19T12:00:00.000Z",
    });
    await memory.registerDocumentData({
      project_id: "proj-b",
      document: docB,
      registered_at: "2026-12-19T12:00:00.000Z",
    });
    expect(registrationA.snapshot_sha256).toBe(await sha256Hex(canonicalJson(docA)));

    memory.addSummary({
      id: "sum-a1",
      project_id: "proj-a",
      document_id: "doc-a",
      title: "A hero summary",
      text: "A previous note: keep hero simple.",
      based_on_revision: 1,
      created_at: "2026-12-19T12:00:01.000Z",
    });
    memory.addSummary({
      id: "sum-a2",
      project_id: "proj-a",
      document_id: "doc-a",
      text: "A second note: teal accent on hero.",
      created_at: "2026-12-19T12:00:02.000Z",
    });
    memory.addSummary({
      id: "sum-b1",
      project_id: "proj-b",
      document_id: "doc-b",
      text: "B note: preserve brand spacing.",
      created_at: "2026-12-19T12:00:03.000Z",
    });

    memory.addVector({
      id: "vec-a",
      project_id: "proj-a",
      document_id: "doc-a",
      chunk_id: "chunk-a-1",
      vector: [0.25, 0.5, 0.75],
      chunk_text: "A vector chunk about hero layout.",
      source_summary_id: "sum-a1",
      created_at: "2026-12-19T12:00:04.000Z",
    });
    memory.addVector({
      id: "vec-b",
      project_id: "proj-b",
      document_id: "doc-b",
      chunk_id: "chunk-b-1",
      vector: [0.1, 0.2, 0.3],
      chunk_text: "B vector chunk about brand layout.",
      created_at: "2026-12-19T12:00:05.000Z",
    });

    memory.recordSend({
      id: "send-a",
      project_id: "proj-a",
      document_id: "doc-a",
      provider_id: "provider-alpha",
      destination: "provider-alpha://text",
      purpose: "layout critique",
      payload_sha256: payloadSha,
      tokens: 120,
      sent_at: "2026-12-19T12:00:06.000Z",
      summary_ids: ["sum-a1"],
    });

    const decisionA = decisionMemory.recordApproved({
      id: "dec-a",
      decision: "Decision A: hero uses teal.",
      approved_by: "owner-1",
      approved_at: "2026-12-19T12:00:07.000Z",
      project_revision: 1,
      scope: { document_id: "doc-a", project_id: "proj-a", targets: ["hero"] },
    });
    const decisionB = decisionMemory.recordApproved({
      id: "dec-b",
      decision: "Decision B: brand spacing stays 24 px.",
      approved_by: "owner-1",
      approved_at: "2026-12-19T12:00:08.000Z",
      project_revision: 1,
      scope: { document_id: "doc-b", project_id: "proj-b", targets: ["hero"] },
    });
    expect(decisionA.ok).toBe(true);
    expect(decisionB.ok).toBe(true);

    const notesABefore = memory.buildRequestNotes("proj-a", {
      document_id: "doc-a",
      decision_query: { targets: ["hero"] },
    });
    expect(notesABefore.counts).toEqual({
      local_summaries: 2,
      vectors: 1,
      send_registry: 1,
      decision_memory: 1,
    });
    expect(notesABefore.notes.map((note) => note.record_id)).toEqual([
      "sum-a1",
      "sum-a2",
      "vec-a",
      "send-a",
      "dec-a",
    ]);
    expect(notesABefore.notes.map((note) => note.text).join(" ")).toContain(
      "A previous note: keep hero simple.",
    );

    const notesBBefore = memory.buildRequestNotes("proj-b", {
      document_id: "doc-b",
      decision_query: { targets: ["hero"] },
    });
    expect(notesBBefore.counts).toEqual({
      local_summaries: 1,
      vectors: 1,
      send_registry: 0,
      decision_memory: 1,
    });
    expect(notesBBefore.notes.map((note) => note.text).join(" ")).toContain(
      "B note: preserve brand spacing.",
    );

    const report = clearProjectAiMemory(memory, "proj-a", {
      now: "2026-12-19T12:00:10.000Z",
    });
    writeArtifactIfRequested("category-report.json", report);

    expect(report.schema).toBe("layouthero.project-memory-clear-report.v1");
    expect(report.project_id).toBe("proj-a");
    expect(report.cleared_at).toBe("2026-12-19T12:00:10.000Z");

    const docCategory = category(report, "document_data");
    expect(docCategory).toMatchObject({
      scope: "document_data",
      before_count: 1,
      after_count: 1,
      removed_count: 0,
      cleared: false,
      preserved: true,
      removed_ids: [],
    });
    expect(category(report, "local_summaries")).toMatchObject({
      scope: "ai_memory",
      before_count: 2,
      after_count: 0,
      removed_count: 2,
      removed_ids: ["sum-a1", "sum-a2"],
      cleared: true,
    });
    expect(category(report, "vectors")).toMatchObject({
      before_count: 1,
      after_count: 0,
      removed_count: 1,
      removed_ids: ["vec-a"],
      cleared: true,
    });
    expect(category(report, "send_registry")).toMatchObject({
      before_count: 1,
      after_count: 0,
      removed_count: 1,
      removed_ids: ["send-a"],
      cleared: true,
    });
    expect(category(report, "decision_memory")).toMatchObject({
      available: true,
      before_count: 1,
      after_count: 0,
      removed_count: 1,
      removed_ids: ["dec-a"],
      cleared: true,
    });

    // Document data preserved untouched.
    expect(report.document_data.preserved).toBe(true);
    expect(report.document_data.registrations).toEqual([registrationA]);
    expect(report.document_data.registrations[0]?.snapshot_sha256).toBe(
      await sha256Hex(canonicalJson(docA)),
    );
    expect(canonicalJson(docA)).toBe(docASnapshot);
    expect(canonicalJson(docB)).toBe(docBSnapshot);

    // B counts and memory unchanged.
    expect(report.other_projects_after_clear).toEqual([
      {
        project_id: "proj-b",
        local_summaries: 1,
        vectors: 1,
        send_registry: 0,
        document_data_registrations: 1,
        decision_memory_accepted: 1,
      },
    ]);
    const notesAAfter = memory.buildRequestNotes("proj-a", {
      document_id: "doc-a",
      decision_query: { targets: ["hero"] },
    });
    expect(notesAAfter.notes).toEqual([]);
    expect(notesAAfter.counts).toEqual({
      local_summaries: 0,
      vectors: 0,
      send_registry: 0,
      decision_memory: 0,
    });
    expect(memory.snapshotCounts("proj-a")).toEqual({
      document_data: 1,
      local_summaries: 0,
      vectors: 0,
      send_registry: 0,
    });
    const notesBAfter = memory.buildRequestNotes("proj-b", {
      document_id: "doc-b",
      decision_query: { targets: ["hero"] },
    });
    expect(notesBAfter).toEqual(notesBBefore);
    expect(memory.snapshotCounts("proj-b")).toEqual({
      document_data: 1,
      local_summaries: 1,
      vectors: 1,
      send_registry: 0,
    });
    expect(decisionMemory.listAccepted().map((decision) => decision.id)).toEqual(["dec-b"]);
    const suggestionB = decisionMemory.suggest({
      document_id: "doc-b",
      targets: ["hero"],
      text: "hero spacing",
    });
    expect(suggestionB.cited_decisions.map((decision) => decision.id)).toEqual(["dec-b"]);
    const suggestionA = decisionMemory.suggest({
      document_id: "doc-a",
      targets: ["hero"],
      text: "hero color",
    });
    expect(suggestionA.cited_decisions).toEqual([]);

    // Local send registry entry removed; provider-side data limitation reported truthfully.
    expect(report.remote_deletion.exposures_before_clear).toHaveLength(1);
    expect(report.remote_deletion.exposures_before_clear[0]).toMatchObject({
      send_id: "send-a",
      project_id: "proj-a",
      provider_id: "provider-alpha",
      destination: "provider-alpha://text",
      payload_sha256: payloadSha,
      provider_copy_status: "not_deleted",
    });
    expect(report.remote_deletion.remote_deletions_performed).toBe(0);
    expect(report.remote_deletion.provider_side_deletion_possible).toBe(false);
    expect(report.remote_deletion.provider_side_deletion_verified).toBe(false);
    expect(report.remote_deletion.provider_copy_status).toBe("not_deleted");
  });

  it("reports real deletion limitations for data already sent to a provider", async () => {
    const memory = createProjectAiMemory();
    const docC = makeDocument("doc-c", "proj-c", "Project C");
    await memory.registerDocumentData({
      project_id: "proj-c",
      document: docC,
      registered_at: "2026-12-19T13:00:00.000Z",
    });
    const payloadOne = await sha256Hex("C payload one sent to provider");
    const payloadTwo = await sha256Hex("C payload two sent to provider");
    memory.recordSend({
      id: "send-c1",
      project_id: "proj-c",
      document_id: "doc-c",
      provider_id: "provider-one",
      destination: "provider-one://chat",
      purpose: "layout suggestions",
      payload_sha256: payloadOne,
      tokens: 200,
      sent_at: "2026-12-19T13:00:01.000Z",
    });
    memory.recordSend({
      id: "send-c2",
      project_id: "proj-c",
      document_id: "doc-c",
      provider_id: "provider-two",
      destination: "provider-two://completion",
      purpose: "copy review",
      payload_sha256: payloadTwo,
      tokens: 80,
      sent_at: "2026-12-19T13:00:02.000Z",
    });
    memory.addSummary({
      id: "sum-c1",
      project_id: "proj-c",
      document_id: "doc-c",
      text: "C local note that is cleared locally.",
      created_at: "2026-12-19T13:00:03.000Z",
    });

    const report = clearProjectAiMemory(memory, "proj-c", {
      now: "2026-12-19T13:00:10.000Z",
    });
    writeArtifactIfRequested("negative-sent-data.json", {
      schema: "layouthero.project-memory-sent-data-negative.v1",
      report,
    });

    expect(category(report, "send_registry")).toMatchObject({
      before_count: 2,
      after_count: 0,
      removed_count: 2,
      removed_ids: ["send-c1", "send-c2"],
      cleared: true,
    });
    expect(category(report, "local_summaries")).toMatchObject({
      before_count: 1,
      after_count: 0,
      removed_count: 1,
    });
    expect(category(report, "document_data")).toMatchObject({
      before_count: 1,
      after_count: 1,
      preserved: true,
    });

    const remote = report.remote_deletion;
    expect(remote.remote_deletions_performed).toBe(0);
    expect(remote.provider_side_deletion_possible).toBe(false);
    expect(remote.provider_side_deletion_verified).toBe(false);
    expect(remote.provider_copy_status).toBe("not_deleted");
    expect(remote.statement).toContain("provider-side copy record(s) remain");
    expect(remote.statement).toContain("cannot be deleted or verified locally");
    expect(remote.exposures_before_clear).toHaveLength(2);
    expect(remote.exposures_before_clear.map((exposure) => exposure.send_id)).toEqual([
      "send-c1",
      "send-c2",
    ]);
    expect(remote.exposures_before_clear.every((e) => e.provider_copy_status === "not_deleted")).toBe(
      true,
    );
    expect(remote.exposures_before_clear.map((e) => e.payload_sha256)).toEqual([
      payloadOne,
      payloadTwo,
    ]);
    expect(remote.limitations.map((limit) => limit.code)).toEqual([
      "PROVIDER_COPIES_NOT_ACCESSIBLE",
      "NO_REMOTE_DELETION_REQUEST_SENT",
      "REMOTE_DELETION_NOT_VERIFIABLE_LOCALLY",
    ]);
    const allLimits = remote.limitations.map((limit) => limit.statement).join(" ");
    expect(allLimits).toContain("Provider-side copies, request logs, caches and backups");
    expect(allLimits).toContain("cannot be deleted by clearing local AI memory");
    expect(allLimits).toContain("does not send a deletion request to any provider");
    expect(allLimits).toContain("Verification of remote deletion is not possible from local storage");
    // Local notes gone, document data preserved.
    expect(memory.buildRequestNotes("proj-c").notes).toEqual([]);
    expect(memory.snapshotCounts("proj-c")).toEqual({
      document_data: 1,
      local_summaries: 0,
      vectors: 0,
      send_registry: 0,
    });
  });
});
