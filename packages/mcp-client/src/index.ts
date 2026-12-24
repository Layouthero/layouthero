// Public barrel exports — @layouthero/mcp-client (M3-08).
export type {
  McpClientTransport,
  McpClientOptions,
  McpClient,
  Connection,
  SsrfPolicy,
  ConnectionRegistry,
} from "./types";
export { McpClientImpl } from "./client";
export { ConnectionRegistryImpl, createConnectionRegistry } from "./registry";
export type { ConnectionRegistryOptions } from "./registry";
export type { StdioChannel, StdioSpec, StdioLauncher } from "./types";
export {
  DEFAULT_MAX_RESULT_BYTES,
  DiagnosticsLog,
  findForbiddenAddress,
  McpResultError,
  McpServerError,
  quoteUntrusted,
  sanitizeText,
  toolDefinitionDigest,
  toPlainData,
  validateAgainstSchema,
  validateToolList,
  validateToolResult,
  toSanitizedMcpResult,
  TOOL_NAME_PATTERN,
} from "./validate";
export type {
  AddressPolicy,
  DiagnosticEntry,
  ForeignTool,
  ResultErrorCode,
  ToolListResult,
  UntrustedText,
  ValidatedToolResult,
} from "./validate";
export type {
  ExternalClientInfo,
  ExternalScenarioScope,
  ExternalConsentRequest,
  ExternalConsentDecision,
  ExternalConsentHandler,
  ExternalScenarioPhase,
  ExternalScenarioStep,
  ExternalScenarioResult,
  ExternalScenarioTranscript,
  ExternalClientScenarioOptions,
} from "./external-client-scenario";
export {
  EXTERNAL_CLIENT_INFO,
  runExternalClientScenario,
} from "./external-client-scenario";
export { isPrivateHost, isHostAllowed } from "./ssrf";
