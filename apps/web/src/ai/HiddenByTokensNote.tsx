// V5-F05 (0.3.1): what a proposal writes and a variable or a saved style keeps from being seen, before the person
// accepts it.

import { HIDDEN_BY_TOKEN_SHOWN, hiddenByStyles, hiddenByTokens, type Document, type HiddenByToken } from "@layouthero/core";
import { useI18n, type MessageKey } from "../i18n/index.ts";

function fieldKey({ detach }: HiddenByToken): MessageKey {
  if (detach.kind === "BindItemToken") {
    if (detach.property === "width") return "tokens.scope.stroke_width";
    return detach.list === "fills" ? "tokens.scope.fill" : detach.list === "strokes" ? "tokens.scope.stroke" : "tokens.scope.shadow";
  }
  return `inspector.variables.field.${detach.kind === "BindToken" ? detach.property : "fill"}` as MessageKey;
}

export function HiddenByTokensNote({ before, after }: { before: Document; after: Document }) {
  const { t } = useI18n();
  const lines = [
    ...hiddenByTokens(before, after).map((item) => t("ai.hiddenByToken", { layer: item.layer.trim() || t("ai.subject.unnamedLayer"), field: t(fieldKey(item)), token: item.token })),
    ...hiddenByStyles(before, after).map((item) => t("ai.hiddenByStyle", { layer: item.layer.trim() || t("ai.subject.unnamedLayer"), style: item.style.trim() || t("ai.subject.unnamed") })),
  ];
  // Several fields under one style read as one sentence.
  const said = [...new Set(lines)];
  if (said.length === 0) return null;
  return (
    <ul className="lh-inspector-status lh-inspector-status--warning" data-testid="hidden-by-tokens">
      {said.slice(0, HIDDEN_BY_TOKEN_SHOWN).map((line) => (
        <li key={line}>{line}</li>
      ))}
      {said.length > HIDDEN_BY_TOKEN_SHOWN ? <li>{t("ai.hiddenByToken.more", { count: said.length - HIDDEN_BY_TOKEN_SHOWN })}</li> : null}
    </ul>
  );
}
