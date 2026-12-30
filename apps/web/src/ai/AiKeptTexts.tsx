import { translateNow, useI18n } from "../i18n/index.ts";
import type { KeptText } from "./aiTextGuard.ts";

const key = ({ reason }: KeptText) => (reason === "long" ? ("ai.textKept" as const) : ("ai.textUnseen" as const));

/** The same notes as one line of text, for a record that keeps only a summary. */
export const keptTextsNote = (texts: readonly KeptText[]): string => texts.map((entry) => translateNow(key(entry), { name: entry.name.trim() || translateNow("ai.subject.unnamed") })).join(" ");

/** Names each text whose new words were left out of the proposal, because the model was not shown it whole. */
export function AiKeptTexts({ texts }: { texts: readonly KeptText[] }) {
  const { t } = useI18n();
  return texts.map((entry, index) => (
    <p key={index} role="status" className="lh-inspector-status lh-inspector-status--warning" data-testid="ai-kept-text">
      {t(key(entry), { name: entry.name.trim() || t("ai.subject.unnamed") })}
    </p>
  ));
}
