// V5-F05 (0.3.2): the "Saved styles" part of the inspector, for one layer and for many.

import * as React from "react";
import { STYLE_FIELD, STYLE_KINDS, type Document, type Node, type Operation, type StyleKind } from "@layouthero/core";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n } from "../i18n/index.ts";
import { canIncludeCorners, chooseStyle, styleFrom } from "./styleEdits.ts";

/** A choice that no style id can be: the layers differ. */
const MIXED = " mixed";

export interface StyleFieldsProps {
  /** The document and the layers as the editor shows them; `stored` is what they keep. */
  document: Document;
  stored: Document;
  nodes: readonly Node[];
  disabled: boolean;
  idPrefix: string;
  /** Applies one step and says `message` when it was taken. */
  apply: (operations: Operation[], message: string) => boolean;
}

export function StyleFields({ document, stored, nodes, disabled, idPrefix, apply }: StyleFieldsProps) {
  const { t } = useI18n();
  const [naming, setNaming] = React.useState<{ kind: StyleKind; name: string; includeCorners: boolean } | null>(null);
  const styles = document.styles ?? [];
  const only = nodes.length === 1 ? nodes[0]! : null;
  const named = nodes.flatMap((node) => STYLE_KINDS.map((kind) => styles.find((style) => style.id.value === node[STYLE_FIELD[kind]])?.name ?? null)).filter((name) => name !== null);

  const choose = (kind: StyleKind, id: string | null) => {
    const { operations, covered } = chooseStyle(stored, nodes.map((node) => node.id.value), kind, id);
    if (operations.length === 0) return;
    const name = styles.find((style) => style.id.value === id)?.name ?? "";
    const said = id === null ? t("styles.taken") : covered > 0 ? t("styles.covers", { name, count: covered }) : t("styles.applied", { name });
    apply(operations, said);
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const name = naming?.name.trim();
    if (!naming || !only || !name) return;
    const style = styleFrom(only, naming.kind, name, { includeCorners: naming.includeCorners });
    if (!style) return;
    const operations: Operation[] = [
      { kind: "CreateStyle", style },
      { kind: "UpdateNode", id: only.id, patch: { [STYLE_FIELD[naming.kind]]: style.id.value } },
    ];
    if (apply(operations, t("styles.saved", { name }))) setNaming(null);
  };

  const row = (kind: StyleKind) => {
    const field = STYLE_FIELD[kind];
    const id = `${idPrefix}-style-${kind}`;
    const values = new Set(nodes.map((node) => node[field] ?? ""));
    const value = values.size > 1 ? MIXED : [...values][0]!;
    const choices = styles.filter((style) => style.kind === kind);
    const savable = only !== null && !only[field] && styleFrom(only, kind, "-") !== null;
    if (choices.length === 0 && !savable && value === "") return null;
    return (
      <React.Fragment key={kind}>
        {choices.length > 0 || value !== "" ? (
          <div className="lh-inspector-row">
            <label htmlFor={id}>{t(`styles.kind.${kind}`)}</label>
            <select
              id={id}
              className="lh-inspector-input"
              data-style-kind={kind}
              value={value}
              disabled={disabled}
              onChange={(event) => choose(kind, event.currentTarget.value || null)}
            >
              {value === MIXED ? <option value={MIXED} disabled>{t("multi.mixed")}</option> : null}
              <option value="">{t("styles.none")}</option>
              {choices.map((style) => (
                <option key={style.id.value} value={style.id.value}>{style.name}</option>
              ))}
            </select>
          </div>
        ) : null}
        {savable ? (
          naming?.kind === kind ? (
            <form className="lh-mode-name" onSubmit={save}>
              {only && canIncludeCorners(only, kind) ? (
                <label className="lh-library-check">
                  <input type="checkbox" checked={naming.includeCorners} onChange={(event) => setNaming({ ...naming, includeCorners: event.currentTarget.checked })} />
                  {t("styles.includeCorners")}
                </label>
              ) : null}
              <input
                className="lh-inspector-input"
                aria-label={t("styles.name")}
                placeholder={t("styles.name")}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the person asked for this field
                autoFocus
                value={naming.name}
                onChange={(event) => { const name = event.currentTarget.value; setNaming((current) => (current ? { ...current, name } : current)); }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  event.stopPropagation();
                  setNaming(null);
                }}
              />
              <button type="submit" className="lh-inspector-button">{t("tokens.modes.save")}</button>
            </form>
          ) : (
            <button type="button" className="lh-inspector-button" data-save-style={kind} disabled={disabled} onClick={() => setNaming({ kind, name: "", includeCorners: only !== null && canIncludeCorners(only, kind) })}>
              {t(`styles.save.${kind}`)}
            </button>
          )
        ) : null}
      </React.Fragment>
    );
  };

  const rows = STYLE_KINDS.map(row).filter((item) => item !== null);
  if (rows.length === 0) return null;
  return (
    <InspectorSection id="styles" title={t("styles.heading")} open={named.length > 0} note={[...new Set(named)].join(", ")}>
      {rows}
    </InspectorSection>
  );
}
