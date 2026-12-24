// Public exports for @layouthero/provider — M3-01.

export type {
  ProviderId,
  ProviderName,
  ProviderKind,
  ProviderCapability,
  ProviderConfig,
  StreamEvent,
  StreamHandler,
  CancelToken,
  ProviderErrorInfo,
  ProviderContext,
  ProviderReadInput,
  ProviderReadOutput,
  ProviderImageInput,
  ProviderProposeInput,
  ProviderProposeOutput,
  ProviderUsage,
  ProviderApplyInput,
  ProviderApplyOutput,
  ProviderRenderInput,
  ProviderRenderOutput,
  ProviderCapabilitiesOutput,
  Provider,
  CreateProviderOptions,
  CreateProviderResult,
} from "./types";

export { ProviderError, isProviderError, normalizeError, PROVIDER_ERROR_CODES, ProviderErrorCode } from "./errors";
export type { ProviderErrorInfo as NormalizedProviderErrorInfo } from "./errors";

export { createCancelToken, throwIfCancelled, withCancel } from "./cancel";
export type { CancelToken as CancelTokenType } from "./cancel";

export type { StreamEventType } from "./stream";
export {
  createStreamEvent,
  startStreamEvent,
  chunkStreamEvent,
  toolCallStreamEvent,
  toolResultStreamEvent,
  progressStreamEvent,
  errorStreamEvent,
  doneStreamEvent,
  cancelledStreamEvent,
  normalizeStream,
  collectStream,
} from "./stream";

export { MockProvider, createMockProvider, createDefaultMockConfig } from "./mock";

export type { RegisteredProvider, ProviderRegistryOptions } from "./registry";
export { ProviderRegistry } from "./registry";

export type { ConnectionTestResult } from "./connection";
export { testConnection, testRegistryConnections, isOffline } from "./connection";

export { createHttpAdapter, createHttpProvider } from "./adapter";

export type {
  ProviderEndpointConsent,
  EndpointConsentState,
  ProviderBrokerOptions,
  BrokerProviderInfo,
  BrokerCallResult,
} from "./broker";
export { ProviderBroker, createBrokerCallResult, createBrokerError } from "./broker";

export { redactSecrets, redactSecretString, isSecretKey } from "./redact";

export type {
  CostToolName,
  JobCostInput,
  JobCostRecord,
  CostTotals,
  JobCostSnapshot,
} from "./cost";
export { JobCostMeter, estimatePayloadBytes, MAX_JOB_RECORDS } from "./cost";

export type {
  CrashConsentState,
  CrashInput,
  CrashReport,
  CrashCaptureContext,
  CrashReportBuilderOptions,
  CrashTransport,
  CrashSendResult,
  CrashReportBuilder,
} from "./crashReport";
export { CRASH_REPORT_SCOPE, redactCrashText, createCrashReportBuilder } from "./crashReport";

export type {
  IncidentRiskClass,
  IncidentDecision,
  IncidentRevoker,
  IncidentDrillOptions,
  IncidentDrillInput,
  IncidentDrillResult,
} from "./incident";
export { redactPublicDescription, runIncidentDrill } from "./incident";

export type {
  SupportCategory,
  SupportPriority,
  FixVerification,
  SupportSubmissionInput,
  SupportSubmission,
  TriageAssignment,
  SupportTriageOptions,
  ValidateSubmissionResult,
  TriageDrillInput,
  TriageDrillResult,
} from "./supportTriage";
export {
  privateProjectWarning,
  validateSupportSubmission,
  materializeSubmission,
  runSupportTriageDrill,
} from "./supportTriage";

export type {
  ConnectionAction,
  ConnectionOutcome,
  ConnectionLogEntry,
  ConnectionLogSnapshot,
} from "./connection-log";
export { ProviderConnectionLog } from "./connection-log";

