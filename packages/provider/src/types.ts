// Provider interface types — M3-01.
// Deterministic provider contract: capabilities schema, tools, streaming,
// cancellation, and normalized errors.

export type ProviderId = string;
export type ProviderName = string;
export type ProviderKind = "mock" | "native" | "remote" | "local";

export type ProviderToolName =
  | "read"
  | "propose"
  | "apply"
  | "render"
  | "cancel"
  | "capabilities";

export interface ProviderCapability {
  /** Tool names this provider supports. */
  tools: ProviderToolName[];
  /** Whether the provider supports streaming responses. */
  streaming: boolean;
  /** Whether the provider supports cancellation of in-flight operations. */
  cancel: boolean;
  /** Maximum context tokens the provider accepts. */
  max_context_tokens?: number;
  /** Supported output formats. */
  output_formats: string[];
  /** Whether the provider requires authentication. */
  auth_required: boolean;
  /** Provider-specific metadata (non-sensitive). */
  metadata: Record<string, unknown>;
}

export interface ProviderConfig {
  id: ProviderId;
  name: ProviderName;
  kind: ProviderKind;
  enabled: boolean;
  capabilities?: ProviderCapability;
  /** Optional endpoint URL for remote providers. */
  endpoint?: string;
  /** Optional timeout in ms for provider calls. */
  timeout_ms?: number;
  /** Provider-specific options (non-sensitive). */
  options?: Record<string, unknown>;
}

export interface StreamEvent<T = unknown> {
  /** Monotonically increasing sequence number within a stream. */
  seq: number;
  /** Event type. */
  type:
    | "start"
    | "chunk"
    | "tool_call"
    | "tool_result"
    | "progress"
    | "error"
    | "done"
    | "cancelled";
  /** Event payload. */
  payload: T;
  /** Optional human-readable message. */
  message?: string;
  /** Timestamp in ISO 8601. */
  timestamp: string;
}

export type StreamHandler<T = unknown> = (event: StreamEvent<T>) => void | Promise<void>;

export interface CancelToken {
  /** Whether cancellation has been requested. */
  readonly cancelled: boolean;
  /** Register a callback to be invoked when cancelled. */
  onCancel(cb: () => void): () => void;
  /** Request cancellation. */
  cancel(): void;
}

export interface ProviderErrorInfo {
  code: string;
  message: string;
  /** Whether the operation can be retried. */
  retryable: boolean;
  /** Optional provider-specific details. */
  details?: Record<string, unknown>;
}

export interface ProviderContext {
  actor_id: string;
  document_id: string;
  project_id: string;
  revision?: number;
}

export interface ProviderImageInput {
  id: string;
  media_type: string;
  /** Base64 image payload, when the image is sent inline. */
  data_base64?: string;
  /** Reference to an asset/thumbnail already known to the document. */
  asset_ref?: string;
  width?: number;
  height?: number;
}

export interface ProviderReadInput {
  query: string;
  context: ProviderContext;
  limit?: number;
  /** Image attachments. Providers without image support must reject them. */
  images?: ProviderImageInput[];
}

export interface ProviderReadOutput {
  results: Array<{ id: string; title: string; content: string; score?: number }>;
  total: number;
}

export interface ProviderProposeInput {
  prompt: string;
  context: ProviderContext;
  operations_preview?: boolean;
  /** Upper limit for the answer; sent only when the person set one. */
  max_output_tokens?: number;
  /** Image attachments. Providers without image support must reject them. */
  images?: ProviderImageInput[];
}

export interface ProviderUsage {
  input_tokens: number;
  output_tokens: number;
  /** The part of `input_tokens` read from the provider's cache; absent when it is not reported. */
  cached_input_tokens?: number;
  tool_calls?: number;
}

export interface ProviderProposeOutput {
  proposal_id: string;
  summary: string;
  operations?: unknown[];
  /** Token counts reported by the server, when it reports them. Never estimated here. */
  usage?: ProviderUsage;
  diagnostics?: Array<{ code: string; message: string; severity: "error" | "warning" | "info" }>;
}

export interface ProviderApplyInput {
  proposal_id: string;
  context: ProviderContext;
  expected_revision?: number;
}

export interface ProviderApplyOutput {
  ok: boolean;
  revision?: number;
  changed_ids?: string[];
  diagnostics?: Array<{ code: string; message: string; severity: "error" | "warning" | "info" }>;
}

export interface ProviderRenderInput {
  document_id: string;
  page_id?: string;
  width?: number;
  height?: number;
  format?: "png" | "svg" | "json";
}

export interface ProviderRenderOutput {
  format: string;
  data: string | Uint8Array;
  byte_length: number;
}

export interface ProviderCapabilitiesOutput {
  capabilities: ProviderCapability;
}

export interface Provider {
  readonly id: ProviderId;
  readonly name: ProviderName;
  readonly kind: ProviderKind;
  readonly enabled: boolean;

  /** Return provider capabilities. */
  getCapabilities(): ProviderCapability;

  /** Read/search context (e.g. project docs, components). */
  read(input: ProviderReadInput, signal?: CancelToken): Promise<ProviderReadOutput>;

  /** Propose operations from a natural-language prompt. */
  propose(input: ProviderProposeInput, signal?: CancelToken): Promise<ProviderProposeOutput>;

  /** Apply a previously proposed set of operations. */
  apply(input: ProviderApplyInput, signal?: CancelToken): Promise<ProviderApplyOutput>;

  /** Render a document or page to an output format. */
  render(input: ProviderRenderInput, signal?: CancelToken): Promise<ProviderRenderOutput>;

  /** Stream a propose call with normalized events. */
  streamPropose(
    input: ProviderProposeInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderProposeOutput>;

  /** Stream a render call with normalized events. */
  streamRender(
    input: ProviderRenderInput,
    onEvent: StreamHandler,
    signal?: CancelToken,
  ): Promise<ProviderRenderOutput>;

  /** Cancel an in-flight operation by token. */
  cancel(signal: CancelToken): void;

  /** Dispose of provider resources. */
  dispose(): void;
}

export interface CreateProviderOptions {
  config: ProviderConfig;
}

export interface CreateProviderResult {
  ok: boolean;
  provider?: Provider;
  error?: ProviderErrorInfo;
}
