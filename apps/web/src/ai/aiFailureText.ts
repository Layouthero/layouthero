import type { MessageKey, MessageParams } from "../i18n/index.ts";
import type { AiFailure } from "./aiPipeline.ts";

/** Polish, user-facing text for a typed AI failure. The developer message never appears in it (see `aiFailureDetail`). */
export function aiFailureText(
  t: (key: MessageKey, params?: MessageParams) => string,
  failure: AiFailure,
): string {
  // A server that answered with a status is told by it: what went wrong is then not only in the details.
  const status = failure.kind === "provider_error" ? /\bstatus (\d{3})\b/.exec(failure.message)?.[1] : undefined;
  if (status) return t("ai.fail.provider_status", { status });
  // The limit is explained by its numbers; a record kept without them has only the general sentence.
  if (failure.kind === "budget_exceeded" && failure.params) {
    return t(failure.params.left === failure.params.limit ? "ai.fail.budget_exceeded.needs" : "ai.fail.budget_exceeded.left", failure.params);
  }
  // Nobody pressed Cancel: the request ended because its panel or its project was closed.
  if (failure.kind === "cancelled" && failure.params?.why === "left") return t("ai.fail.cancelled.left");
  // The model did propose something, but only what was left out on purpose.
  if (failure.kind === "empty" && failure.params) return t(failure.params.why === "long" ? "ai.fail.empty.textKept" : "ai.fail.empty.textUnseen", failure.params);
  return t(`ai.fail.${failure.kind}` as MessageKey, failure.params);
}

/** Developer text of the failure for a closed technical disclosure; null when there is none. */
export function aiFailureDetail(failure: AiFailure): string | null {
  const text = (failure.issues ?? []).join(", ") || failure.message;
  return text ? text : null;
}
