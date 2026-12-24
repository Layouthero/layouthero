// Provider error types — M3-01.
// Standardized error codes and classes for provider operations.

export const ProviderErrorCode = {
  PROVIDER_NOT_FOUND: "PROVIDER_NOT_FOUND",
  PROVIDER_DISABLED: "PROVIDER_DISABLED",
  PROVIDER_NOT_IMPLEMENTED: "PROVIDER_NOT_IMPLEMENTED",
  INVALID_INPUT: "INVALID_INPUT",
  AUTHENTICATION_REQUIRED: "AUTHENTICATION_REQUIRED",
  AUTHENTICATION_FAILED: "AUTHENTICATION_FAILED",
  ENDPOINT_UNREACHABLE: "ENDPOINT_UNREACHABLE",
  REQUEST_TIMEOUT: "REQUEST_TIMEOUT",
  REQUEST_CANCELLED: "REQUEST_CANCELLED",
  RATE_LIMITED: "RATE_LIMITED",
  STREAM_ERROR: "STREAM_ERROR",
  CANCEL_ERROR: "CANCEL_ERROR",
  SCHEMA_VALIDATION_ERROR: "SCHEMA_VALIDATION_ERROR",
  UNSUPPORTED_CAPABILITY: "UNSUPPORTED_CAPABILITY",
  LOCAL_ENDPOINT_NOT_ALLOWED: "LOCAL_ENDPOINT_NOT_ALLOWED",
  LOCAL_ENDPOINT_NOT_LOOPBACK: "LOCAL_ENDPOINT_NOT_LOOPBACK",
  INTERNAL_ERROR: "INTERNAL_ERROR",
  UNKNOWN_ERROR: "UNKNOWN_ERROR",
} as const;

export type ProviderErrorCode = typeof ProviderErrorCode[keyof typeof ProviderErrorCode];

export interface ProviderErrorInfo {
  code: ProviderErrorCode;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

export const PROVIDER_ERROR_CODES: Record<ProviderErrorCode, { retryable: boolean; defaultMessage: string }> = {
  PROVIDER_NOT_FOUND: { retryable: false, defaultMessage: "Provider not found." },
  PROVIDER_DISABLED: { retryable: false, defaultMessage: "Provider is disabled." },
  PROVIDER_NOT_IMPLEMENTED: { retryable: false, defaultMessage: "Provider does not implement this operation." },
  INVALID_INPUT: { retryable: false, defaultMessage: "Invalid input provided to provider." },
  AUTHENTICATION_REQUIRED: { retryable: false, defaultMessage: "Authentication is required for this provider." },
  AUTHENTICATION_FAILED: { retryable: false, defaultMessage: "Authentication failed for this provider." },
  ENDPOINT_UNREACHABLE: { retryable: true, defaultMessage: "Provider endpoint is unreachable." },
  REQUEST_TIMEOUT: { retryable: true, defaultMessage: "Provider request timed out." },
  REQUEST_CANCELLED: { retryable: false, defaultMessage: "Provider request was cancelled." },
  RATE_LIMITED: { retryable: true, defaultMessage: "Provider is limiting requests (429/503)." },
  STREAM_ERROR: { retryable: true, defaultMessage: "Provider stream encountered an error." },
  CANCEL_ERROR: { retryable: false, defaultMessage: "Provider cancellation failed." },
  SCHEMA_VALIDATION_ERROR: { retryable: false, defaultMessage: "Provider response failed schema validation." },
  UNSUPPORTED_CAPABILITY: { retryable: false, defaultMessage: "Provider does not support the requested capability." },
  LOCAL_ENDPOINT_NOT_ALLOWED: { retryable: false, defaultMessage: "Local endpoint is not in the explicit address allowlist." },
  LOCAL_ENDPOINT_NOT_LOOPBACK: { retryable: false, defaultMessage: "Local endpoint must be a loopback address." },
  INTERNAL_ERROR: { retryable: true, defaultMessage: "Internal provider error." },
  UNKNOWN_ERROR: { retryable: true, defaultMessage: "An unknown provider error occurred." },
};

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;
  readonly cause?: unknown;

  constructor(
    code: ProviderErrorCode,
    message?: string,
    opts?: { details?: Record<string, unknown>; cause?: unknown },
  ) {
    const def = PROVIDER_ERROR_CODES[code];
    super(message ?? def.defaultMessage);
    this.name = "ProviderError";
    this.code = code;
    this.retryable = def.retryable;
    this.details = opts?.details;
    this.cause = opts?.cause;
  }

  toInfo(): ProviderErrorInfo {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      details: this.details,
    };
  }
}

export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof ProviderError;
}

export function normalizeError(error: unknown): ProviderErrorInfo {
  if (isProviderError(error)) {
    return error.toInfo();
  }
  if (error instanceof Error) {
    return {
      code: "UNKNOWN_ERROR",
      message: error.message,
      retryable: true,
      details: { original: error.constructor.name },
      cause: error,
    };
  }
  return {
    code: "UNKNOWN_ERROR",
    message: String(error),
    retryable: true,
  };
}
