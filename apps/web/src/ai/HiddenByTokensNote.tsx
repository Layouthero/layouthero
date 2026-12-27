// V5-F05 (0.3.1): what a proposal writes and a variable keeps from being seen, before the person accepts it.

import { HIDDEN_BY_TOKEN_SHOWN, hiddenByTokens, type Document, type HiddenByToken } from "@layouthero/core";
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
  const hidden = hiddenByTokens(before, after);
  if (hidden.length === 0) return null;
  return (
    <ul className="lh-inspector-status lh-inspector-status--warning" data-testid="hidden-by-tokens">
      {hidden.slice(0, HIDDEN_BY_TOKEN_SHOWN).map((item, index) => (
        <li key={index}>{t("ai.hiddenByToken", { layer: item.layer, field: t(fieldKey(item)), token: item.token })}</li>
      ))}
      {hidden.length > HIDDEN_BY_TOKEN_SHOWN ? <li>{t("ai.hiddenByToken.more", { count: hidden.length - HIDDEN_BY_TOKEN_SHOWN })}</li> : null}
    </ul>
  );
}
