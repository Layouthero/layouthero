// Task runner and context composer types — M3-04.
// Scoped AI task composition and execution without mutating the document.
// No secrets are ever logged or stored in plaintext.

export type TaskStatus =
  | "queued"
  | "running"
  | "review"
  | "done"
  | "cancelled"
  | "failed"
  | "denied";

export type TaskEventType =
  | "queued"
  | "started"
  | "progress"
  | "tool_call"
  | "tool_result"
  | "completed"
  | "cancelled"
  | "failed"
  | "retry"
  | "denied";

export interface TaskEvent {
  type: TaskEventType;
  timestamp: string;
  data?: Record<string, unknown>;
}

export interface TaskError {
  code: string;
  message: string;
  retryable: boolean;
  lastSafeState?: string;
}

export interface TaskBudget {
  model: string;
  maxEstimatedTokens?: number;
  maxCostCents?: number;
  actualTokens?: number;
  actualCostCents?: number;
}

export interface TaskContext {
  brief: string;
  selectedFrameIds: string[];
  selectedTokenIds: string[];
  assetIds: string[];
  revision: string;
  previewSizeEstimate?: number;
}

export interface TaskResult {
  proposalId?: string;
  affectedFrameIds: string[];
  changedTokenIds: string[];
  summary: string;
}

export interface TaskRun {
  id: string;
  taskId: string;
  status: TaskStatus;
  startedAt: string;
  completedAt?: string;
  events: TaskEvent[];
  result?: TaskResult;
  error?: TaskError;
}

export interface TaskConfig {
  id: string;
  context: TaskContext;
  budget: TaskBudget;
  executor: TaskExecutor;
}

export type TaskExecutor = (input: {
  context: TaskContext;
  onEvent: (event: TaskEvent) => void;
  signal: AbortSignal;
}) => Promise<TaskResult>;

export interface ComposerOptions {
  maxContextTokens?: number;
  maxPreviewSizeEstimate?: number;
}

export interface HistoryEntry {
  runId: string;
  taskId: string;
  model: string;
  status: TaskStatus;
  startedAt: string;
  completedAt?: string;
  estimatedTokens?: number;
  actualTokens?: number;
  estimatedCostCents?: number;
  actualCostCents?: number;
}

export function createTaskId(): string {
  return `task-${crypto.randomUUID?.() ?? createIdFallback()}`;
}

export function createRunId(): string {
  return `run-${crypto.randomUUID?.() ?? createIdFallback()}`;
}

function createIdFallback(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/[+/=]/g, "").slice(0, 22);
}

export function nowIso(): string {
  return new Date().toISOString();
}
