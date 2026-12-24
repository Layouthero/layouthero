// SE06: the consent line "what goes where" is computed by the same gate that blocks the request,
// so the text cannot promise more (or less) than the gate allows.
import * as React from "react";
import type { DataClass } from "@layouthero/secrets";
import { useI18n } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/index.ts";
import { previewOutbound } from "../secrets/outboundGate.ts";
import { outboundServiceOf } from "./aiPipeline.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

/** Before a request exists only the brief and the document context are known. */
export const BASELINE_AI_CLASSES: readonly DataClass[] = ["user-prompt", "document-context"];

/** Where a request of this profile goes, what goes there and whether the gate lets it through. */
export function aiOutbound(profile: SavedAiProfile, dataClasses?: readonly DataClass[]) {
  const classes = [...(dataClasses ?? BASELINE_AI_CLASSES), ...(profile.keyRef && !dataClasses ? (["credentials"] as DataClass[]) : [])];
  let host = profile.endpoint;
  try {
    host = new URL(profile.endpoint).host;
  } catch {
    /* keep the raw text */
  }
  return { classes, host, decision: previewOutbound(outboundServiceOf(profile), classes) };
}

export const AiOutboundNotice: React.FC<{
  profile: SavedAiProfile;
  /** Classes of the real request when known (Explore); otherwise the baseline. */
  dataClasses?: readonly DataClass[];
  testId: string;
}> = ({ profile, dataClasses, testId }) => {
  const { t } = useI18n();
  const { classes, host, decision } = aiOutbound(profile, dataClasses);
  return (
    <p className="lh-inspector-hint" data-testid={testId} data-allowed={decision.allowed ? "true" : "false"}>
      {t("ai.outbound", {
        host,
        where: t(`ai.dest.${decision.destination}` as MessageKey),
        classes: classes.map((entry) => t(`ai.dataClass.${entry}` as MessageKey)).join(", "),
      })}
      {decision.allowed ? null : ` · ${t("ai.outbound.blocked")}`}
    </p>
  );
};
