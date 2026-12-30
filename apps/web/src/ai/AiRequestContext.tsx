// AI03: what the size limit leaves out of the next request, shown before sending.
import * as React from "react";
import { TriangleAlert } from "lucide-react";
import type { Document } from "@layouthero/core";
import { translateNow, useI18n, type MessageKey } from "../i18n/index.ts";
import { prepareAiRequest, type AiContextResult, type OmittedLayer, type PreparedAiRequest } from "./aiContext.ts";
import { useAiMemory } from "./aiMemory.ts";
import { useAiModelSettings } from "./aiModelSettings.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

/** The request as `runAiProposal` would send it now. Null while it is being built. */
export function usePreparedAiRequest(profile: SavedAiProfile, brief: string, document: Document, selectionIds: readonly string[], limits: { answerTokens?: number; contextTokens?: number } = {}): PreparedAiRequest | null {
  const settings = useAiModelSettings(profile);
  const decisions = useAiMemory().decisions.filter((decision) => decision.scope.project_id === document.manifest.project_id.value);
  const scope = JSON.stringify([document.manifest.document_id.value, document.manifest.revision, selectionIds, profile.id, profile.model, profile.api, settings, limits, decisions.map((decision) => decision.id)]);
  const [built, setBuilt] = React.useState<{ scope: string; request: PreparedAiRequest } | null>(null);
  const builtScope = built?.scope;
  React.useEffect(() => {
    let cancelled = false;
    const build = () =>
      void prepareAiRequest({ profile, brief, document, selectionIds, ...limits }).then(
        (request) => {
          if (!cancelled) setBuilt({ scope, request });
        },
        () => undefined,
      );
    // Typing rebuilds after a short pause; another selection or document at once.
    const timer = setTimeout(build, builtScope === scope ? 150 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `scope` captures the document, the selection and the model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, brief]);
  return built?.scope === scope ? built.request : null;
}

const MAX_NAMES = 20;

export function names(entries: readonly (OmittedLayer | string)[], most = MAX_NAMES): string {
  const list = entries.slice(0, most).map((entry) => (typeof entry === "string" ? entry : entry.name).trim() || translateNow("ai.subject.unnamed"));
  return entries.length > most ? `${list.join(", ")}, … (+${entries.length - most})` : list.join(", ");
}

/**
 * Nothing when everything fits. Otherwise that nothing can be sent, or one sentence: how much does not fit and what to do.
 * The names are one press away. Before there is a command there is nothing to decide, so nothing is said.
 */
export function AiContextNotice({ context, asked }: { context: Pick<AiContextResult, "summary" | "tooLarge"> | null; asked: boolean }): React.ReactElement | null {
  const { t, tCount } = useI18n();
  if (!context) return null;
  if (context.tooLarge) {
    return (
      <p role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="ai-context-too-large">
        {t("ai.fail.context_too_large", context.tooLarge)}
      </p>
    );
  }
  const { omissions, budget } = context.summary;
  const rows = [
    ["layersOmitted", omissions.layersOmitted],
    ["layersShortened", omissions.layersShortened],
    ["textsOmitted", omissions.textsOmitted],
    ["textsShortened", omissions.textsShortened],
    ["tokensOmitted", omissions.tokensOmitted],
  ] as const;
  const shown = rows.filter(([, entries]) => entries.length > 0);
  if (shown.length === 0 || !asked) return null;
  // One layer can be short of its text and of its look: it counts once. A long text loses its end whatever else is sent.
  const crowded = new Set([omissions.layersOmitted, omissions.layersShortened, omissions.textsOmitted].flat().map((entry) => entry.id)).size;
  const limited = crowded + omissions.tokensOmitted.length > 0;
  const what = crowded > 0 ? tCount("ai.omitted.layers", crowded) : limited ? tCount("ai.omitted.tokens", omissions.tokensOmitted.length) : tCount("ai.omitted.longTexts", omissions.textsShortened.length);
  const advice = !limited ? null : t(context.summary.frameIds.length > 1 ? "ai.omitted.fewerFrames" : "ai.omitted.raiseLimit");
  return (
    <div role="status" data-testid="ai-context-omitted">
      <details className="lh-context-omitted">
        <summary><TriangleAlert size={14} aria-hidden="true" /> <span>{advice ? `${what} ${advice}` : what}</span></summary>
        {limited ? <p>{t(budget.ownLimit ? "ai.omitted.ownLimit" : "ai.omitted.appLimit", { limit: budget.limit - budget.answerReserve })}</p> : null}
        <ul>
          {shown.map(([kind, entries]) => (
            <li key={kind} data-omitted={kind}>
              {t(`ai.omitted.${kind}` as MessageKey, { count: entries.length, names: names(entries) })}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
