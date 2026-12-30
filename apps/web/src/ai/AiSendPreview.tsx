// What a request will hold, for the screens that send more than one: one line that says who gets it, where that is and how much,
// and the rest (every source, what is left out, the exact text) one press away.
import * as React from "react";
import type { Document } from "@layouthero/core";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { previewOutbound } from "../secrets/outboundGate.ts";
import { SentTokenList } from "./AiRequestPreview.tsx";
import { AiContextSources } from "./AiContextSources.tsx";
import { AiContextNotice, usePreparedAiRequest } from "./AiRequestContext.tsx";
import { nameLookup, subjectName } from "./changeNames.ts";
import { AiOutboundNotice } from "./AiOutboundNotice.tsx";
import type { PreparedAiRequest } from "./aiContext.ts";
import { aiRequestDataClasses, outboundServiceOf } from "./aiPipeline.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

type Profiles = readonly [SavedAiProfile, ...SavedAiProfile[]];

export function AiSentSummary({ profiles, context, document, asked, children, testId = "ai-send-preview" }: { /** All get the same request. */ profiles: Profiles; context: PreparedAiRequest | null; document: Document; /** There is a command already. */ asked: boolean; /** What the screen itself adds to the request. */ children?: React.ReactNode; testId?: string }): React.ReactElement {
  const { t } = useI18n();
  const names = React.useMemo(() => nameLookup([document]), [document]);
  if (!context) return <p className="lh-hint">{t("explore.sent.loading")}</p>;
  const { summary } = context;
  const classesOf = (profile: SavedAiProfile) => aiRequestDataClasses(summary, Boolean(profile.keyRef));
  const gates = profiles.map((profile) => previewOutbound(outboundServiceOf(profile), classesOf(profile)));
  const blocked = gates.some((gate) => !gate.allowed);
  const frameName = (id: string) => subjectName(t, names, id, "frame");
  const outbound = profiles.map((profile) => <AiOutboundNotice key={profile.id} profile={profile} dataClasses={classesOf(profile)} testId={`outbound-${profile.id}`} />);
  return (
    <div className="lh-explore-sent" data-testid={testId}>
      {/* What stops the request is never behind a press. */}
      <AiContextNotice context={context} asked={asked} />
      {blocked ? outbound : null}
      <details className="lh-technical-details">
        <summary data-testid={`${testId}-line`}>
          {t("explore.sent.line", {
            model: profiles.map((profile) => profile.model).join(", "),
            where: [...new Set(gates.map((gate) => t(`ai.dest.${gate.destination}` as MessageKey)))].join(", "),
            frames: summary.frameIds.length,
          })}
        </summary>
        {profiles.map((profile) => (
          <p key={profile.id} className="lh-inspector-hint">{t("ai.provider", { name: profile.name, model: profile.model, endpoint: profile.endpoint })}</p>
        ))}
        <p className="lh-inspector-hint" data-testid={`${testId}-context`}>
          {t("ai.context", {
            nodes: summary.nodeCount,
            texts: summary.textCount,
            tokens: summary.tokenCount,
            private: summary.excludedPrivate.length,
          })}
          {" · "}
          {summary.frameIds.length > 0 ? t("explore.sent.frames", { ids: summary.frameIds.map(frameName).join(", ") }) : t("explore.sent.noFrames")}
        </p>
        {blocked ? null : outbound}
        {children}
        <SentTokenList tokens={summary.tokens} />
        <details className="lh-technical-details">
          <summary>{t("explore.sent.details")}</summary>
          <AiContextSources summary={summary} />
          <pre data-testid={`${testId}-text`}>{context.text}</pre>
        </details>
      </details>
    </div>
  );
}

/** The same line for a request the screen does not build itself. The first of the models stands for all of them. */
export function AiSendPreview({ profiles, command, asked, document, selectionIds, limits }: { profiles: Profiles; command: string; asked: boolean; document: Document; selectionIds: readonly string[]; limits: { answerTokens?: number; contextTokens?: number } }): React.ReactElement {
  const context = usePreparedAiRequest(profiles[0], command, document, selectionIds, limits);
  return <AiSentSummary profiles={profiles} context={context} document={document} asked={asked} />;
}
