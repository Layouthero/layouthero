// text.lists.1 in the inspector: the kind of list of one text layer or of several, its levels and its settings.
import * as React from "react";
import {
  MAX_AFFIX_CHARS,
  MAX_BULLET_CHARS,
  MAX_LIST_LEVEL,
  MAX_LIST_START,
  MAX_PARAGRAPH_PX,
  listItemsOf,
  listMarkers,
  paragraphCount,
  textHangingBullets,
  textListSpacingOf,
  textParagraphSpacingOf,
  type Node,
} from "@layouthero/core";
import { List, ListIndentDecrease, ListIndentIncrease, ListOrdered, UnfoldVertical } from "lucide-react";
import { NumberField } from "../components/NumberField.tsx";
import { useI18n } from "../i18n/index.ts";
import { IconChoice } from "./IconChoice.tsx";
import type { TextParagraphChange } from "./textParagraphCommand.ts";

/** Whether a layer has a list or a setting of one, so that the part that holds them opens. */
export const hasListSettings = (nodes: readonly Node[]): boolean =>
  nodes.some(({ text }) => listItemsOf(text).length > 0 || textListSpacingOf(text) !== undefined || textHangingBullets(text));

/** The common value of all of them; "mixed" when they differ. */
function common<T>(values: readonly T[]): T | "mixed" {
  return values.every((value) => value === values[0]) ? values[0]! : "mixed";
}

/** A short piece of text, kept when the field is left or on Enter; Escape puts back what was there. */
const SignField: React.FC<{
  id: string;
  label: string;
  value: string | "mixed";
  maxLength: number;
  placeholder?: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}> = ({ id, label, value, maxLength, placeholder, disabled, onCommit }) => {
  const { t } = useI18n();
  const shown = value === "mixed" ? "" : value;
  const [draft, setDraft] = React.useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== shown) onCommit(draft);
    setDraft(null);
  };
  return (
    <label className="lh-inspector-sign" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        className="lh-inspector-input"
        type="text"
        maxLength={maxLength}
        spellCheck={false}
        placeholder={value === "mixed" ? t("multi.mixed") : placeholder}
        value={draft ?? shown}
        disabled={disabled}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape" && draft !== null) {
            event.stopPropagation();
            setDraft(null);
          }
        }}
      />
    </label>
  );
};

