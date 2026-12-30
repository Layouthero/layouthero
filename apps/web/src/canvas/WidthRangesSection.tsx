import * as React from "react";
import { Pencil, Plus, WandSparkles } from "lucide-react";
import { formatLocaleNumber, type LocaleId } from "../i18n/format.ts";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import {
  OVERRIDABLE_PROPERTIES,
  breakpointGaps,
  createId,
  projectedRangeId,
  widthOverrideBatch,
  widthLosses,
  widthOverrideFor,
  type ApplyResult,
  type BreakpointRange,
  type CommandResult,
  type Document,
  type Node,
  type Operation,
  type OverridableProperty,
} from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { InspectorHelpButton } from "./InspectorHelp.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { widthLossText } from "./widthVariantWords.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface WidthRangesSectionProps {
  /** "target": which width is edited, first in the panel. "manage": the list of the ranges, at its end. */
  part: "target" | "manage";
  document: Document;
  pageId: string;
  /** The selected layer when exactly one is selected. */
  node: Node | null;
  /** Range being edited; null edits the base values of every width. */
  rangeId: string | null;
  onRangeChange: (rangeId: string | null) => void;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  projectedNodes?: readonly SceneBox[] | null;
  /** The canvas is showing the screen at a width of the chosen range. */
  rangeShown?: boolean;
  onShowRange?: (() => void) | undefined;
  /** Opens the window that arranges the screens of the project for a range. */
  onArrange?: ((rangeId: string) => void) | undefined;
  /** The range added last, which is offered to be arranged; kept by the panel like `open`. */
  added?: string | null;
  onAdded?: (rangeId: string | null) => void;
  /** The list of ranges; it belongs to the panel, because the section moves when the first range comes. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Draft {
  name: string;
  min: string;
  max: string;
}

const draftOf = (range: BreakpointRange, locale: LocaleId): Draft => ({
  name: range.name,
  min: formatLocaleNumber(range.min_width, locale),
  max: range.max_width === null ? "" : formatLocaleNumber(range.max_width, locale),
});

/** A typed range, or null when a number field does not hold a number. */
function parseDraft(draft: Draft, locale: LocaleId): Omit<BreakpointRange, "id"> | null {
  const min = numberDraft(draft.min, locale);
  const max = draft.max.trim() === "" ? null : numberDraft(draft.max, locale);
  if (!Number.isFinite(min) || (max !== null && !Number.isFinite(max))) return null;
  return { name: draft.name.trim(), min_width: min, max_width: max };
}

function layersUsing(document: Document, rangeId: string): number {
  return [...document.manifest.pages.flatMap((p) => p.nodes), ...document.components.flatMap((c) => c.nodes)].filter(
    (node) => widthOverrideFor(node, rangeId) !== null,
  ).length;
}

const RangeForm: React.FC<{
  initial: Draft;
  label: string;
  submit: string;
  onSubmit: (draft: Draft) => boolean;
  /** Closes the form without a change. */
  onCancel?: () => void;
  onDelete?: () => void;
  /** Why this range was not saved; it stands under the fields it is about. */
  error?: string;
  testid: string;
}> = ({ initial, label, submit, onSubmit, onCancel, onDelete, error, testid }) => {
  const { t } = useI18n();
  const id = React.useId();
  const [draft, setDraft] = React.useState(initial);
  const width = (key: "min" | "max", text: string, short: string) => (
    <div className="lh-inspector-field" data-short={short} title={text}>
      <label htmlFor={`${id}-${key}`}>{text}</label>
      <LocaleNumberInput
        id={`${id}-${key}`}
        inputMode="numeric"
        className="lh-inspector-input"
        data-testid={`${testid}-${key}`}
        value={draft[key]}
        placeholder={key === "max" ? t("ranges.noLimit") : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        title={text}
        onChange={(value) => setDraft((prev) => ({ ...prev, [key]: value }))}
      />
    </div>
  );
  return (
    <form
      className="lh-inspector-rows lh-range-form"
      aria-label={label}
      data-testid={testid}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !onCancel) return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="lh-inspector-row">
        <label htmlFor={`${id}-name`}>{t("ranges.name")}</label>
        <input
          id={`${id}-name`}
          className="lh-inspector-input"
          data-testid={`${testid}-name`}
          data-range-name=""
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
      </div>
      <div className="lh-inspector-grid lh-inspector-grid--worded">
        {width("min", t("ranges.min"), t("ranges.from"))}
        {width("max", t("ranges.max"), t("ranges.to"))}
      </div>
      {error ? (
        <p id={`${id}-error`} className="lh-inspector-status lh-inspector-status--error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="lh-inspector-actions">
        <button type="submit" className="lh-inspector-button" data-testid={`${testid}-submit`}>
          {submit}
        </button>
        {onCancel ? (
          <button type="button" className="lh-inspector-button lh-surface-quiet" onClick={onCancel}>
            {t("ranges.confirm.cancel")}
          </button>
        ) : null}
        {onDelete ? (
          <button
            type="button"
            className="lh-inspector-button lh-inspector-button--danger"
            data-testid={`${testid}-delete`}
            aria-label={t("ranges.deleteNamed", { name: initial.name })}
            onClick={onDelete}
          >
            {t("ranges.delete")}
          </button>
        ) : null}
      </div>
    </form>
  );
};

/**
 * Width ranges (`layout.width-overrides.1`): which width is being edited, what the selected layer
 * overrides there, reset to inherited, and the list of ranges. Every action is one command.
 */
export const WidthRangesSection: React.FC<WidthRangesSectionProps> = ({
  part,
  document,
  pageId,
  node,
  rangeId,
  onRangeChange,
  onCommand,
  projectedNodes,
  rangeShown = false,
  onShowRange,
  onArrange,
  added = null,
  onAdded,
  open,
  onOpenChange,
}) => {
  const { t, locale } = useI18n();
  const id = React.useId();
  const ranges = document.manifest.breakpoints ?? [];
  /** What went wrong, and the range whose form it belongs to: "" is the form of a new one, null none of them. */
  const [error, setError] = React.useState<{ form: string | null; text: string } | null>(null);
  const [helped, setHelped] = React.useState(false);
  const [pendingDelete, setPendingDelete] = React.useState<BreakpointRange | null>(null);
  /** A new name of a range that stops a set from changing with the width: saved after a yes. */
  const [pendingRename, setPendingRename] = React.useState<{ old: string; text: string; range: BreakpointRange } | null>(null);
  /** The range whose form is open; "" is a new one. A document without ranges begins with the form. */
  const [editing, setEditing] = React.useState<string | null>(ranges.length === 0 ? "" : null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const focusNext = React.useRef<string | null>(null);
  // A layout effect: a plain one of the last render may still wait when the press comes, and would use the target up.
  React.useLayoutEffect(() => {
    const wanted = focusNext.current;
    focusNext.current = null;
    if (wanted) listRef.current?.querySelector<HTMLElement>(wanted)?.focus();
  });
  const edit = (next: string | null) => {
    focusNext.current = next === null ? `[data-range-row="${editing}"]` : "[data-range-name]";
    setError(null);
    setEditing(next);
  };
  const range = ranges.find((r) => r.id.value === rangeId) ?? null;
  const override = node && range ? widthOverrideFor(node, range.id.value) : null;
  const overridden = OVERRIDABLE_PROPERTIES.filter((p) => override?.set[p] !== undefined);
  const elsewhere = node ? ranges.filter((r) => widthOverrideFor(node, r.id.value)) : [];
  const shownRange = node ? projectedRangeId(document, pageId, node.id.value, projectedNodes) : null;

  const describe = (r: BreakpointRange): string =>
    r.max_width === null
      ? t("ranges.optionOpen", { name: r.name, min: String(r.min_width) })
      : t("ranges.option", { name: r.name, min: String(r.min_width), max: String(r.max_width) });

  const run = (operation: Operation, form: string | null = null): boolean => {
    const result = onCommand(widthOverrideBatch(document, operation));
    if (!result.ok) {
      // The command result is localized; the core's reason code stays in the developer message.
      const details = result.error.details as { developerMessage?: string } | undefined;
      const overlap = `${result.error.message} ${details?.developerMessage ?? ""}`.includes("BREAKPOINT_RANGE_OVERLAP");
      setError({ form, text: overlap ? t("ranges.error.overlap") : result.error.message });
      return false;
    }
    setError(null);
    return true;
  };

  const save = (kind: "DefineBreakpoint" | "UpdateBreakpoint", rangeKey: string, draft: Draft): boolean => {
    const form = kind === "DefineBreakpoint" ? "" : rangeKey;
    const parsed = parseDraft(draft, locale);
    if (!parsed || !parsed.name) {
      setError({ form, text: t("ranges.error.invalid") });
      return false;
    }
    const next = { id: { value: rangeKey }, ...parsed };
    const old = ranges.find((item) => item.id.value === rangeKey);
    const lost = old && old.name !== next.name ? lossText(ranges.map((item) => (item.id.value === rangeKey ? next : item))) : "";
    if (lost) {
      setPendingRename({ old: old!.name, text: lost, range: next });
      return false;
    }
    return store(kind, next, form);
  };

  const store = (kind: "DefineBreakpoint" | "UpdateBreakpoint", next: BreakpointRange, form: string): boolean => {
    if (!run({ kind, breakpoint: next }, form)) return false;
    if (kind === "DefineBreakpoint") onAdded?.(next.id.value);
    focusNext.current = `[data-range-row="${form}"]`;
    setEditing(null);
    return true;
  };

  /** Which sets stop changing with the width when the ranges become `next`. */
  const lossText = (next: readonly BreakpointRange[]): string => {
    const sets = document.component_sets ?? [];
    return widthLossText(t, locale, widthLosses({ sets, ranges }, { sets, ranges: next }));
  };
  const lostWithout = (target: BreakpointRange) => lossText(ranges.filter((item) => item.id.value !== target.id.value));

  const remove = (target: BreakpointRange) => {
    setPendingDelete(null);
    if (!run({ kind: "DeleteBreakpoint", id: target.id })) return;
    const last = ranges.length === 1;
    focusNext.current = last ? "[data-range-name]" : '[data-range-row=""]';
    setEditing(last ? "" : null);
  };

  const reset = (properties?: OverridableProperty[]) => {
    if (!node || !range) return;
    run({
      kind: "ClearWidthOverride",
      id: node.id,
      range_ids: [range.id],
      ...(properties ? { properties } : {}),
    });
  };

  const addedRange = ranges.find((r) => r.id.value === added);
  const gaps = ranges.length > 0 ? breakpointGaps(ranges) : [];
  const errorOf = (form: string) => (error?.form === form ? error.text : undefined);
  const formShown = open && error !== null && (error.form === "" || ranges.some((r) => r.id.value === error.form));

  // On a phone the choice stands with the list: at the top it would push the numbers of the layer out of sight.
  // Which range is edited is still said there.
  const phone = useMediaQuery("(max-width: 700px)", false);
  if (part === "target" && phone && !range) return null;
  const choice = (
    <div className="lh-inspector-row">
      <label htmlFor={`${id}-target`}>{t("ranges.target")}</label>
      <select
        id={`${id}-target`}
        className="lh-inspector-input"
        data-testid="width-range-target"
        value={range?.id.value ?? ""}
        onChange={(event) => onRangeChange(event.target.value || null)}
      >
        <option value="">{t("ranges.base")}</option>
        {ranges.map((r) => (
          <option key={r.id.value} value={r.id.value}>
            {describe(r)}
          </option>
        ))}
      </select>
    </div>
  );
  if (part === "target") {
    return (
      <section className="lh-inspector-ranges" data-testid="width-range-choice" aria-label={t("ranges.target")}>
        {phone ? null : choice}
        {range ? (
          <>
            <p className="lh-inspector-hint" role="status" data-testid="width-range-editing">
              {t("ranges.editing", { name: range.name })}
            </p>
            {onShowRange && !rangeShown ? (
              <button type="button" className="lh-inspector-button" data-testid="width-range-show" onClick={onShowRange}>
                {t("ranges.show")}
              </button>
            ) : null}
            {node && !rangeShown && shownRange !== range.id.value ? (
              <p className="lh-inspector-hint" data-testid="width-range-offscreen">
                {t("ranges.offscreen")}
              </p>
            ) : null}
            {node && overridden.length > 0 ? (
              <>
                <ul aria-label={t("ranges.overridden")} data-testid="width-range-overridden">
                  {overridden.map((property) => {
                    const label = t(`ranges.prop.${property}` as MessageKey);
                    return (
                      <li key={property}>
                        <span>{label}</span>{" "}
                        <button
                          type="button"
                          className="lh-inspector-button"
                          data-testid={`width-range-reset-${property}`}
                          aria-label={t("ranges.resetNamed", { name: label })}
                          onClick={() => reset([property])}
                        >
                          {t("ranges.reset")}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button type="button" className="lh-inspector-button" data-testid="width-range-reset-all" onClick={() => reset()}>
                  {t("ranges.resetAll")}
                </button>
              </>
            ) : node ? (
              <p className="lh-inspector-hint" data-testid="width-range-none">
                {t("ranges.none")}
              </p>
            ) : null}
          </>
        ) : null}
        {error ? (
          <p className="lh-inspector-status lh-inspector-status--error" role="alert">
            {error.text}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <section className="lh-inspector-ranges" data-testid="width-ranges" aria-label={t("ranges.title")}>
      {phone && ranges.length > 0 ? choice : null}
      <div className="lh-inspector-part">
        <details className="lh-inspector-section" open={open} onToggle={(event) => onOpenChange(event.currentTarget.open)}>
          <summary data-testid="width-ranges-manage">
            <h3 className="lh-inspector-heading">{t("ranges.title")}</h3>
          </summary>
          {open ? (
            <div className="lh-inspector-section-body" ref={listRef}>
              {helped ? <p className="lh-inspector-hint">{t("ranges.hint")}</p> : null}
              {ranges.length > 0 ? (
                <ul className="lh-range-list" aria-label={t("ranges.title")}>
                  {ranges.map((r) => {
                    const key = r.id.value;
                    const widths = r.max_width === null ? t("ranges.widthsOpen", { min: formatLocaleNumber(r.min_width, locale) }) : t("ranges.widths", { min: formatLocaleNumber(r.min_width, locale), max: formatLocaleNumber(r.max_width, locale) });
                    return (
                      <li key={key}>
                        {editing === key ? (
                          <RangeForm
                            // A change undone elsewhere replaces the draft.
                            key={`${r.name}:${r.min_width}:${r.max_width}`}
                            testid={`width-range-${key}`}
                            label={describe(r)}
                            submit={t("ranges.save")}
                            initial={draftOf(r, locale)}
                            onSubmit={(draft) => save("UpdateBreakpoint", key, draft)}
                            onCancel={() => edit(null)}
                            error={errorOf(key)}
                            onDelete={() => (layersUsing(document, key) > 0 || lostWithout(r) ? setPendingDelete(r) : remove(r))}
                          />
                        ) : (
                          <div className="lh-range-line">
                          <button
                            type="button"
                            className="lh-inspector-button lh-range-row"
                            data-range-row={key}
                            data-testid={`width-range-${key}-edit`}
                            aria-label={t("ranges.editNamed", { name: r.name, widths })}
                            title={t("ranges.edit")}
                            onClick={() => edit(key)}
                          >
                            <span className="lh-range-row-name">{r.name}</span>
                            <span className="lh-range-row-widths">{widths}</span>
                            <Pencil size={13} aria-hidden="true" />
                          </button>
                          {onArrange ? (
                            <button
                              type="button"
                              className="lh-inspector-button lh-inspector-button--icon"
                              data-testid={`width-range-${key}-arrange`}
                              aria-label={t("arrangeWidth.openNamed", { name: r.name })}
                              title={t("arrangeWidth.open")}
                              onClick={() => onArrange(key)}
                            >
                              <WandSparkles size={13} aria-hidden="true" />
                            </button>
                          ) : null}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {onArrange && addedRange ? (
                <div className="lh-range-added" data-testid="width-range-added">
                  <p className="lh-inspector-hint" role="status">
                    {t("arrangeWidth.added", { name: addedRange.name })}
                  </p>
                  <button type="button" className="lh-inspector-button lh-surface-quiet" onClick={() => onArrange(addedRange.id.value)}>
                    {t("arrangeWidth.open")}
                  </button>
                </div>
              ) : null}
              {gaps.length > 0 && editing !== "" ? (
                <p className="lh-inspector-hint" data-testid="width-range-gaps">
                  {t("ranges.gaps", {
                    gaps: gaps.map((g) => (g.to === null ? `${g.from}+` : `${g.from}–${g.to}`)).join(", "),
                  })}
                </p>
              ) : null}
              {editing === "" ? (
                <RangeForm
                  testid="width-range-new"
                  label={t("ranges.addForm")}
                  submit={t("ranges.add")}
                  // The first widths that no range has yet.
                  initial={{ name: "", min: formatLocaleNumber(gaps[0]?.from ?? 0, locale), max: gaps[0]?.to ? formatLocaleNumber(gaps[0].to, locale) : "" }}
                  onSubmit={(draft) => save("DefineBreakpoint", createId().value, draft)}
                  onCancel={ranges.length > 0 ? () => edit(null) : undefined}
                  error={errorOf("")}
                />
              ) : (
                <button type="button" className="lh-library-add" data-range-row="" data-testid="width-range-add" onClick={() => edit("")}>
                  <Plus size={14} aria-hidden="true" />
                  {t("ranges.add")}
                </button>
              )}
            </div>
          ) : null}
        </details>
        <InspectorHelpButton
          title={t("ranges.title")}
          shown={open && helped}
          onToggle={() => {
            setHelped(!(open && helped));
            onOpenChange(true);
          }}
        />
      </div>
      {!range && elsewhere.length > 0 ? (
        <p className="lh-inspector-hint" data-testid="width-range-elsewhere">
          {t("ranges.elsewhere", { names: elsewhere.map((r) => r.name).join(", ") })}
        </p>
      ) : null}
      {error && !formShown ? (
        <p className="lh-inspector-status lh-inspector-status--error" role="alert">
          {error.text}
        </p>
      ) : null}
      <ConfirmDialog
        open={pendingDelete !== null}
        tone="danger"
        title={t("ranges.confirm.title", { name: pendingDelete?.name ?? "" })}
        onClose={() => setPendingDelete(null)}
        actions={
          <>
            <button type="button" className="lh-inspector-button" data-autofocus onClick={() => setPendingDelete(null)}>
              {t("ranges.confirm.cancel")}
            </button>
            <button
              type="button"
              className="lh-inspector-button lh-inspector-button--danger"
              data-testid="width-range-confirm-delete"
              onClick={() => pendingDelete && remove(pendingDelete)}
            >
              {t("ranges.confirm.ok")}
            </button>
          </>
        }
      >
        {pendingDelete && layersUsing(document, pendingDelete.id.value) > 0 ? (
          <p>{t("ranges.confirm.body", { count: String(layersUsing(document, pendingDelete.id.value)) })}</p>
        ) : null}
        {pendingDelete && lostWithout(pendingDelete) ? <p>{lostWithout(pendingDelete)}</p> : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={pendingRename !== null}
        tone="danger"
        title={t("ranges.confirm.renameTitle", { name: pendingRename?.old ?? "" })}
        onClose={() => setPendingRename(null)}
        actions={
          <>
            <button type="button" className="lh-inspector-button" data-autofocus onClick={() => setPendingRename(null)}>
              {t("ranges.confirm.cancel")}
            </button>
            <button
              type="button"
              className="lh-inspector-button lh-inspector-button--danger"
              data-testid="width-range-confirm-rename"
              onClick={() => {
                const asked = pendingRename;
                setPendingRename(null);
                if (asked) store("UpdateBreakpoint", asked.range, asked.range.id.value);
              }}
            >
              {t("ranges.confirm.renameOk")}
            </button>
          </>
        }
      >
        <p>{pendingRename?.text}</p>
      </ConfirmDialog>
    </section>
  );
};
