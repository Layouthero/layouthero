// AI20: clear what this device remembers about AI work in one project. The library separates the project's
// memory from its document and says what a local deletion cannot reach at the provider.
import { DecisionMemory, ProjectAiMemory, type ProjectMemoryClearReport } from "@layouthero/task-composer";
import { forgetAiProject, readAiMemory } from "./aiMemory.ts";

export type ClearProjectMemoryResult = { ok: true; report: ProjectMemoryClearReport } | { ok: false };

export function clearAiProjectMemory(projectId: string): ClearProjectMemoryResult {
  const { runs, decisions } = readAiMemory();
  // Only this project's entries: a copy of the project has the same document id, and must keep its own.
  const memory = new DecisionMemory();
  for (const { id, decision, approved_by, project_revision, scope } of decisions) {
    if (scope.project_id === projectId) memory.recordApproved({ id, decision, approved_by, project_revision, scope });
  }
  const project = new ProjectAiMemory({ decision_memory: memory });
  for (const { journal, projectId: owner, documentId, destination, payloadSha256, inputEstimate } of runs) {
    const sent = journal.events.find((event) => event.type === "request_sent");
    if (owner !== projectId || !sent) continue;
    project.recordSend({
      id: journal.run_id,
      project_id: owner,
      document_id: documentId,
      provider_id: journal.provider_id,
      destination,
      purpose: "ai-proposal",
      payload_sha256: payloadSha256,
      tokens: inputEstimate,
      sent_at: sent.timestamp,
    });
  }
  const report = project.clearProject(projectId);
  return forgetAiProject(projectId) ? { ok: true, report } : { ok: false };
}
