import * as React from "react";
import { ColourField } from "../components/ColourField.tsx";
import { NumberField } from "../components/NumberField.tsx";
import {
  layerOpacity,
  MAX_COORDINATE,
  MIN_LINE_HEIGHT,
  scopeAllows,
  TEXT_ALIGNS,
  type Document,
  type Node,
  type ResolvedInstanceNode,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { OverrideRow } from "./OverrideRow.tsx";
import { TextAlignSelect } from "./TextParagraphFields.tsx";
import { TextOverrideField } from "./TextOverrideField.tsx";
import { IconLabelField } from "./IconLabelField.tsx";
import { LinkField } from "./LinkField.tsx";
import { readPaint } from "./variantRule.ts";
import { overrideFieldLabel, overrideKeyLabel } from "./componentCommand.ts";
import { IconSwapContext } from "./iconLibrary.ts";
import { tokensForField, variableKeyProperty } from "./variableEdits.ts";
import type { Component } from "@layouthero/core";

/** The radius of a layer as it is drawn; null while its corners differ. */
function drawnRadius(node: Node): number | null {
  const [first = 0, ...others] = node.surface?.corners?.radii ?? [];
  return others.every((radius) => radius === first) ? first : null;
}

/**
 * One allow-list value of a chosen layer: the name, the control, and the way back.
 * The rows of the old flat list that no section covers stand here, made by the same OverrideRow.
 */
export const InstanceWhitelistRow: React.FC<{
  document: Document;
  component: Component;
  instanceId: string;
  /** The full key, e.g. "box.radius" or "inner/chip-root.radius". */
  overrideKey: string;
  /** The instance's own value, when it has one. */
  value: unknown;
  overridden: boolean;
  /** The layer as it draws: the resolved node when there is one, else the template. */
  drawn: ResolvedInstanceNode | undefined;
  template: Node;
  disabled: boolean;
  onSet: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
  onError: (message: string) => void;
}> = ({ document, component, instanceId, overrideKey: key, value, overridden, drawn, template, disabled, onSet, onReset, onError }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const swapIcon = React.useContext(IconSwapContext);
  const colorTokens = React.useMemo(
    () => document.tokens.filter((token) => token.kind.kind === "color"),
    [document.tokens],
  );
  const node = drawn?.node ?? template;

  const isTextChars = key === "text.characters" || key.endsWith(".text.characters");
  const isPaint = key === "paint" || key.endsWith(".paint");
  const tokenProperty = variableKeyProperty(key);
  const isFillToken = key === "token_bindings.fill" || key.endsWith(".token_bindings.fill");
  const isVisible = key === "visible" || (key.endsWith(".visible") && !tokenProperty);
  const isRadius = key === "radius" || key.endsWith(".radius");
  const isTextAlign = key === "text.align" || key.endsWith(".text.align");
  const isLineHeight = key === "text.line_height" || key.endsWith(".text.line_height");
  const isLetterSpacing = key === "text.letter_spacing" || key.endsWith(".text.letter_spacing");
  const isOpacity = key === "opacity" || key.endsWith(".opacity");
  const isIcon = key === "icon" || key.endsWith(".icon");
  const isLink = key === "link" || key.endsWith(".link");
  // The component also allows values this panel has no control for (a whole layout, a font id).
  const hasControl = isIcon || isTextChars || isPaint || isFillToken || tokenProperty !== null || isVisible || isRadius || isTextAlign || isLineHeight || isLetterSpacing || isOpacity || isLink;
  if (!hasControl && !overridden) return null;

  const id = `${idPrefix}-ov-${key}`;
  // A label for a swapped icon: only while the instance uses another icon than the component's.
  // It is a row of its own below the icon row, with the same two edges as the other rows.
  const iconDrawing = isIcon && overridden && value && typeof value === "object" && !Array.isArray(value)
    ? (value as { icon?: { set?: unknown; name?: unknown; label?: unknown } }).icon
    : undefined;
  const iconLabel = iconDrawing && template.icon && (iconDrawing.set !== template.icon.set || iconDrawing.name !== template.icon.name)
    ? typeof iconDrawing.label === "string" ? iconDrawing.label : ""
    : null;
  return (
    <React.Fragment>
    <OverrideRow
      data-override-key={key}
      htmlFor={id}
      name={overrideFieldLabel(component, key)}
      state={overridden ? t("instInsp.overridden") : t("instInsp.inherited")}
      reset={overridden ? { label: t("instInsp.resetKey", { key: overrideKeyLabel(component, key) }), disabled, onReset: () => onReset(key) } : null}
    >
      {isTextChars && (
        <TextOverrideField
          id={id}
          value={typeof value === "string" ? value : ""}
          overridden={overridden}
          placeholder={node.text?.characters ?? t("instInsp.inheritedText")}
          disabled={disabled}
          onCommit={(v) => onSet(key, v)}
          onClear={() => onReset(key)}
        />
      )}
      {isLink && (
        <LinkField
          document={document}
          // An override set to null takes the link away; without an override the component's link shows.
          value={(overridden ? (value && typeof value === "object" ? value : undefined) : node.link) as { to: string; new_tab?: true } | undefined}
          disabled={disabled}
          inComponent
          nodeId={template.id.value}
          onCommit={(next) => onSet(key, next)}
        />
      )}
      {isIcon && (
        <span className="lh-inspector-token-row">
          <span className="lh-icons-name">{node.icon?.name}</span>
          {swapIcon ? (
            <button
              type="button"
              id={id}
              className="lh-inspector-button"
              // The row's label would take the place of the button's own words.
              aria-label={`${t("icons.swap")}: ${overrideFieldLabel(component, key)}`}
              disabled={disabled}
              onClick={() => swapIcon({ kind: "instance", instanceId, key })}
            >
              {t("icons.swap")}
            </button>
          ) : null}
        </span>
      )}
      {isPaint && (
        <ColourField
          id={id}
          name={overrideFieldLabel(component, key)}
          value={readPaint(value) ?? readPaint(drawn?.effective_paint)}
          placeholder={t("instInsp.inheritedColour")}
          disabled={disabled}
          onChange={({ r, g, b, a }) => onSet(key, { solid: { r, g, b, a } })}
        />
      )}
      {(isFillToken || tokenProperty) && (
        <select
          id={id}
          className="lh-inspector-input"
          value={
            typeof (value as { token_id?: unknown } | undefined)?.token_id === "string"
              ? (value as { token_id: string }).token_id
              : ""
          }
          disabled={disabled}
          onChange={(e) => {
            const tid = e.currentTarget.value;
            if (!tid) onReset(key);
            else onSet(key, { token_id: tid });
          }}
        >
          <option value="">{t("instInsp.inheritedFromDefinition")}</option>
          {(tokenProperty
            ? tokensForField(document.tokens, tokenProperty, [(value as { token_id?: string } | undefined)?.token_id])
            : colorTokens.filter((token) => token.id.value === (value as { token_id?: string } | undefined)?.token_id || scopeAllows(token, "fill"))
          ).map((token) => (
            <option key={token.id.value} value={token.id.value}>
              {token.name}
            </option>
          ))}
        </select>
      )}
      {isVisible && (
        <label className="lh-check-target">
          <input
            id={id}
            type="checkbox"
            checked={typeof value === "boolean" ? value : (node.visible ?? true)}
            disabled={disabled}
            onChange={(e) => onSet(key, e.currentTarget.checked)}
          />
        </label>
      )}
      {isRadius && (
        <NumberField
          id={id}
          ariaLabel={overrideKeyLabel(component, key)}
          min={0}
          value={typeof value === "number" ? value : (drawn?.effective_radius ?? drawnRadius(node))}
          mixedPlaceholder={t("inspector.radiusMixed")}
          disabled={disabled}
          onCommit={(n) => onSet(key, n)}
        />
      )}
      {isOpacity && (
        <NumberField
          id={id}
          ariaLabel={overrideKeyLabel(component, key)}
          min={0}
          max={100}
          value={Math.round(layerOpacity({ opacity: value ?? node.opacity }) * 10000) / 100}
          disabled={disabled}
          onCommit={(n) => onSet(key, Math.round(n * 100) / 10000)}
          onInvalid={() => onError(t("inspector.error.layerOpacity"))}
        />
      )}
      {isTextAlign && (
        <TextAlignSelect
          id={id}
          value={TEXT_ALIGNS.find((align) => align === value) ?? null}
          emptyLabel={t(overridden ? "inspector.textAlign.auto" : "instInsp.inheritedFromDefinition")}
          disabled={disabled}
          onChange={(align) => (align ? onSet(key, align) : onReset(key))}
        />
      )}
      {isLineHeight && (
        <NumberField
          id={id}
          ariaLabel={overrideKeyLabel(component, key)}
          min={MIN_LINE_HEIGHT}
          max={MAX_COORDINATE}
          value={typeof value === "number" ? value : null}
          mixedPlaceholder={t(overridden ? "inspector.lineHeight.auto" : "instInsp.inheritedFromDefinition")}
          disabled={disabled}
          onCommit={(n) => onSet(key, n)}
          onInvalid={() => onError(t("inspector.error.lineHeight", { min: MIN_LINE_HEIGHT }))}
        />
      )}
      {isLetterSpacing && (
        <NumberField
          id={id}
          ariaLabel={overrideKeyLabel(component, key)}
          min={-MAX_COORDINATE}
          max={MAX_COORDINATE}
          value={typeof value === "number" ? value : null}
          mixedPlaceholder={t(overridden ? "inspector.lineHeight.auto" : "instInsp.inheritedFromDefinition")}
          disabled={disabled}
          onCommit={(n) => onSet(key, n)}
          onInvalid={() => onError(t("inspector.error.letterSpacing"))}
        />
      )}
    </OverrideRow>
    {iconLabel !== null && (
      <div className="lh-inspector-row" data-testid="instance-icon-label-row">
        <label htmlFor={`${id}-label`}>{t("icons.label")}</label>
        <IconLabelField
          id={`${id}-label`}
          value={iconLabel}
          disabled={disabled}
          onCommit={(text) => {
            const trimmed = text.trim();
            if (trimmed === iconLabel.trim()) return;
            const next = structuredClone(value) as { icon: Record<string, unknown> };
            if (trimmed) next.icon.label = trimmed;
            else delete next.icon.label;
            onSet(key, next);
          }}
        />
      </div>
    )}
    </React.Fragment>
  );
};
