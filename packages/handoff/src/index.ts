// Public API for @layouthero/handoff — M4-03 report + C6-04 mapping and scoped Git handoff.
export type {
  HandoffStatus,
  ExportMetadata,
  HandoffFinding,
  UnresolvedFinding,
  HandoffReport,
  HandoffOptions,
} from "./types";
export {
  DEFAULT_HANDOFF_OPTIONS,
} from "./types";
export {
  generateHandoffReport,
  serializeHandoff,
  serializeHandoffDeterministic,
  handoffFileName,
} from "./handoff";
export type {
  ReadPermissionDecision,
} from "./permissionTypes";
export type {
  MappingValidationStatus,
  MappingIssueCode,
  MappingIssue,
  ComponentMappingRecord,
  ValidatedComponentMapping,
  RepositoryReadAccess,
  MappingPermissionGate,
  BuildMappingManifestInput,
  MappingSummary,
  MappingManifest,
} from "./mapping";
export {
  MAPPING_READ_SCOPE,
  createMappingReadGate,
  createDirectoryReadAccess,
  isSafeRepoPath,
  parseExportMatches,
  extractComponentProps,
  buildMappingManifest,
} from "./mapping";
export type {
  HandoffPermissionDecision,
  HandoffPermissionResult,
  HandoffPermissionGate,
  HandoffFileChange,
  HandoffTestProof,
  HandoffProposal,
  CreateHandoffProposalInput,
  HandoffApproval,
  HandoffBlockCode,
  HandoffBlock,
  GitPortResult,
  GitCommitPortResult,
  GitPrStatus,
  GitPort,
  PrStatusVerification,
  HandoffExecutionRequest,
  HandoffExecutionInput,
  HandoffExecutionResult,
  ApproveHandoffResult,
  ApproveHandoffInput,
} from "./gitHandoff";
export {
  GIT_APPLY_SCOPE,
  GIT_PUSH_SCOPE,
  createHandoffScopeGate,
  isSafeBranchName,
  generateUnifiedPatch,
  patchDigest,
  createHandoffProposal,
  approveHandoffProposal,
  verifyHandoffPrStatus,
  executeScopedHandoff,
  createLocalGitPort,
} from "./gitHandoff";

export type {
  RepoConventions,
  DesignComponentUsage,
  ComponentPropContract,
  ProjectToCodeBlockCode,
  ProjectToCodeResolvedComponent,
  ProjectToCodeSuccess,
  ProjectToCodeBlocked,
  ProjectToCodeResult,
  ProjectToCodeInput,
} from "./projectToCode";
export {
  extractDesignComponentUsages,
  detectRepoConventions,
  parseComponentPropContract,
  projectToCode,
} from "./projectToCode";
