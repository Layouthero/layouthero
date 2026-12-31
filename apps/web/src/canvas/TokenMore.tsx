// V5-F05 (0.3.1): what every kind of token has beside its value: a collection, a description and the
// places it may be used. Each change is saved as it is made, one undo step.

import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { scopesOfKind, type Document, type Token, type TokenScope } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { shortList } from "../i18n/shownName.ts";
import { updateTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { tokenUses } from "./allTokens.ts";
import { layersUsing, useWords } from "./variableEdits.ts";
import { SmartSelectionContext } from "./useSmartSelection.ts";

export interface TokenMoreProps {
  document: Document;
  token: Token;
  run: (result: TokenCommandResult, message: string) => boolean;
  onShowLayers: ((ids: string[]) => void) | null;
  pageId: string;
}

export function TokenMore({ document, token, run, onShowLayers, pageId }: TokenMoreProps) {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const id = token.id.value;
  const [description, setDescription] = React.useState(token.description ?? "");
  // An undo or another token changes what is stored under the field.
  React.useEffect(() => setDescription(token.description ?? ""), [id, token.description]);

  const save = (patch: Parameters<typeof updateTokenCommand>[0]["patch"]) => run(updateTokenCommand({ document, id, patch }), t("library.msg.tokenSaved", { name: token.name }));
  const describe = () => {
    if (description !== (token.description ?? "")) save({ description: description === "" ? null : description });
  };
  const scopes = scopesOfKind(token.kind.kind);
  const collections = document.token_collections ?? [];
  const use = tokenUses(document).get(id);
  const smart = React.useContext(SmartSelectionContext);
  const outside = use?.outside ?? new Set<string>();
  const outsideUses = outside.size > 0 ? layersUsing(document, id).filter((use) => outside.has(use.nodeId)) : [];
  const here = outsideUses.filter((use) => use.pageId === pageId).map((use) => use.nodeId);

  const setScope = (scope: TokenScope, on: boolean) => {
    const held = token.scopes ?? [...scopes];
    const next = scopes.filter((name) => (name === scope ? on : held.includes(name)));
    // Every place ticked is the same as no limit; a list of none is not a thing.
    if (next.length === 0) return;
    save({ scopes: next.length === scopes.length ? null : next });
  };

  return (
    <div className="lh-library-form lh-token-more" data-testid="token-more">
      {collections.length > 0 ? (
        <>
          <label htmlFor={`${idPrefix}-collection`}>{t("tokens.list.collection")}</label>
          <select id={`${idPrefix}-collection`} className="lh-inspector-input" value={token.collection?.value ?? ""} onChange={(event) => save({ collection: event.currentTarget.value === "" ? null : { value: event.currentTarget.value } })}>
            <option value="">{t("tokens.list.noCollection")}</option>
            {collections.map((collection) => (
              <option key={collection.id.value} value={collection.id.value}>{collection.name}</option>
            ))}
          </select>
        </>
      ) : null}
      {outsideUses.length > 0 ? (
        <>
          <p className="lh-library-warning" role="status">
            {t("tokens.list.outsideLayers", { layers: shortList(outsideUses.map(useWords)) })}
          </p>
          {here.length > 0 && onShowLayers ? (
            <button type="button" className="lh-inspector-button" onClick={() => onShowLayers(here)}>{t("library.values.showLayers")}</button>
          ) : null}
        </>
      ) : null}
      {smart && use && (use.layers.size > 0 || use.aliases > 0) ? (
        <button type="button" className="lh-inspector-button" onClick={() => smart.selectUsingToken(id)}>{t("select.layers")}</button>
      ) : null}
      <details open={Boolean(token.description || token.scopes) || undefined}>
        <summary>{t(scopes.length > 0 ? "tokens.list.more" : "tokens.list.description")}</summary>
        <label htmlFor={`${idPrefix}-description`}>{t("tokens.list.description")}</label>
        <textarea id={`${idPrefix}-description`} className="lh-inspector-input" rows={3} value={description} onChange={(event) => setDescription(event.currentTarget.value)} onBlur={describe} />
        {scopes.length > 0 ? (
          <Fieldset className="lh-token-scopes">
            <legend>{t("tokens.list.useOnly")}</legend>
            {scopes.map((scope) => (
              <label key={scope} className="lh-library-check">
                <input type="checkbox" checked={!token.scopes || token.scopes.includes(scope)} onChange={(event) => setScope(scope, event.currentTarget.checked)} />
                {t(`tokens.scope.${scope}`)}
              </label>
            ))}
          </Fieldset>
        ) : null}
      </details>
    </div>
  );
}
