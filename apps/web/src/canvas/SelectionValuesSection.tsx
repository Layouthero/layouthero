import * as React from "react";
import { useSaid } from "../components/saidAt.ts";
import {
  MAX_COORDINATE,
  allFamilies,
  familyFaces,
  parseId,
  replaceValue,
  selectionValues,
  type ApplyResult,
  type CommandResult,
  type Document,
  type PreviewResult,
  type ReplaceTarget,
  type SelectionValueRow,
  type Token,
  type ValueKind,
  type ValueUse,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { hexOf } from "../components/colour.ts";
import { ColourField, ColourSourceContext } from "../components/ColourField.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { refusalText } from "./selectionValuesRefusals.ts";
import { selectionBlock } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";

/** The order the groups stand in: the order of the core, kind by kind. */
export const VALUE_KIND_ORDER: readonly ValueKind[] = ["color", "font", "text_size", "corner", "gap", "padding", "order"];

const KIND_HEADING: Record<ValueKind, MessageKey> = {
  color: "selectionValues.kind.color",
  font: "selectionValues.kind.font",
  text_size: "selectionValues.kind.text_size",
  corner: "selectionValues.kind.corner",
  gap: "selectionValues.kind.gap",
  padding: "selectionValues.kind.padding",
  order: "selectionValues.kind.order",
};

/** The value in words, as a row shows it before any editor is opened. */
export function valueLabel(row: SelectionValueRow): string {
  const value = row.value as never;
  switch (row.kind) {
    case "color":
      return hexOf(value as { r: number; g: number; b: number; a: number });
    case "font": {
      const face = value as { family: string; weight: number; italic?: boolean };
      return `${face.family} ${face.weight}`;
    }
    case "text_size":
    case "gap":
      return String(value as number);
    case "corner":
    case "padding": {
      const four = value as number | readonly number[];
      return Array.isArray(four) ? four.join(" · ") : String(four);
    }
    default:
      return String(value);
  }
}

/** The font in words: the face's name, not only its weight number. */
export function fontLabel(row: SelectionValueRow, document: Document): string {
  const face = row.value as { family: string; weight: number; italic?: boolean };
  const named = familyFaces(face.family, document.fonts).find((item) => item.weight === face.weight);
  const base = named ? `${face.family} ${named.style}` : `${face.family} ${face.weight}`;
  return face.italic && !base.includes("Italic") ? `${base} Italic` : base;
}

/** The command can open an inspector that has not mounted yet. The visible section claims the request. */
export const SelectionValuesRequestContext = React.createContext<{ handled: boolean } | null>(null);

export interface SelectionValuesSectionProps {
  document: Document;
  pageId: string;
  selection: readonly string[];
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: ((batch: CanvasBatch) => CommandResult<PreviewResult>) | undefined;
  onSelectionChange?: ((ids: string[]) => void) | undefined;
  onStatus?: ((message: string) => void) | undefined;
}

/** The layers of a row, each once, in the order of its places, and only ones that may be selected. */
function selectableLayers(page: Document["manifest"]["pages"][number] | undefined, row: SelectionValueRow): string[] {
  if (!page) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const use of row.uses) {
    if (seen.has(use.layer) || !selectionBlock(page, use.layer).ok) continue;
    seen.add(use.layer);
    ids.push(use.layer);
  }
  return ids;
}

const rowKey = (row: SelectionValueRow): string => `${row.kind}:${JSON.stringify(row.value)}`;



/** The kinds of variables a row of this kind can take, as `replaceValue` decides them. */
function tokenKindsFor(row: SelectionValueRow): readonly Token["kind"]["kind"][] {
  if (row.kind === "color") {
    return row.uses.length > 0 && row.uses.every((use) => use.binding === "shadow") ? ["shadow"] : ["color"];
  }
  if (row.kind === "font") return ["typography", "font_family", "font_weight", "text"];
  return ["number", "spacing", "radius"];
}

/** The variables of the right kind, in the order of the document. */
function variablesFor(row: SelectionValueRow, document: Document): Token[] {
  const kinds = tokenKindsFor(row);
  return document.tokens.filter((token) => kinds.includes(token.kind.kind));
}

