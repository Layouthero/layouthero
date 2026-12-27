// V5-F05: one form for the tokens whose value is a plain thing: a number, a text, on or off, and (0.3.1)
// a typeface, a weight, the case of letters and the shadows of a layer. The list of tokens opens it.

import * as React from "react";
import { TOKEN_TEXT_CASES, wouldCreateAliasCycle, type Document, type Token, type TokenModes } from "@layouthero/core";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { ShadowList, newShadowDraft, shadowDrafts, shadowValue, type ShadowDraft } from "./ShadowList.tsx";
import { createTokenCommand, updateTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { layersUsing } from "./variableEdits.ts";

export type ValueKind = "number" | "text" | "boolean" | "font_family" | "font_weight" | "text_case" | "shadow";
const KINDS: readonly ValueKind[] = ["number", "text", "boolean", "font_family", "font_weight", "text_case", "shadow"];
export const isValueKind = (kind: Token["kind"]["kind"]): kind is ValueKind => (KINDS as readonly string[]).includes(kind);

interface Draft {
  kind: ValueKind;
  name: string;
  alias: string;
  light: string;
  hasDark: boolean;
  dark: string;
  shadows: ShadowDraft[];
  darkShadows: ShadowDraft[];
}

const WEIGHTS = ["100", "200", "300", "400", "500", "600", "700", "800", "900"];

export interface ValueLibraryProps {
  document: Document;
  /** The token whose form is open; the panel keeps it, as for the other kinds. */
  editId: string | null;
  onEditId: (id: string | null) => void;
  run: (result: TokenCommandResult, message: string) => boolean;
  report: (text: string, isError: boolean) => void;
  onDelete: (tokenId: string) => void;
  /** Selects layers of the open page; absent when the canvas cannot be reached. */
  onShowLayers: ((ids: string[]) => void) | null;
  pageId: string;
  /** Puts the form where the panel puts its forms; "button" leaves only the way to a new token. */
  editor: (editing: string | null, titles: { edit: string; fresh: string }, onNew: () => void, form: React.ReactNode, part: "both" | "button") => React.ReactNode;
  onOpen: () => void;
  /** False while the form of another kind of token is shown in this place. */
  active: boolean;
  onNew: () => void;
  /** What was said about saving, to stand under the form. */
  status: React.ReactNode;
  /** The list above the form; it opens a token of these kinds with `load`. */
  children: (load: (token: Token) => void) => React.ReactNode;
}

export function ValueLibrary(props: ValueLibraryProps) {
  const { document, editId, onEditId, run, report, pageId } = props;
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  /** The layers a refusal points to. */
  const [blocked, setBlocked] = React.useState<readonly string[]>([]);
  const fresh = (): Draft => ({ kind: "number", name: "", alias: "", light: "", hasDark: false, dark: "", shadows: [], darkShadows: [] });
  const [draft, setDraft] = React.useState<Draft>(fresh);
  const change = (patch: Partial<Draft>) => {
    setBlocked([]);
    setDraft((before) => ({ ...before, ...patch }));
  };

  /** A value as it stands in the form. */
  const written = (kind: ValueKind, value: unknown): string => {
    if (kind === "number") return typeof value === "number" ? formatLocaleNumber(value, locale) : "";
    if (kind === "boolean") return value === true ? "on" : "";
    if (kind === "font_weight") return typeof value === "number" ? String(value) : "";
    return typeof value === "string" ? value : "";
  };
  /** A new token starts from a value that can be saved as it is, where there is an obvious one. */
  const start = (kind: ValueKind): Partial<Draft> => {
    const light = kind === "font_weight" ? "400" : kind === "text_case" ? "upper" : "";
    return { kind, alias: "", light, dark: light, hasDark: false, shadows: kind === "shadow" ? [newShadowDraft()] : [], darkShadows: [] };
  };
  const load = (token: Token) => {
    const kind = token.kind.kind as ValueKind;
    const own = token.modes?.light ?? token.value;
    const dark = token.modes?.dark ?? own;
    onEditId(token.id.value);
    setBlocked([]);
    setDraft({
      kind,
      name: token.name,
      alias: token.alias?.value ?? "",
      light: written(kind, own),
      hasDark: token.modes?.dark != null,
      dark: written(kind, dark),
      shadows: kind === "shadow" ? shadowDrafts(own, locale) : [],
      darkShadows: kind === "shadow" ? shadowDrafts(dark, locale) : [],
    });
    props.onOpen();
  };
  const reset = () => {
    onEditId(null);
    setBlocked([]);
    setDraft(fresh());
  };
  // A token that was removed or undone leaves no form of its own behind; neither does one that gave
  // its place to the form of another kind.
  React.useEffect(() => {
    if (editId && (!props.active || !document.tokens.some((token) => token.id.value === editId))) reset();
  });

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
    const value = (text: string, shadows: readonly ShadowDraft[]): unknown => {
      if (draft.kind === "shadow") return shadowValue(shadows, locale);
      if (draft.kind === "number") return numberDraft(text, locale);
      if (draft.kind === "font_weight") return Number(text);
      return draft.kind === "boolean" ? text === "on" : text;
    };
    const given = alias ? [] : [value(draft.light, draft.shadows), ...(draft.hasDark ? [value(draft.dark, draft.darkShadows)] : [])];
    if (given.some((item) => item === null || (typeof item === "number" && !Number.isFinite(item)))) {
      report(t("library.values.notANumber"), true);
      return;
    }
    // A token that takes its value from another keeps a plain one of its own kind.
    const placeholder: Record<ValueKind, unknown> = { number: 0, text: "", boolean: false, font_family: "Inter", font_weight: 400, text_case: "none", shadow: [] };
    const stored = alias ? placeholder[draft.kind] : given[0];
    const modes: TokenModes | null = !alias && draft.hasDark ? { light: stored, dark: given[1] } : null;
    const saved = t("library.msg.tokenSaved", { name: draft.name });
    if (editId) {
      run(updateTokenCommand({ document, id: editId, patch: { name: draft.name, value: stored, alias, modes } }), saved);
      return;
    }
    const built = createTokenCommand({ document, name: draft.name, kind: draft.kind, value: stored, alias, modes });
    if (run(built, saved) && built.ok && built.tokenId) onEditId(built.tokenId);
  };

  const tokens = document.tokens.filter((token) => isValueKind(token.kind.kind));
  const families = [...new Set(["Inter", ...(document.fonts ?? []).map((font) => font.family)])];

  const field = (id: string, label: string, text: string, onText: (next: string) => void, shadows: readonly ShadowDraft[], onShadows: (next: ShadowDraft[]) => void) => {
    if (draft.kind === "shadow") return <ShadowList id={id} legend={label} shadows={shadows} onChange={onShadows} />;
    if (draft.kind === "font_weight" || draft.kind === "text_case") {
      const options = draft.kind === "text_case" ? TOKEN_TEXT_CASES : WEIGHTS.includes(text) ? WEIGHTS : [...WEIGHTS, text];
      return (
        <>
          <label htmlFor={id}>{label}</label>
          <select id={id} className="lh-inspector-input" value={text} onChange={(event) => onText(event.currentTarget.value)}>
            {options.map((option) => (
              <option key={option} value={option}>
                {draft.kind === "text_case" ? t(`textStyle.case.${option}` as MessageKey) : option}
              </option>
            ))}
          </select>
        </>
      );
    }
    if (draft.kind === "font_family") {
      return (
        <>
          <label htmlFor={id}>{label}</label>
          <input id={id} className="lh-inspector-input" list={`${idPrefix}-families`} value={text} onChange={(event) => onText(event.currentTarget.value)} />
          <datalist id={`${idPrefix}-families`}>
            {families.map((family) => (
              <option key={family} value={family} />
            ))}
          </datalist>
        </>
      );
    }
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
        onChange={(event) => change(start(event.currentTarget.value as ValueKind))}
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
          {field(`${idPrefix}-light`, t(draft.kind === "boolean" ? "library.values.isOn" : "library.values.value"), draft.light, (light) => change({ light }), draft.shadows, (shadows) => change({ shadows }))}
          <label className="lh-library-check" htmlFor={`${idPrefix}-has-dark`}>
            <input
              id={`${idPrefix}-has-dark`}
              type="checkbox"
              checked={draft.hasDark}
              onChange={(event) => change({ hasDark: event.currentTarget.checked, dark: draft.light, darkShadows: draft.shadows.map((shadow) => ({ ...shadow })) })}
            />
            {t("library.values.hasDark")}
          </label>
          {draft.hasDark
            ? field(`${idPrefix}-dark`, t(draft.kind === "boolean" ? "library.values.onInDark" : "library.values.dark"), draft.dark, (dark) => change({ dark }), draft.darkShadows, (darkShadows) => change({ darkShadows }))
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
    <>
      {props.children(load)}
      {props.editor(
        editId,
        { edit: t("library.values.edit"), fresh: t("library.values.new") },
        () => {
          reset();
          props.onNew();
        },
        form,
        props.active ? "both" : "button",
      )}
    </>
  );
}
