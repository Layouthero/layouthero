// P2-B-04: the state of a model profile in words. Saved, chosen and connected are told apart everywhere.
import * as React from "react";
import { DotState } from "../components/DotState.tsx";
import { formatMoment } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { aiConnectionText } from "./aiConnection.ts";
import { profileConnection, useAiProfiles, type SavedAiProfile } from "./aiProfiles.ts";

export function AiConnectionTag({ profile }: { profile: SavedAiProfile }): React.ReactElement {
  const { t } = useI18n();
  const connection = profileConnection(useAiProfiles(), profile.id);
  return <DotState tone={connection === "failed" ? "bad" : connection === "connected" ? "good" : "plain"} data-connection={connection}>{t(`ai.conn.tag.${connection}`)}</DotState>;
}

/** Model, where it answers and, when it has not been reached, that; the rest unfolds. A model on this device needs no address here. */
export function AiTermsSummary({ profile, host, where, local, sends }: { profile: SavedAiProfile; host: string; where: string; local: boolean; sends: string | null }): React.ReactElement {
  const { t, locale } = useI18n();
  const connection = profileConnection(useAiProfiles(), profile.id);
  return (
    <summary data-testid="ai-dock-terms" data-connection={connection}>
      <span className="lh-ai-terms-line">
        <span className="lh-ai-terms-dot" aria-hidden="true" />
        <strong>{profile.model}</strong> · {local ? <span title={host}>{t("ai.dest.here")}</span> : `${host} (${where})`}
        {connection === "connected" ? null : ` · ${t(`ai.conn.tag.${connection}`).toLocaleLowerCase(locale)}`}
        {sends ? <span className="lh-ai-terms-sends">{sends}</span> : null}
      </span>
    </summary>
  );
}

/** What the last test found, after the tag unless that is already shown. `said`: the tag stands beside, so only what it does not say. */
export function AiConnectionState({ profile, testId, tag = true, said = false }: { profile: SavedAiProfile; testId: string; tag?: boolean; said?: boolean }): React.ReactElement | null {
  const { t, locale } = useI18n();
  const test = useAiProfiles().tests?.[profile.id];
  if (said && !test) return null;
  return (
    <p className="lh-inspector-hint" data-testid={testId}>
      {tag ? <><AiConnectionTag profile={profile} />{" "}</> : null}
      {!test ? t("ai.conn.untested") : test.ok ? t(said ? "mcp.testedAt" : "ai.conn.ok", { at: formatMoment(test.at, locale) }) : aiConnectionText(t, test, profile.endpoint)}
    </p>
  );
}

/** "Nothing configured" and "saved, but none chosen" need different steps. */
export function AiNoProviderText(): React.ReactElement {
  const { t } = useI18n();
  const count = useAiProfiles().profiles.length;
  return (
    <>
      <strong>{t(count > 0 ? "ai.noChoice.title" : "ai.noProvider.title")}</strong>
      <p>{count > 0 ? t("ai.noChoice.body", { count }) : t("ai.noProvider.body")}</p>
    </>
  );
}
