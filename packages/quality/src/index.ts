// Public API for @layouthero/quality — M4-01 deterministic quality rules.
export type {
  QualityRuleId,
  QualitySeverity,
  QualityIssue,
  ContrastEvidence,
  DesignFinding,
  DesignFindingKind,
  DesignFindingMatch,
  DesignFindingPlace,
  QualityReport,
  QualityOptions,
  LayoutProjection,
  EvidenceInput,
  SafeFixPreview,
  IssueOverlap,
  RuleScopeFilter,
  ManualReviewReason,
  ManualReviewState,
} from "./types";
export {
  QUALITY_RULE_VERSION,
  defaultOptions,
  makeEvidence,
  isLegacySnapshotHash,
  snapshotHashesMatch,
  SNAPSHOT_HASH_PREFIX,
  contrastFailSeverity,
} from "./types";
export { defaultPause, throwIfAborted, type AsyncAuditControls } from "./asyncWork";
export { layoutBox, projectLayoutBoxes, projectLayoutBoxesAsync, RESPONSIVE_PREVIEW_WIDTHS, type LayoutEngine } from "./layoutBoxes";
export {
  checkLayoutOverflow,
  checkContrast,
  checkTokenValidity,
  checkDimensions,
  checkUnresolvedBindings,
  checkThemeTokens,
  checkFonts,
  checkAssets,
  checkTextOverlapAndClip,
  checkMissingStates,
  checkDesignValues,
  checkKeyboardPath,
  checkTargetSize,
  checkPrototypeLinks,
  TARGET_MIN_PX,
  QualityDismissalRegistry,
  auditDocument,
  auditDocumentAsync,
  auditDocumentScoped,
  auditDocumentScopedAsync,
  evaluateTextContrast,
} from "./rules";
export type { TextContrastVerdict } from "./rules";
export { designValues, foreignValues, planLinkValues, type DesignKind, type DesignLeft, type DesignMatch, type DesignOptions, type DesignPlace, type DesignProperty, type DesignValue, type DesignValues, type ForeignValues, type LinkPick, type LinkPlan, type LinkRefusal } from "./designSystem";
export type {
  AutoFixKind,
  AutoFixProperty,
  AutoFixChange,
  AutoFixProposal,
  AutoFixOptions,
  FixBatch,
  ReauditComparison,
} from "./autofix";
export type {
  StressProjection,
  StressProjector,
  StressOptions,
  StressStatus,
  StressReason,
  StressWidthResult,
  StressNodeResult,
  StressReport,
} from "./stress";
export {
  DEFAULT_STRESS_WIDTHS,
  DEFAULT_STRESS_EXPANSION,
  pseudoLocalize,
  deriveStressDocument,
  analyzeStressLayout,
} from "./stress";
export { issueKey, proposeAutoFix, buildFixBatch, compareAudits } from "./autofix";
export type {
  IncrementalAuditFingerprints,
  AuditedIssue,
  IncrementalAuditState,
  IncrementalAuditChangeSet,
  IncrementalAuditSuccess,
  IncrementalAuditStale,
  IncrementalAuditUpdateResult,
  MergeAuditOutcomeResult,
} from "./incremental-audit";
export {
  computeIncrementalFingerprints,
  createIncrementalAuditState,
  updateIncrementalAudit,
  mergeAuditOutcome,
} from "./incremental-audit";
export type {
  CollisionBox,
  LayoutProjector,
  CollisionOverlap,
  CollisionPair,
  WidthCollisionCheck,
  ManualStep,
  SafeCorrectionProposal,
  SafeCorrectionFailure,
  SafeCorrectionResult,
  SafeCorrectionOptions,
  ApplySafeCorrectionSuccess,
  ApplySafeCorrectionFailure,
  ApplySafeCorrectionResult,
} from "./safe-correction";
export { proposeSafeCorrection, applySafeCorrection } from "./safe-correction";
export type { DismissalRecord } from "./rules";
export type {
  FrozenRouteStateIds,
  FrozenIdViolationCode,
  FrozenIdViolation,
  FrozenIdCheckResult,
  CoverageIssueCode,
  CoverageIssue,
  StateCoverageEntry,
  ActionCoverageEntry,
  StateCoverageReport,
  CoverageOptions,
  CoverageReportInput,
  CombinedCoverageReport,
} from "./coverage";
export {
  FROZEN_IDS_SCHEMA,
  COVERAGE_REPORT_SCHEMA,
  freezeRouteStateIds,
  validateFrozenRouteStateIds,
  evaluateStateCoverage,
  buildCoverageReport,
} from "./coverage";
export type {
  SupportedPrototypeEvent,
  PrototypeState,
  PrototypeTransition,
  PrototypeDocument,
  PrototypeFromBriefOptions,
  PrototypeDiagnosticCode,
  PrototypeDiagnostic,
  PrototypeDiagnosticCounts,
  PrototypeValidationResult,
  PrototypeValidationOptions,
  PrototypePlaybackErrorCode,
  PrototypePlaybackError,
  PrototypePlaybackSession,
  PrototypePlaybackResult,
  PrototypeTransitionChange,
  PrototypeChangeProposal,
  PrototypeChangeApproval,
  PrototypeApprovalResult,
  ApplyPrototypeChangeCode,
  ApplyPrototypeChangeResult,
} from "./prototype";
export {
  PROTOTYPE_SCHEMA,
  PROTOTYPE_CHANGE_SCHEMA,
  SUPPORTED_PROTOTYPE_EVENTS,
  hashCanonicalValue,
  prototypeFromBrief,
  validatePrototype,
  isPlaybackReadOnly,
  startPrototypePlayback,
  stepPrototypePlayback,
  backPrototypePlayback,
  resetPrototypePlayback,
  proposePrototypeChange,
  approvePrototypeChange,
  applyPrototypeChange,
} from "./prototype";
export type {
  LockDepRef,
  PnpmLockImporter,
  PnpmLockPackage,
  PnpmLock,
  CargoLockPackage,
  LicenseEvaluation,
  ComponentMeta,
  MaterialRecord,
  ProvenanceEntry,
  ProvenanceInputs,
  ProvenanceGate,
} from "./provenance";
export {
  APPROVED_SPDX,
  normalizeLicenseExpression,
  evaluateLicense,
  splitPackageKey,
  parsePnpmLock,
  parseCargoLock,
  shippingNpmKeys,
  buildProvenanceRegister,
  buildDistributionManifest,
  evaluateProvenance,
} from "./provenance";
export type {
  PinIssue,
  ArtifactChecksum,
  ChecksumVerification,
  InventoryItem,
  DriftEntry,
  SupplyChainEvidence,
  SupplyChainGateCode,
} from "./supplyChain";
export {
  RELEASE_TOOL_PINS,
  verifyLockfilePins,
  verifyArtifactChecksums,
  diffInventory,
  annotateDrift,
  verifyReleaseToolPins,
  evaluateSupplyChainGate,
} from "./supplyChain";
export type {
  OfficialDistributionPins,
  BuildManifest,
  BuildIdentity,
  BuildIdentityResult,
} from "./distributionIdentity";
export {
  OFFICIAL_DISTRIBUTION_PINS,
  classifyBuild,
} from "./distributionIdentity";
export type {
  RemixProvenance,
  CommunityCommentVisibility,
  CommunityComment,
  AssetRightsRecord,
  CommunityPublishInput,
  CommunityPublishCode,
  CommunityAttribution,
  CommunityPublicationManifest,
  CommunityPublication,
  CommunityPublishResult,
  PackageComparisonRow,
  PackageComparisonReport,
} from "./communityPublish";
export {
  COMMUNITY_PUBLICATION_SCHEMA,
  buildCommunityPublication,
  comparePublicationPackages,
  renderPackageComparisonMarkdown,
} from "./communityPublish";
export type {
  ExtensionTrustCheckPort,
  ModerationRole,
  ModerationCaseStatus,
  ModerationActor,
  ModerationAuditEntry,
  ModerationCase,
  IndexedPublication,
  ModerationErrorCode,
  ModerationResult,
  CommunityIndexView,
  AuthorVisibleAudit,
  CommunityModerationHub,
} from "./communityModeration";
export {
  createCommunityModerationHub,
  renderModerationCaseRegister,
} from "./communityModeration";
export type {
  FrameStateCoverage,
  FrameStateEntry,
  DocumentStateCoverage,
  StateEvidence,
} from "./frame-state-evidence";
export { evaluateDocumentStateCoverage } from "./frame-state-evidence";
export type { ScopedReviewState, ScopeInfo, ScopeStatus } from "./scoped-review";
export {
  SCOPED_REVIEW_SCHEMA,
  createScopedReview,
  createScopedReviewAsync,
  isScopedReviewCurrent,
  listScopes,
  rerunScope,
  rerunScopeAsync,
  scopedReviewReport,
} from "./scoped-review";
