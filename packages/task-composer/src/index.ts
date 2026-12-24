// Public exports for @layouthero/task-composer — M3-04.

export type {
  TaskStatus,
  TaskEventType,
  TaskEvent,
  TaskError,
  TaskBudget,
  TaskContext,
  TaskResult,
  TaskRun,
  TaskConfig,
  TaskExecutor,
  ComposerOptions,
  HistoryEntry,
} from "./types";

export {
  createTaskId,
  createRunId,
  nowIso,
} from "./types";

export { ContextComposer, type ComposerContextOptions } from "./composer";
export { TaskRunner } from "./runner";
export { RunHistory } from "./history";

export type { JobManifest, JobStatus, JobResult, ScopedTaskComposerOptions } from "./job";
export { ScopedTaskComposer } from "./job";

export type {
  ContextProvenanceSource,
  ContextAuthority,
  ContextItemBase,
  ContextFieldItem,
  ContextTextItem,
  ContextThumbnailItem,
  ContextTokenFacts,
  ContextTokenItem,
  ContextExternalItem,
  ContextPreviewItem,
  ContextPreviewLayer,
  ContextPreview,
  ContextExternalContextEntry,
  ContextPreviewInput,
  ContextConsent,
  ContextConsentErrorCode,
  ContextConsentVerification,
  ContextPreviewRequestPayload,
  PreparedContextImage,
  PreparedContextRequest,
  PrepareContextRequestOptions,
  PrepareContextRequestResult,
} from "./context-preview";
export {
  buildContextPreview,
  computeContextPreviewHash,
  grantContextConsent,
  revokeContextConsent,
  verifyContextConsent,
  prepareContextRequest,
  comparePreviewToRequest,
  estimateTokensFromText,
} from "./context-preview";

export type {
  EmbeddedInstructionMatch,
  ProvenanceItemReport,
  ScopePolicy,
  ProvenanceReport,
  QueuedOperationState,
  QueuedOperation,
  ExecuteQueuedResult,
} from "./provenance";
export {
  scanForEmbeddedInstructions,
  renderUntrustedContextData,
  isToolAllowed,
  analyzeContextProvenance,
  ContextConsentRegistry,
  createContextConsentRegistry,
} from "./provenance";

export type {
  ContextBudgetRequirement,
  ContextBudgetItem,
  ContextBudgetOptions,
  FragmentState,
  ContextBudgetFragment,
  ContextBudgetBalance,
  ContextBudgetOmission,
  ContextBudgetSummaryEntry,
  ContextBudgetSuccess,
  ContextBudgetFailure,
  ContextBudgetResult,
  BudgetedSendResult,
} from "./context-budget";
export { fitContextToBudget, sendWithinBudget } from "./context-budget";

export type {
  DecisionScope,
  ApprovedDecisionInput,
  IndexedDecision,
  DecisionMemoryErrorCode,
  RegisterDecisionResult,
  DecisionSuggestionInput,
  DecisionCitation,
  DecisionSuggestion,
  DecisionMemorySnapshot,
  DeleteDecisionResult,
} from "./decision-memory";
export { DecisionMemory, createDecisionMemory } from "./decision-memory";

export type {
  BriefConflictRequirement,
  BriefDecisionTraceEntry,
  CompliantVariant,
  BriefConflictCheckInput,
  BriefConflictResult,
  GuardedGenerationResult,
} from "./brief-conflict";
export { checkRequestAgainstBrief, guardBriefConflict } from "./brief-conflict";

export type {
  RunStage,
  RunEventType,
  RunJournalEvent,
  IssuedBudget,
  SavedRunResponse,
  ProviderRunState,
  JournalProviderState,
  RunRecord,
  StartRunInput,
  ResponseReceivedInput,
  ResumeValidationOutcome,
  ResumeOptions,
  ResumeResult,
} from "./run-resume";
export { RunJournal, createRunJournal } from "./run-resume";

export type {
  AiMemoryCategory,
  DocumentDataRegistration,
  RegisterDocumentDataInput,
  LocalSummaryInput,
  LocalSummaryRecord,
  LocalVectorInput,
  LocalVectorRecord,
  SendRegistryInput,
  SendRegistryRecord,
  RequestMemoryNotesOptions,
  RequestMemoryNote,
  RequestMemoryNotes,
  MemoryCategoryReport,
  RemoteExposure,
  RemoteDeletionLimitation,
  RemoteDeletionReport,
  OtherProjectMemoryCounts,
  ProjectMemoryClearReport,
  ProjectAiMemoryOptions,
  ProjectMemoryClearOptions,
} from "./project-memory";
export {
  ProjectAiMemory,
  createProjectAiMemory,
  clearProjectAiMemory,
} from "./project-memory";

export type { BriefResultCheckInput, BriefResultConflict, BriefResultConflictKind } from "./brief-result";
export { checkResultAgainstBrief, keepBriefCompliant } from "./brief-result";
