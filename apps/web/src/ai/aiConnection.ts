// P2-B-04: why a connection test failed, as a sentence with the next step. The codes and messages of the provider
// package stay behind the technical details.
import { ProviderError, ProviderErrorCode, type AiProfileApi } from "@layouthero/provider";
import type { MessageKey, MessageParams } from "../i18n/index.ts";

export const AI_CONNECTION_REASONS = [
  "sign_in",
  "key_needed",
  "key_refused",
  "rate_limited",
  "not_found",
  "server_error",
  "wrong_answer",
  "unreachable",
  "timeout",
  "redirected",
  "outbound_blocked",
  "vault_locked",
  "key_missing",
  "other",
] as const;
export type AiConnectionReason = (typeof AI_CONNECTION_REASONS)[number];

export interface AiConnectionFailure {
  reason: AiConnectionReason;
  status?: number;
  /** Developer text for the closed technical details. */
  detail: string;
}

function reasonOf(code: string | undefined, status: number | undefined, api: AiProfileApi, withKey: boolean): AiConnectionReason {
  switch (code) {
    case ProviderErrorCode.AUTHENTICATION_FAILED:
    case ProviderErrorCode.AUTHENTICATION_REQUIRED:
      // Only the OpenAI-compatible API has a key at all.
      return api !== "openai-chat" ? "sign_in" : withKey ? "key_refused" : "key_needed";
    case ProviderErrorCode.RATE_LIMITED:
      return "rate_limited";
    case ProviderErrorCode.SCHEMA_VALIDATION_ERROR:
      return "wrong_answer";
    case ProviderErrorCode.ENDPOINT_UNREACHABLE:
      return "unreachable";
    case ProviderErrorCode.REQUEST_TIMEOUT:
      return "timeout";
    case ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED:
      // The address itself was checked before the request, so this is a redirect.
      return "redirected";
    default:
      return status === 404 ? "not_found" : status !== undefined ? "server_error" : "other";
  }
}

export function aiConnectionFailure(cause: unknown, api: AiProfileApi, withKey: boolean): AiConnectionFailure {
  const error = cause instanceof ProviderError ? cause : undefined;
  const status = typeof error?.details?.["status"] === "number" ? error.details["status"] : undefined;
  const reason = reasonOf(error?.code, status, api, withKey);
  // The provider words a refused key in Polish only: the code and the status say the same in every language.
  const said = status !== undefined ? `HTTP ${status}` : cause instanceof Error ? cause.message : String(cause);
  return { reason, ...(status !== undefined ? { status } : {}), detail: `[${error?.code ?? "UNKNOWN_ERROR"}] ${said}` };
}

const SHARED: Partial<Record<AiConnectionReason, MessageKey>> = {
  outbound_blocked: "ai.fail.outbound_blocked",
  vault_locked: "ai.fail.vault_locked",
  key_missing: "ai.fail.key_missing",
};

export function aiConnectionText(
  t: (key: MessageKey, params?: MessageParams) => string,
  failure: { reason?: AiConnectionReason; status?: number },
  endpoint: string,
): string {
  const reason = failure.reason ?? "other";
  return t(SHARED[reason] ?? (`ai.conn.${reason}` as MessageKey), { status: failure.status ?? "", endpoint });
}