export type {
  LocalModelDeclaredCapabilities,
  LocalModelProfile,
  LocalModelCapabilities,
  LocalEndpointValidation,
  DetectLocalCapabilitiesOptions,
  LocalModelProviderOptions,
  LocalModelConnection,
  ConnectLocalModelOptions,
  LocalCloudFallback,
  CloudFallbackState,
  CloudFallbackConsent,
  CloudFallbackStatus,
  LocalTaskOutcome,
  LocalModelGatewayOptions,
} from "./local";
export {
  validateLocalEndpoint,
  capabilitiesSupportImages,
  assertInputCapability,
  detectLocalModelCapabilities,
  LocalModelProvider,
  connectLocalModel,
  createDeclaredLocalModelProvider,
  LocalModelGateway,
  createLocalModelGateway,
} from "./local";

export type { BackoffListener, BackoffWait } from "./rateLimit";

export type {
  AiProfileApi,
  ProbeOpenAiModelsOptions,
  OpenAiChatProviderOptions,
  ConnectOpenAiChatOptions,
} from "./openaiChat";
export {
  OPENAI_CHAT_TIMEOUT_MS,
  OPENAI_CHAT_MAX_RESPONSE_BYTES,
  OPENAI_KEY_REJECTED_MESSAGE,
  OPENAI_TOKEN_UNSUPPORTED_MESSAGE,
  openAiBaseUrl,
  probeOpenAiModels,
  extractJsonFromText,
  OpenAiChatProvider,
  connectOpenAiChat,
} from "./openaiChat";

export type {
  PriceRate,
  ModelPriceEntry,
  PriceTable,
  CreatePriceTableInput,
  TaskUsageCounts,
  TaskUsageResponse,
  CostLineKind,
  TaskCostLine,
  TaskCostResponseReport,
  UnknownRateEntry,
  TaskCostReport,
} from "./pricing";
export { createPriceTable, computeTaskCost } from "./pricing";

export type {
  ModelAttemptStatus,
  ComparisonModelSpec,
  FreezeComparisonPlanInput,
  FrozenComparisonPlan,
  ModelAttemptRecord,
  ModelComparisonMetrics,
  ModelComparisonRow,
  ModelComparisonReport,
  FreezePlanOutcome,
  ModelComparisonOutcome,
} from "./modelComparison";
export { freezeComparisonPlan, compareModels } from "./modelComparison";

export type {
  ProductRole,
  FeatureAccess,
  ComparedProduct,
  ComparisonBrief,
  FeatureAccessEntry,
  FreezePrelaunchInput,
  MetricId,
  FrozenPrelaunchProtocol,
  FreezePrelaunchOutcome,
  BlindScore,
  RatioCount,
  EvaluatePrelaunchInput,
  Verdict,
  MetricVerdict,
  ProductRow,
  PrelaunchReport,
  EvaluatePrelaunchOutcome,
} from "./prelaunchComparison";
export {
  CONTRACT_THRESHOLDS,
  freezePrelaunchProtocol,
  blindedView,
  evaluatePrelaunchComparison,
  renderComparisonTable,
  renderProtocol,
} from "./prelaunchComparison";
export type {
  PilotDataOrigin,
  ConsentChecklistId,
  PartnerConsent,
  TrialObservation,
  PaidUseCase,
  PurchaseDeclaration,
  PricingHypothesis,
  K14Record,
  K14Status,
  PartnerRow,
  K14Report,
} from "./partnerPilot";
export {
  K14_CONTRACT,
  CONSENT_CHECKLIST,
  TRIAL_PROTOCOL,
  partnerPilotDataFlow,
  validatePilotDataFlow,
  evaluateK14,
  emptyK14Record,
  renderPilotProtocol,
} from "./partnerPilot";
export type {
  ReturnEventName,
  ReturnEvent,
  ConsentStatus,
  ConsentState,
  ReturnDataset,
  MeasurementSession,
  ReturnMetric,
  CohortCell,
  ReturnReport,
} from "./returnMeasurement";
export {
  RETURN_EVENTS,
  RETURN_WINDOWS_DAYS,
  MIN_CELL_SIZE,
  RETURN_DEFINITIONS,
  returnMeasurementDataFlow,
  validateReturnMeasurementFlow,
  validateReturnEvent,
  createMeasurementSession,
  evaluateReturns,
  buildSyntheticReturnDataset,
  renderReturnDefinitions,
  renderReturnTable,
} from "./returnMeasurement";