/** A family and a weight, applied together: one change, one undo step. */
const FontValueEditor: React.FC<{
  document: Document;
  initial: { family: string; weight: number; italic: boolean };
  onApply: (face: { family: string; weight: number; italic: boolean }) => boolean;
}> = ({ document, initial, onApply }) => {
  const { t } = useI18n();
  const [pending, setPending] = useStateOf(JSON.stringify(initial), initial);
  const weights = familyFaces(pending.family, document.fonts);
  const apply = (next: typeof initial) => {
    setPending(next);
    onApply(next);
  };
  return (
    <div className="lh-selection-values-editor-fields">
      <select
        className="lh-inspector-input"
        aria-label={t("inspector.fontFamily")}
        value={pending.family}
        onChange={(event) => apply({ ...pending, family: event.currentTarget.value, weight: familyFaces(event.currentTarget.value, document.fonts)[0]?.weight ?? pending.weight })}
      >
        {allFamilies(document.fonts).map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <select
        className="lh-inspector-input"
        aria-label={t("inspector.fontWeight")}
        value={String(pending.weight)}
        onChange={(event) => apply({ ...pending, weight: Number(event.currentTarget.value) })}
      >
        {weights.some((face) => face.weight === pending.weight) ? null : <option value={pending.weight}>{pending.weight}</option>}
        {weights.map((face) => (
          <option key={face.id} value={face.weight}>
            {face.style}
          </option>
        ))}
      </select>
    </div>
  );
};

const SIDE_KEYS_CORNER: readonly MessageKey[] = ["surface.corners.tl", "surface.corners.tr", "surface.corners.br", "surface.corners.bl"];
const SIDE_KEYS_PADDING: readonly MessageKey[] = ["inspector.padTop", "inspector.padRight", "inspector.padBottom", "inspector.padLeft"];

/** The editor a kind has elsewhere in the inspector, in the row itself. */
const ValueEditor: React.FC<{
  row: SelectionValueRow;
  document: Document;
  idPrefix: string;
  onApply: (target: ReplaceTarget) => boolean;
}> = ({ row, document, idPrefix, onApply }) => {
  const { t, tCount } = useI18n();
  const variables = variablesFor(row, document);
  const [choseVariable, setChoseVariable] = React.useState(false);
  // What is lost, from the row as read, not from a result: a variable by places, a style by layers.
  const loss = row.source && !choseVariable ? (row.source.kind === "token"
    ? t("selectionValues.lossToken", { count: tCount("selectionValues.places", row.uses.length), name: row.source.name })
    : t("selectionValues.lossStyle", { count: tCount("selectionValues.lossLayers", new Set(row.uses.map((use) => use.layer)).size), name: row.source.name })) : null;
  const numberId = `${idPrefix}-edit-${row.kind}`;
  const editor = (() => {
    switch (row.kind) {
      case "color":
        return (
          <ColourSourceContext.Provider value={document}>
            <ColourField
              id={numberId}
              ariaLabel={t("selectionValues.editColor")}
              name={hexOf(row.value as { r: number; g: number; b: number; a: number })}
              value={row.value as { r: number; g: number; b: number; a: number }}
              alphaInCode
              onChange={(colour) => onApply({ kind: "value", value: colour })}
            />
          </ColourSourceContext.Provider>
        );
      case "font":
        return (
          <FontValueEditor
            document={document}
            initial={row.value as { family: string; weight: number; italic: boolean }}
            onApply={(face) => onApply({ kind: "value", value: face })}
          />
        );
      case "text_size":
      case "gap":
        return (
          <NumberField
            id={numberId}
            ariaLabel={t(row.kind === "text_size" ? "inspector.fontSize" : "inspector.gap")}
            value={row.value as number}
            min={row.kind === "text_size" ? 1 : 0}
            max={MAX_COORDINATE}
            onCommit={(value) => onApply({ kind: "value", value })}
          />
        );
      case "corner":
      case "padding": {
        const four = row.value as number | readonly number[];
        if (typeof four === "number") {
          return (
            <NumberField
              id={numberId}
              ariaLabel={t(row.kind === "corner" ? "inspector.radius" : "inspector.padding")}
              value={four}
              min={0}
              max={MAX_COORDINATE}
              onCommit={(value) => onApply({ kind: "value", value })}
            />
          );
        }
        const sideKeys = row.kind === "corner" ? SIDE_KEYS_CORNER : SIDE_KEYS_PADDING;
        return (
          <div className="lh-selection-values-editor-fields lh-selection-values-editor-fields--four">
            {four.map((side, index) => (
              <NumberField
                key={sideKeys[index]}
                id={`${numberId}-${index}`}
                ariaLabel={t(sideKeys[index]!)}
                value={side}
                min={0}
                max={MAX_COORDINATE}
                onCommit={(value) => {
                  const next = [...four] as [number, number, number, number];
                  next[index] = value;
                  return onApply({ kind: "value", value: next });
                }}
              />
            ))}
          </div>
        );
      }
    }
  })();
  return (
    <div className="lh-selection-values-editor" data-editor={row.kind} role="group" aria-label={valueLabel(row)}>
      {loss ? <p className="lh-selection-values-loss">{loss}</p> : null}
      {editor}
      {variables.length > 0 ? (
        <label className="lh-selection-values-variable">
          <span className="lh-sr-only">{t("selectionValues.useVariable")}</span>
          <select
            className="lh-inspector-input"
            aria-label={t("selectionValues.useVariable")}
            value=""
            onChange={(event) => {
              if (event.currentTarget.value) {
                setChoseVariable(true);
                onApply({ kind: "token", token_id: event.currentTarget.value });
              }
            }}
          >
            <option value="">{t("selectionValues.useVariable")}</option>
            {variables.map((token) => (
              <option key={token.id.value} value={token.id.value}>
                {token.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
};

/**
 * The selection-values section: every value seen in the chosen layers and everything inside them, grouped by
 * kind. The values are read only while the part is open, in one `useMemo` on the document, the page
 * and the selection, so moving a layer does not read them for each frame.
 */
export const SelectionValuesSection: React.FC<SelectionValuesSectionProps> = ({ document, pageId, selection, sceneNodes, onCommand, onPreview, onSelectionChange, onStatus }) => {
  const { t, tCount } = useI18n();
  const idPrefix = React.useId();
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const asShown = page && shownPage(document, page, sceneNodes);
  const selectionKey = `${pageId}|${[...new Set(selection)].join("|")}`;
  const uniqueIds = React.useMemo(() => [...new Set(selection)], [selection]);
  const request = React.useContext(SelectionValuesRequestContext);
  const [requestedSelection, setRequestedSelection] = React.useState<string | null>(null);
  const [openRequest, setOpenRequest] = React.useState(0);

  // One layer with nothing inside has no values to list: its own fields stand in the panel already.
  // A text with parts in other styles is the exception, for the fields show one value of several.
  const candidate = React.useMemo(() => {
    if (!page || uniqueIds.length === 0) return false;
    if (uniqueIds.length > 1 || requestedSelection === selectionKey || (request && !request.handled)) return true;
    const node = page.nodes.find((item) => item.id.value === uniqueIds[0]);
    return Boolean(node && (node.children.length > 0 || (node.kind === "text" && (node.text?.runs?.length ?? 0) > 0)));
  }, [page, uniqueIds, request, requestedSelection, selectionKey]);

  const wrap = React.useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  React.useLayoutEffect(() => {
    const summary = wrap.current?.querySelector("summary");
    if (!request || request.handled || !summary?.getClientRects().length) return;
    request.handled = true;
    setRequestedSelection(selectionKey);
    setSawEmpty(false);
    setOpenRequest((count) => count + 1);
    summary.focus();
  }, [request, selectionKey]);
  const [reads, setReads] = React.useState(0);
  const [sawEmpty, setSawEmpty] = React.useState(false);
  const [expandedKinds, setExpandedKinds] = React.useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = React.useState<{ key: string; kind: ValueKind; uses: readonly ValueUse[] } | null>(null);
  const [focusRequest, setFocusRequest] = React.useState(0);
  const [status, setStatus] = useSaid<{ text: string; isError: boolean; showLayer?: { id: string; name: string } | null } | null>(null, null, document.manifest.revision);

  // A part the person opened for another layer stays open (as with every part): adopt its state.
  React.useLayoutEffect(() => {
    const details = wrap.current?.querySelector<HTMLDetailsElement>("details");
    if (details?.open) setExpanded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = React.useMemo<readonly SelectionValueRow[] | null>(() => {
    if (!candidate || !expanded || !page) return null;
    const started = performance.now();
    const result = selectionValues(document, parseId(pageId), uniqueIds.map((id) => parseId(id))).rows;
    // The speed test in Chromium reads this line: the section's own work, apart from the app's paint.
    // eslint-disable-next-line no-console
    console.log(`[selection-values] read ${result.length} rows in ${(performance.now() - started).toFixed(1)} ms`);
    return result;
  }, [candidate, expanded, document, page, pageId, uniqueIds]);

  React.useEffect(() => {
    if (rows !== null) setReads((count) => count + 1);
    if (rows !== null && rows.length === 0) setSawEmpty(true);
  }, [rows]);

  React.useEffect(() => {
    setSawEmpty(false);
    setStatus(null);
  }, [selectionKey]);

  // After a change the row may have a new value, or have joined another row with the same one:
  // follow it by its places, and put the focus back in its editor.
  React.useEffect(() => {
    if (!editing || !rows) return;
    const sharesPlace = (row: SelectionValueRow) => row.kind === editing.kind && row.uses.some(
      (use) => editing.uses.some((held) => JSON.stringify(held) === JSON.stringify(use)),
    );
    if (rows.some((row) => rowKey(row) === editing.key && sharesPlace(row))) return;
    const merged = rows.find(sharesPlace);
    if (merged) {
      setEditing({ key: rowKey(merged), kind: merged.kind, uses: merged.uses });
      setFocusRequest((count) => count + 1);
    } else {
      setEditing(null);
    }
  }, [rows, editing]);

  React.useEffect(() => {
    if (focusRequest === 0 || !editing) return;
    const editor = [...(wrap.current?.querySelectorAll<HTMLElement>("[data-editor]") ?? [])].find(
      (item) => item.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey === editing.key,
    );
    const first = editor?.querySelector<HTMLElement>("input, select") ?? editor?.querySelector<HTMLElement>("button");
    first?.focus({ preventScroll: true });
  }, [focusRequest, editing, rows]);

  const report = React.useCallback(
    (text: string, isError: boolean, showLayer?: { id: string; name: string } | null) => {
      setStatus({ text, isError, showLayer });
      onStatus?.(text);
    },
    [onStatus],
  );

  const firstLayer = React.useCallback(
    (row: SelectionValueRow) => {
      const first = row.uses[0];
      if (!first || !page) return null;
      const node = page.nodes.find((item) => item.id.value === first.layer);
      return node ? { id: node.id.value, name: node.name } : null;
    },
    [page],
  );

  const applyReplace = React.useCallback(
    (row: SelectionValueRow, target: ReplaceTarget): boolean => {
      const result = replaceValue(document, row.uses, target);
      if (!result.ok) {
        const missing = result.reason === "unknown_layer";
        report(refusalText(result.reason, missing ? "" : result.layer.name, t), true, !missing && result.layer.id ? result.layer : null);
        return false;
      }
      if (result.batch.operations.length === 0) {
        report(t("selectionValues.noChange"), false);
        return true;
      }
      if (onPreview) {
        const previewed = onPreview(result.batch);
        if (!previewed.ok) {
          report(commandErrorText(previewed.error), true, firstLayer(row));
          return false;
        }
      }
      const applied = onCommand(result.batch);
      if (!applied.ok) {
        report(commandErrorText(applied.error), true, firstLayer(row));
        return false;
      }
      const leftOut: string[] = [];
      if (row.excluded.locked.length > 0) leftOut.push(tCount("selectionValues.excluded.locked", row.excluded.locked.length));
      if (row.excluded.hidden.length > 0) leftOut.push(tCount("selectionValues.excluded.hidden", row.excluded.hidden.length));
      if (row.excluded.inInstances.length > 0) leftOut.push(tCount("selectionValues.excluded.inInstances", row.excluded.inInstances.length));
      report(
        t("selectionValues.changed", {
          places: tCount("selectionValues.places", row.uses.length),
          layers: tCount("selectionValues.layers", new Set(row.uses.map((use) => use.layer)).size),
        }) + (leftOut.length > 0 ? ` ${t("selectionValues.changedLeftOut", { excluded: leftOut.join(", ") })}` : ""),
        false,
      );
      return true;
    },
    [document, firstLayer, onCommand, onPreview, report, t, tCount],
  );

  if (!candidate || sawEmpty) return null;

  const byKind = VALUE_KIND_ORDER.map((kind) => ({
    kind,
    rows: (rows ?? []).filter((row) => row.kind === kind),
  })).filter((group) => group.rows.length > 0);

  return (
    <div ref={wrap} className="lh-selection-values-wrap">
      <InspectorSection
        id="selection-values"
        title={t("selectionValues.heading")}
        open={expanded}
        openRequest={openRequest}
        data-reads={String(reads)}
        onOpenChange={setExpanded}
      >
        {expanded && rows !== null ? (
          <div className="lh-selection-values">
            {byKind.map((group) => {
              const headingId = `${idPrefix}-${group.kind}`;
              const shown = expandedKinds.has(group.kind) ? group.rows : group.rows.slice(0, 8);
              return (
                <section key={group.kind} className="lh-selection-values-group">
                  <h4 id={headingId} className="lh-selection-values-heading">{t(KIND_HEADING[group.kind])}</h4>
                  <ul className="lh-selection-values-list" role="list" aria-labelledby={headingId}>
                    {shown.map((row, index) => {
                      const key = rowKey(row);
                      const isEditing = editing?.key === key;
                      const label = group.kind === "font" ? fontLabel(row, document) : valueLabel(row);
                      return (
                        <li
                          key={`${group.kind}-${index}-${JSON.stringify(row.value)}`}
                          className="lh-selection-values-row"
                          data-kind={group.kind}
                          data-row-key={key}
                        >
                          <div className="lh-selection-values-row-main">
                            {group.kind === "color" ? (
                              <span className="lh-selection-values-swatch-wrap">
                                <button
                                  type="button"
                                  className="lh-selection-values-swatch"
                                  data-hex={hexOf(row.value as { r: number; g: number; b: number; a: number })}
                                  aria-label={`${hexOf(row.value as { r: number; g: number; b: number; a: number })}${(row.value as { a: number }).a < 255 ? `, ${t("selectionValues.colorOpacity", { percent: Math.round(((row.value as { a: number }).a / 255) * 100) })}` : ""}`}
                                  title={hexOf(row.value as { r: number; g: number; b: number; a: number })}
                                  aria-expanded={isEditing}
                                  onClick={() => setEditing(isEditing ? null : { key, kind: group.kind, uses: row.uses })}
                                >
                                  <span style={{ background: `rgb(${(row.value as { r: number }).r} ${(row.value as { g: number }).g} ${(row.value as { b: number }).b} / ${(row.value as { a: number }).a / 255})` }} />
                                </button>
                                <button
                                  type="button"
                                  className="lh-selection-values-hex"
                                  dir="ltr"
                                  aria-label={label}
                                  aria-expanded={isEditing}
                                  onClick={() => setEditing(isEditing ? null : { key, kind: group.kind, uses: row.uses })}
                                >
                                  {hexOf(row.value as { r: number; g: number; b: number; a: number })}
                                </button>
                                {(row.value as { a: number }).a < 255 ? <span className="lh-selection-values-alpha">{t("selectionValues.colorOpacity", { percent: Math.round(((row.value as { a: number }).a / 255) * 100) })}</span> : null}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="lh-selection-values-value"
                                title={label}
                                aria-expanded={isEditing}
                                onClick={() => setEditing(isEditing ? null : { key, kind: group.kind, uses: row.uses })}
                              >
                                {label}
                              </button>
                            )}
                            {row.source ? <span className="lh-selection-values-source" title={row.source.name}>{row.source.name}</span> : null}
                            <button
                              type="button"
                              className="lh-selection-values-count"
                              disabled={selectableLayers(asShown, row).length === 0}
                              aria-label={`${t("selectionValues.selectPlaces", { value: label })}: ${tCount("selectionValues.places", row.uses.length)}`}
                              onClick={() => onSelectionChange?.(selectableLayers(asShown, row))}
                            >
                              {tCount("selectionValues.places", row.uses.length)}
                            </button>
                          </div>
                          {(() => {
                            const parts: string[] = [];
                            if (row.excluded.locked.length > 0) parts.push(tCount("selectionValues.excluded.locked", row.excluded.locked.length));
                            if (row.excluded.hidden.length > 0) parts.push(tCount("selectionValues.excluded.hidden", row.excluded.hidden.length));
                            if (row.excluded.inInstances.length > 0) parts.push(tCount("selectionValues.excluded.inInstances", row.excluded.inInstances.length));
                            return parts.length > 0 ? <p className="lh-selection-values-excluded">{parts.join(", ")}</p> : null;
                          })()}
                          {isEditing ? (
                            <ValueEditor row={row} document={document} idPrefix={`${idPrefix}-${group.kind}-${index}`} onApply={(target) => applyReplace(row, target)} />
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  {group.rows.length > 8 && !expandedKinds.has(group.kind) ? (
                    <button
                      type="button"
                      className="lh-inspector-button lh-selection-values-show-all"
                      onClick={() => setExpandedKinds((now) => new Set(now).add(group.kind))}
                    >
                      {t("selectionValues.showAll", { count: group.rows.length })}
                    </button>
                  ) : null}
                </section>
              );
            })}
            {status ? (
              <div className="lh-selection-values-status">
                <p className={`lh-inspector-status${status.isError ? " lh-inspector-status--error" : ""}`} role={status.isError ? "alert" : "status"}>
                  {status.text}
                </p>
                {status.showLayer ? (
                  <button
                    type="button"
                    className="lh-inspector-button"
                    onClick={() => onSelectionChange?.([status.showLayer!.id])}
                  >
                    {t("selectionValues.showLayer")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </InspectorSection>
    </div>
  );
};