export const TextListFields: React.FC<{
  nodes: readonly Node[];
  disabled: boolean;
  run: (change: TextParagraphChange, label: string) => boolean;
  onError: (message: string) => void;
}> = ({ nodes, disabled, run, onError }) => {
  const { t } = useI18n();
  const id = React.useId();
  const lists = nodes.map(({ text }) => ({ paragraphs: paragraphCount(text?.characters ?? ""), items: listItemsOf(text) }));
  const items = lists.flatMap((list) => list.items);
  const kind = common(
    lists.flatMap(({ paragraphs, items: own }) => {
      const kinds = new Map(own.map((item) => [item.paragraph, item.kind]));
      return Array.from({ length: paragraphs }, (_, paragraph) => kinds.get(paragraph) ?? ("none" as const));
    }),
  );
  const several = lists.some((list) => new Set(listMarkers(list.items, list.paragraphs).flatMap((marker) => (marker ? [marker.list] : []))).size > 1);
  const numbers = items.filter((item) => item.kind === "number");
  const bullets = items.filter((item) => item.kind === "bullet");
  const deeper = lists.some((list) =>
    list.items.some((item, at) => list.items[at - 1]?.paragraph === item.paragraph - 1 && (item.level ?? 0) < MAX_LIST_LEVEL),
  );
  const listLabel = t("inspector.list");
  const startLabel = t("inspector.list.start");
  const spacingLabel = t("inspector.list.spacing");
  const hangingLabel = t("inspector.list.hanging");
  const start = common(numbers.map((item) => item.start ?? 1));
  const spacing = common(nodes.map(({ text }) => textListSpacingOf(text) ?? textParagraphSpacingOf(text) ?? 0));
  const hanging = common(nodes.map(({ text }) => textHangingBullets(text)));
  const level = (delta: 1 | -1, name: string, Icon: typeof List, possible: boolean) => (
    <button
      type="button"
      className="lh-inspector-button lh-inspector-button--icon"
      aria-label={name}
      title={name}
      disabled={disabled || !possible}
      onClick={() => run({ list_level_delta: delta }, listLabel)}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  );
  return (
    <>
      <IconChoice
        label={listLabel}
        value={kind === "mixed" ? null : kind}
        mixed={t("multi.mixed")}
        disabled={disabled}
        onChange={(next) => run({ list: next === "none" ? null : next }, listLabel)}
        items={[
          { value: "none", label: t("inspector.list.none"), icon: t("inspector.list.none") },
          { value: "bullet", label: t("inspector.list.bullet"), icon: List },
          { value: "number", label: t("inspector.list.number"), icon: ListOrdered },
        ]}
      />
      {items.length > 0 ? (
        <div className="lh-inspector-list" data-text-list-fields="true">
          <div className="lh-inspector-list-row">
            {level(-1, t("inspector.list.outdent"), ListIndentDecrease, items.some((item) => (item.level ?? 0) > 0))}
            {level(1, t("inspector.list.indent"), ListIndentIncrease, deeper)}
            <div className="lh-inspector-field" data-short="" title={spacingLabel}>
              <UnfoldVertical size={14} aria-hidden="true" />
              <NumberField
                id={`${id}-spacing`}
                label={spacingLabel}
                value={typeof spacing === "number" ? spacing : null}
                min={0}
                max={MAX_PARAGRAPH_PX}
                mixedPlaceholder={t("multi.mixed")}
                disabled={disabled}
                onCommit={(px) => run({ list_spacing: px }, spacingLabel)}
                onDelta={(delta) => run({ list_spacing_delta: delta }, spacingLabel)}
                onInvalid={() => onError(t("inspector.error.paragraphPx"))}
              />
            </div>
          </div>
          {numbers.length > 0 ? (
            <div className="lh-inspector-grid lh-inspector-grid--three">
              <label className="lh-inspector-sign" htmlFor={`${id}-start`}>
                <span>{startLabel}</span>
                <NumberField
                  id={`${id}-start`}
                  ariaLabel={startLabel}
                  value={typeof start === "number" ? start : null}
                  min={0}
                  max={MAX_LIST_START}
                  integer
                  mixedPlaceholder={t("multi.mixed")}
                  disabled={disabled}
                  onCommit={(value) => run({ list_format: { start: value } }, startLabel)}
                  onDelta={(delta) =>
                    run({ list_format: { start: Math.min(MAX_LIST_START, Math.max(0, numbers[0]!.start ?? 1) + delta) } }, startLabel)
                  }
                  onInvalid={() => onError(t("inspector.error.list"))}
                />
              </label>
              <SignField
                id={`${id}-prefix`}
                label={t("inspector.list.prefix")}
                value={common(numbers.map((item) => item.prefix ?? ""))}
                maxLength={MAX_AFFIX_CHARS}
                disabled={disabled}
                onCommit={(prefix) => run({ list_format: { prefix } }, t("inspector.list.prefix"))}
              />
              <SignField
                id={`${id}-suffix`}
                label={t("inspector.list.suffix")}
                value={common(numbers.map((item) => item.suffix ?? "."))}
                maxLength={MAX_AFFIX_CHARS}
                disabled={disabled}
                onCommit={(suffix) => run({ list_format: { suffix } }, t("inspector.list.suffix"))}
              />
            </div>
          ) : null}
          {bullets.length > 0 ? (
            <SignField
              id={`${id}-bullet`}
              label={t("inspector.list.bulletSign")}
              value={common(bullets.map((item) => item.bullet ?? ""))}
              maxLength={MAX_BULLET_CHARS}
              placeholder={t("inspector.list.bulletSign.byLevel")}
              disabled={disabled}
              onCommit={(bullet) => run({ list_format: { bullet: bullet === "" ? null : bullet } }, t("inspector.list.bulletSign"))}
            />
          ) : null}
          {/* Under "Mixed", or with several lists, it is not plain which items a field is about. */}
          {kind === "mixed" || several ? <p className="lh-inspector-hint">{t("inspector.list.reach")}</p> : null}
          <label className="lh-checkbox">
            <input
              type="checkbox"
              checked={hanging === true}
              ref={(box) => {
                if (box) box.indeterminate = hanging === "mixed";
              }}
              disabled={disabled}
              onChange={(event) => run({ hanging_bullets: event.currentTarget.checked }, hangingLabel)}
            />
            {hangingLabel}
          </label>
        </div>
      ) : null}
    </>
  );
};
