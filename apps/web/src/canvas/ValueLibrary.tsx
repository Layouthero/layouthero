// V5-F05: the number, text and on/off tokens of the library: a search, the three kinds, groups by name,
// and one form for all of them.

import * as React from "react";
import { resolveToken, wouldCreateAliasCycle, type ArtworkTheme, type Document, type Token, type TokenModes } from "@layouthero/core";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";
import { TokenRow } from "./TokenRow.tsx";
import { createTokenCommand, updateTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { groupOfName, groupTokens, layersUsing, searchTokens } from "./variableEdits.ts";

export type ValueKind = "number" | "text" | "boolean";
const KINDS: readonly ValueKind[] = ["number", "text", "boolean"];
export const isValueKind = (kind: Token["kind"]["kind"]): kind is ValueKind => (KINDS as readonly string[]).includes(kind);

interface Draft {
  kind: ValueKind;
  name: string;
  alias: string;
  light: string;
  hasDark: boolean;
  dark: string;
}

export interface ValueLibraryProps {
  document: Document;
  theme: ArtworkTheme;
  panelId: string;
  labelledById: string;
  /** The token whose form is open; the panel keeps it, as for the other kinds. */
  editId: string | null;
  onEditId: (id: string | null) => void;
  run: (result: TokenCommandResult, message: string) => boolean;
  report: (text: string, isError: boolean) => void;
  onDelete: (tokenId: string) => void;
  /** Selects layers of the open page; absent when the canvas cannot be reached. */
  onShowLayers: ((ids: string[]) => void) | null;
  pageId: string;
  /** Puts the form where the panel puts its forms. */
  editor: (editing: string | null, titles: { edit: string; fresh: string }, onNew: () => void, form: React.ReactNode) => React.ReactNode;
  onOpen: () => void;
  /** What was said about saving, to stand under the form. */
  status: React.ReactNode;
}

export function ValueLibrary(props: ValueLibraryProps) {
  const { document, theme, editId, onEditId, run, report, pageId } = props;
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  const [query, setQuery] = React.useState("");
  /** The layers a refusal points to. */
  const [blocked, setBlocked] = React.useState<readonly string[]>([]);
  const fresh = (): Draft => ({ kind: "number", name: "", alias: "", light: "", hasDark: false, dark: "" });
  const [draft, setDraft] = React.useState<Draft>(fresh);
  const change = (patch: Partial<Draft>) => {
    setBlocked([]);
    setDraft((before) => ({ ...before, ...patch }));
  };

  /** A value as it stands in the form. */
  const written = (kind: ValueKind, value: unknown): string => {
    if (kind === "number") return typeof value === "number" ? formatLocaleNumber(value, locale) : "";
    if (kind === "boolean") return value === true ? "on" : "";
    return typeof value === "string" ? value : "";
  };
  const load = (token: Token) => {
    const kind = token.kind.kind as ValueKind;
    const own = token.modes?.light ?? token.value;
    onEditId(token.id.value);
    setBlocked([]);
    setDraft({
      kind,
      name: token.name,
      alias: token.alias?.value ?? "",
      light: written(kind, own),
      hasDark: token.modes?.dark != null,
      dark: written(kind, token.modes?.dark ?? own),
    });
    props.onOpen();
  };
  const reset = () => {
    onEditId(null);
    setBlocked([]);
    setDraft(fresh());
  };
  // A token that was removed or undone leaves no form of its own behind.
  React.useEffect(() => {
    if (editId && !document.tokens.some((token) => token.id.value === editId)) reset();
  });

  /** The value in the theme of the artwork, as a row says it. */
  const shown = (token: Token): string => {
    const resolved = resolveToken(document.tokens, token.id, theme);
    if (!resolved.ok) return t("library.noValue");
    const typed = resolved.value.typed;
    if (typed.kind === "number") return formatLocaleNumber(typed.value, locale);
    if (typed.kind === "boolean") return t(typed.value ? "tokens.value.on" : "tokens.value.off");
    return typed.kind === "text" ? `“${typed.value}”` : t("library.noValue");
  };

  const layersOf = (id: string) => layersUsing(document, id);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const alias = draft.alias ? { value: draft.alias } : null;
    if (alias && editId && wouldCreateAliasCycle(document.tokens, { value: editId }, alias)) {
      const layers = layersOf(editId);
      setBlocked(layers.filter((layer) => layer.pageId === pageId).map((layer) => layer.nodeId));
      report(t("library.values.cycle", { name: draft.name, layers: layers.map((layer) => layer.label).join(", ") || t("library.values.noLayers") }), true);
      return;
    }
    const value = (text: string): unknown => (draft.kind === "number" ? numberDraft(text, locale) : draft.kind === "boolean" ? text === "on" : text);
    if (!alias && draft.kind === "number" && [draft.light, ...(draft.hasDark ? [draft.dark] : [])].some((text) => !Number.isFinite(value(text) as number))) {
      report(t("library.values.notANumber"), true);
      return;
    }
    const stored = alias ? value(draft.kind === "number" ? "0" : "") : value(draft.light);
    const modes: TokenModes | null = !alias && draft.hasDark ? { light: stored, dark: value(draft.dark) } : null;
    const saved = t("library.msg.tokenSaved", { name: draft.name });
    if (editId) {
      run(updateTokenCommand({ document, id: editId, patch: { name: draft.name, value: stored, alias, modes } }), saved);
      return;
    }
    const built = createTokenCommand({ document, name: draft.name, kind: draft.kind, value: stored, alias, modes });
    if (run(built, saved) && built.ok && built.tokenId) onEditId(built.tokenId);
  };

  const tokens = document.tokens.filter((token) => isValueKind(token.kind.kind));
  const found = searchTokens(tokens, query);

  const field = (id: string, label: string, text: string, onText: (next: string) => void) => {
    if (draft.kind === "boolean") {
      return (
        <label className="lh-library-check" htmlFor={id}>
          <input id={id} type="checkbox" checked={text === "on"} onChange={(event) => onText(event.currentTarget.checked ? "on" : "")} />
          {label}
        </label>
      );
    }
    return (
      <>
        <label htmlFor={id}>{label}</label>
        {draft.kind === "number" ? (
          <LocaleNumberInput id={id} value={text} onChange={onText} />
        ) : (
          <textarea id={id} className="lh-inspector-input" rows={2} value={text} onChange={(event) => onText(event.currentTarget.value)} />
        )}
      </>
    );
  };

  const form = (
    <form className="lh-library-form" onSubmit={submit}>
      <label htmlFor={`${idPrefix}-kind`}>{t("library.metric.kind")}</label>
      <select
        id={`${idPrefix}-kind`}
        className="lh-inspector-input"
        disabled={Boolean(editId)}
        value={draft.kind}
        onChange={(event) => change({ kind: event.currentTarget.value as ValueKind, alias: "", light: "", dark: "", hasDark: false })}
      >
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`library.values.${kind}`)}
          </option>
        ))}
      </select>
      <label htmlFor={`${idPrefix}-name`}>{t("library.metric.name")}</label>
      <input id={`${idPrefix}-name`} className="lh-inspector-input" value={draft.name} onChange={(event) => change({ name: event.currentTarget.value })} />
      <p className="lh-inspector-hint">{t("library.values.groupHint")}</p>
      <label htmlFor={`${idPrefix}-alias`}>{t("library.metric.alias")}</label>
      <select id={`${idPrefix}-alias`} className="lh-inspector-input" value={draft.alias} onChange={(event) => change({ alias: event.currentTarget.value })}>
        <option value="">{t("library.noAlias")}</option>
        {tokens
          .filter((token) => token.kind.kind === draft.kind && token.id.value !== editId)
          .map((token) => (
            <option key={token.id.value} value={token.id.value}>
              {token.name}
            </option>
          ))}
      </select>
      {!draft.alias ? (
        <>
          {field(`${idPrefix}-light`, t(draft.kind === "boolean" ? "library.values.isOn" : "library.values.value"), draft.light, (light) => change({ light }))}
          <label className="lh-library-check" htmlFor={`${idPrefix}-has-dark`}>
            <input
              id={`${idPrefix}-has-dark`}
              type="checkbox"
              checked={draft.hasDark}
              onChange={(event) => change({ hasDark: event.currentTarget.checked, dark: draft.light })}
            />
            {t("library.values.hasDark")}
          </label>
          {draft.hasDark
            ? field(`${idPrefix}-dark`, t(draft.kind === "boolean" ? "library.values.onInDark" : "library.values.dark"), draft.dark, (dark) => change({ dark }))
            : null}
        </>
      ) : null}
      <div className="lh-inspector-actions">
        <button type="submit" className="lh-inspector-button lh-inspector-button--primary">
          {t(editId ? "library.values.save" : "library.values.create")}
        </button>
        {editId ? (
          <button type="button" className="lh-inspector-button" onClick={reset}>
            {t("library.new")}
          </button>
        ) : null}
      </div>
      {props.status}
      {blocked.length > 0 && props.onShowLayers ? (
        <button type="button" className="lh-inspector-button" onClick={() => props.onShowLayers?.([...blocked])}>
          {t("library.values.showLayers")}
        </button>
      ) : null}
      {editId ? (
        <div className="lh-library-delete">
          <button type="button" className="lh-inspector-button lh-inspector-button--danger" onClick={() => props.onDelete(editId)}>
            {t("sections.delete")}
          </button>
        </div>
      ) : null}
    </form>
  );

  return (
    <div id={props.panelId} className="lh-library-section" role="region" aria-labelledby={props.labelledById}>
      {tokens.length > 0 ? (
        <input
          type="search"
          className="lh-inspector-input"
          aria-label={t("library.values.search")}
          placeholder={t("library.values.search")}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      ) : (
        <p className="lh-inspector-hint">{t("library.values.about")}</p>
      )}
      {tokens.length > 0 && found.length === 0 ? <p className="lh-inspector-hint">{t("library.values.noMatch")}</p> : null}
      {KINDS.map((kind) => {
        const ofKind = found.filter((token) => token.kind.kind === kind);
        if (ofKind.length === 0) return null;
        return (
          <section key={kind} data-token-kind={kind}>
            <h3>{t(`library.values.${kind}`)}</h3>
            {groupTokens(ofKind).map(({ group, tokens: inGroup }) => (
              <React.Fragment key={group}>
                {group ? <h4 className="lh-library-group">{group}</h4> : null}
                <ul className="lh-library-list">
                  {inGroup.map((token) => (
                    <TokenRow
                      key={token.id.value}
                      name={token.name}
                      group={groupOfName(token.name)}
                      value={shown(token)}
                      uses={t("library.refs", { count: layersOf(token.id.value).length })}
                      active={editId === token.id.value}
                      onOpen={() => load(token)}
                    />
                  ))}
                </ul>
              </React.Fragment>
            ))}
          </section>
        );
      })}
      {props.editor(editId, { edit: t("library.values.edit"), fresh: t("library.values.new") }, reset, form)}
    </div>
  );
}
