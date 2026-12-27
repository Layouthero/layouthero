import * as React from "react";
import { ColourField } from "../components/ColourField.tsx";
import { NumberField } from "../components/NumberField.tsx";
import {
  componentUsage,
  directKeys,
  documentInUse,
  effectiveArtworkTheme,
  resolveInstance,
  type ApplyResult,
  type CommandResult,
  type Document,
  MAX_COORDINATE,
  layerOpacity,
  MIN_LINE_HEIGHT,
  propertyKey,
  propertyTargets,
  TEXT_ALIGNS,
  type Node,
  type PreviewResult,
  type ResolvedInstanceNode,
  scopeAllows,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { EditComponentButton } from "./ComponentSource.tsx";
import { readPaint } from "./variantRule.ts";
import { OverrideRow } from "./OverrideRow.tsx";
import { InstancePropertiesPanel } from "./InstancePropertiesPanel.tsx";
import { InstanceNestedPanel, nestedParts } from "./InstanceNestedPanel.tsx";
import { InstanceSlotsPanel } from "./InstanceSlotsPanel.tsx";
import { TextAlignSelect } from "./TextParagraphFields.tsx";
import { InstanceSwapPanel } from "./InstanceSwapPanel.tsx";
import { InstanceSetControls } from "./InstanceSetControls.tsx";
import {
  detachInstanceCommand,
  overrideFieldLabel,
  overrideKeyLabel,
  relinkInstanceCommand,
  resetInstanceOverrideCommand,
  restoreDefaultVariantCommand,
  setInstanceOverrideCommand,
  setInstanceVariantCommand,
  type ComponentCommandResult,
} from "./componentCommand.ts";
import { IconSwapContext } from "./iconLibrary.ts";
import { tokensForField, variableKeyProperty } from "./variableEdits.ts";

export interface ComponentInstanceInspectorProps {
  document: Document;
  pageId: string;
  node: Node;
  disabled: boolean;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
}

/** The radius of a layer as it is drawn; null while its corners differ. */
function drawnRadius(drawn: ResolvedInstanceNode | undefined): number | null {
  if (drawn?.effective_radius != null) return drawn.effective_radius;
  const [first = 0, ...others] = drawn?.node.surface?.corners?.radii ?? [];
  return others.every((radius) => radius === first) ? first : null;
}

/** One text override. Typing stays local; Enter or blur commits one transaction, Escape reverts. */
const TextOverrideField: React.FC<{
  id: string;
  value: string;
  overridden: boolean;
  placeholder: string;
  disabled: boolean;
  onCommit: (value: string) => void;
  onClear: () => void;
}> = ({ id, value, overridden, placeholder, disabled, onCommit, onClear }) => {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft === value) return;
    if (draft === "") {
      if (overridden) onClear();
      return;
    }
    onCommit(draft);
  };
  return (
    <input
      id={id}
      className="lh-inspector-input"
      value={draft}
      data-idle={draft === value ? "" : undefined}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setDraft(value);
        }
      }}
    />
  );
};

/** The label of an icon swapped in an instance. Typing stays local; Enter or blur commits one override, Escape reverts. */
const IconLabelField: React.FC<{
  id: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}> = ({ id, value, disabled, onCommit }) => {
  const { t } = useI18n();
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft === value) return;
    onCommit(draft);
  };
  return (
    <input
      id={id}
      data-testid="instance-icon-label"
      className="lh-inspector-input"
      value={draft}
      maxLength={200}
      placeholder={t("icons.decorative")}
      disabled={disabled}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setDraft(value);
        }
      }}
    />
  );
};

export const ComponentInstanceInspector: React.FC<ComponentInstanceInspectorProps> = ({
  document,
  pageId,
  node,
  disabled,
  onCommand,
  onPreview,
  onError,
  onInfo,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const artworkTheme = effectiveArtworkTheme(document);
  // Under a pin the instance has the layers, variants and fields of the pinned release (DS11).
  const shown = documentInUse(document);
  const resolved = React.useMemo(
    () => resolveInstance(shown, node, artworkTheme),
    [shown, node, artworkTheme],
  );
  const sourceComp = node.component_ref
    ? shown.components.find((c) => c.id.value === node.component_ref!.value) ?? null
    : null;
  const replacementComp = sourceComp?.deprecation?.replacement_id
    ? (document.components.find((c) => c.id.value === sourceComp.deprecation!.replacement_id!.value) ?? null)
    : null;
  const usage = sourceComp ? componentUsage(document, sourceComp.id) : null;

  const runCmd = React.useCallback(
    (built: ComponentCommandResult, okMsg: string): boolean => {
      if (!built.ok) {
        onError(built.message);
        return false;
      }
      if (onPreview) {
        const prev = onPreview(built.batch);
        if (!prev.ok) {
          onError(prev.error.message);
          return false;
        }
      }
      const res = onCommand(built.batch);
      if (!res.ok) {
        onError(res.error.message);
        return false;
      }
      onInfo(okMsg);
      return true;
    },
    [onCommand, onPreview, onError, onInfo],
  );

  // V5-F09: the swap of an icon opens the icons of the library.
  const swapIcon = React.useContext(IconSwapContext);

  const colorTokens = React.useMemo(
    () => document.tokens.filter((t) => t.kind.kind === "color"),
    [document.tokens],
  );

  const handleVariantChange = (axisName: string, value: string) => {
    const kept = Object.keys(node.overrides).length;
    const built = setInstanceVariantCommand({
      document,
      pageId,
      instanceId: node.id.value,
      variant: { [axisName]: value },
    });
    const said =
      kept > 0
        ? t("instInsp.msg.variantKept", { axis: axisName, value, count: kept })
        : t("instInsp.msg.variant", { axis: axisName, value });
    // Chosen by hand: the token lets the axis go in the same step.
    const token = node.variant_tokens?.[axisName];
    if (!token || !built.ok) {
      runCmd(built, said);
      return;
    }
    const name = document.tokens.find((item) => item.id.value === token)?.name ?? token;
    runCmd(
      { ...built, batch: { ...built.batch, operations: [...built.batch.operations, variantTokenOperation(axisName, null)] } },
      `${said} ${t("editor.detachedTokens", { names: name })}`,
    );
  };

  const variantTokenOperation = (axisName: string, tokenId: string | null): CanvasBatch["operations"][number] => {
    const next = { ...node.variant_tokens };
    if (tokenId) next[axisName] = tokenId;
    else delete next[axisName];
    return { kind: "UpdateNode", id: node.id, patch: { variant_tokens: Object.keys(next).length > 0 ? next : null } };
  };

  /** Tokens that can name a value of an axis: a text, or on and off. */
  const variantTokens = document.tokens.filter((token) => token.kind.kind === "text" || token.kind.kind === "boolean");

  const handleSetVariant = (axis: string, value: string) => {
    runCmd(
      { ok: true, batch: { expected_revision: document.manifest.revision, operations: [{ kind: "SetInstanceVariant", instance_id: node.id, variant: { [axis]: value } }] } },
      t("instInsp.msg.variant", { axis, value }),
    );
  };

  const handleRestoreVariant = () => {
    runCmd(
      restoreDefaultVariantCommand({ document, pageId, instanceId: node.id.value }),
      t("instInsp.msg.variantRestored"),
    );
  };

  const handleRelink = (targetId: string) => {
    if (!targetId) return;
    runCmd(
      relinkInstanceCommand({ document, instanceId: node.id.value, targetComponentId: targetId }),
      t("instInsp.msg.relinked"),
    );
  };

  /** The key of a value in words: a property by its name. */
  const spoken = (key: string): string => {
    const own = sourceComp?.properties?.find((property) => propertyKey(property) === key);
    if (own) return own.name;
    const inner = key.includes("/") && sourceComp ? nestedParts(shown, sourceComp, node) : null;
    const field = inner && [...inner.shown, ...inner.other].flatMap((target) => target.fields).find((item) => item.full_key === key);
    return field ? field.name : key;
  };

  const handleSetOverride = (key: string, value: unknown) => {
    runCmd(
      setInstanceOverrideCommand({
        document,
        pageId,
        instanceId: node.id.value,
        key,
        value,
      }),
      t("instInsp.msg.override", { key: spoken(key) }),
    );
  };

  const handleResetOverride = (key?: string) => {
    runCmd(
      resetInstanceOverrideCommand({
        document,
        instanceId: node.id.value,
        key: key ?? null,
      }),
      key ? t("instInsp.msg.resetKey", { key: spoken(key) }) : t("instInsp.msg.resetAll"),
    );
  };

  const handleResetNested = (keys: string[], named: string) => {
    runCmd(resetInstanceOverrideCommand({ document, instanceId: node.id.value, key: keys }), t("instInsp.msg.resetKey", { key: spoken(named) }));
  };

  const handleDetach = () => {
    runCmd(
      detachInstanceCommand({
        document,
        instanceId: node.id.value,
      }),
      t("instInsp.msg.detached"),
    );
  };

  /** The layer that an allowed value belongs to, as this instance draws it: what it shows while the value is inherited. */
  const drawnFor = (key: string) =>
    resolved.resolved_nodes.find((item) => key.startsWith(`${item.template_node_id.value}.`)) ??
    resolved.resolved_nodes.find((item) => item.template_node_id.value === sourceComp?.root_node_id.value);

  const activeOverrideCount = Object.keys(node.overrides).length;
  /** With properties or shown parts of its own, the component says what is common; the rest is folded. */
  const curated = (sourceComp?.properties?.length ?? 0) > 0 || (sourceComp?.nested_properties?.length ?? 0) > 0;
  // A value a property sets is filled in there; a direct one on the same layer wins and so stays in sight.
  const driven = new Set(
    (sourceComp?.properties ?? []).flatMap((property) =>
      propertyTargets(property).flatMap((target) => {
        const keys = directKeys(sourceComp!, target);
        return [...keys.value, ...keys.bound];
      }),
    ),
  );
  const rows = (sourceComp?.overrides_whitelist ?? []).filter((key) => !curated || !driven.has(key) || Object.prototype.hasOwnProperty.call(node.overrides, key));
  const others = sourceComp && curated ? nestedParts(shown, sourceComp, node) : { shown: [], other: [], orphaned: [] };
  const elsewhere = new Set([...(sourceComp?.properties ?? []).map(propertyKey), ...others.shown.flatMap((target) => target.fields.map((field) => field.full_key))]);
  const otherCount = Object.keys(node.overrides).filter((key) => !elsewhere.has(key)).length;
  // UX11: overrides keep winning over the selected variant; report where they hide a variant value.
  const shadowedVariantKeys = React.useMemo(() => {
    if (!sourceComp) return [] as string[];
    const matched = (sourceComp.variants ?? []).find(
      (v) =>
        Object.keys(v.combination).length === Object.keys(resolved.variant).length &&
        Object.entries(v.combination).every(([k, val]) => resolved.variant[k] === val),
    );
    if (!matched) return [] as string[];
    return Object.keys(node.overrides).filter((k) => Object.prototype.hasOwnProperty.call(matched.properties, k));
  }, [sourceComp, resolved.variant, node.overrides]);

  return (
    <InspectorSection id="instance" title={t("instInsp.title")} open>
    <div className="lh-instance-inspector" data-testid="instance-inspector">
      <div className="lh-inspector-field">
        {sourceComp ? (
          <p className="lh-inspector-hint" data-testid="instance-source-info">
            <strong>{sourceComp.name}</strong>
            {sourceComp.group ? ` · ${sourceComp.group}` : ""}
            {" · "}
            {usage ? t("instInsp.instances", { count: usage.instance_ids.length }) : ""}
          </p>
        ) : (
          <div data-testid="instance-missing-source">
            <p className="lh-inspector-status lh-inspector-status--error" role="alert">
              {t("instInsp.missingSource", { ref: node.component_ref?.value ?? t("instInsp.none") })}
            </p>
            <p className="lh-inspector-hint">{t("instInsp.missingSourceKept")}</p>
            {document.components.length > 0 && (
              <div className="lh-inspector-field">
                <label htmlFor={`${idPrefix}-relink`}>{t("instInsp.relinkLabel")}</label>
                <select
                  id={`${idPrefix}-relink`}
                  className="lh-inspector-input"
                  value=""
                  disabled={disabled}
                  onChange={(e) => handleRelink(e.currentTarget.value)}
                >
                  <option value="">{t("instInsp.relinkPlaceholder")}</option>
                  {document.components.map((c) => (
                    <option key={c.id.value} value={c.id.value}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
      </div>

      {sourceComp && <EditComponentButton componentId={sourceComp.id.value} />}

      {sourceComp?.deprecation && (
        <div className="lh-inspector-field" data-testid="instance-deprecation" role="status">
          <p className="lh-library-warning">
            {t("instInsp.deprecated", { date: sourceComp.deprecation.date, message: sourceComp.deprecation.message })}
          </p>
          {replacementComp ? (
            <p className="lh-inspector-hint" data-testid="instance-replacement">
              {t("dep.recommendedReplacement")} <strong>{replacementComp.name}</strong>
              {t("instInsp.replacementPost")}
            </p>
          ) : (
            <p className="lh-inspector-hint">{t("instInsp.noReplacement")}</p>
          )}
        </div>
      )}

      {resolved.diagnostics.length > 0 && (
        <div className="lh-inspector-field" data-testid="instance-diagnostics">
          {resolved.diagnostics.map((d, idx) => (
            <p
              key={`${d.code}-${idx}`}
              className="lh-inspector-status lh-inspector-status--error"
              role="alert"
              title={`${d.code}: ${d.message}`}
            >
              {t(`instDiag.${d.code}`, { key: d.key && sourceComp ? overrideKeyLabel(sourceComp, d.key) : (d.key ?? "") })}
            </p>
          ))}
        </div>
      )}

      {sourceComp && resolved.diagnostics.some((d) => d.code === "invalid_variant" && !d.key) && (
        <div className="lh-inspector-field" data-testid="instance-variant-recovery">
          <p className="lh-inspector-hint">
            {t("instInsp.variantUnavailable", { variant: JSON.stringify(node.variant ?? {}) })}
          </p>
          <button type="button" className="lh-inspector-button" disabled={disabled} onClick={handleRestoreVariant}>
            {t("instInsp.restoreVariant")}
          </button>
        </div>
      )}

      {sourceComp && shadowedVariantKeys.length > 0 && (
        <p className="lh-inspector-hint" data-testid="instance-override-report">
          {t("instInsp.overrideShadows", {
            keys: shadowedVariantKeys.map((k) => overrideKeyLabel(sourceComp, k)).join(", "),
          })}
        </p>
      )}

      {sourceComp && <InstanceSetControls document={document} node={node} disabled={disabled} onChange={handleSetVariant} />}

      {sourceComp && (sourceComp.variant_axes?.length ?? 0) > 0 && (
        <div className="lh-inspector-rows" data-testid="instance-variant-controls" role="group" aria-label={t("instInsp.variants")}>
          {sourceComp.variant_axes!.map((axis) => (
            <React.Fragment key={axis.name}>
            <div className="lh-inspector-row">
              <label htmlFor={`${idPrefix}-var-${axis.name}`}>{axis.name}</label>
              {axis.switch_on !== undefined && axis.values.length === 2 ? (
                <span className="lh-inspector-token-row">
                  <label className="lh-check-target">
                    <input
                      id={`${idPrefix}-var-${axis.name}`}
                      data-variant-axis={axis.name}
                      type="checkbox"
                      checked={(resolved.variant[axis.name] ?? axis.default_value ?? axis.values[0]) === axis.switch_on}
                      disabled={disabled}
                      onChange={(e) => handleVariantChange(axis.name, e.currentTarget.checked ? axis.switch_on! : axis.values.find((v) => v !== axis.switch_on)!)}
                    />
                  </label>
                </span>
              ) : (
                <select
                  id={`${idPrefix}-var-${axis.name}`}
                  data-variant-axis={axis.name}
                  className="lh-inspector-input"
                  value={resolved.variant[axis.name] ?? axis.default_value ?? axis.values[0] ?? ""}
                  disabled={disabled}
                  onChange={(e) => handleVariantChange(axis.name, e.currentTarget.value)}
                >
                  {axis.values.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {variantTokens.length > 0 || node.variant_tokens?.[axis.name] ? (
              <div className="lh-inspector-row">
                <label htmlFor={`${idPrefix}-var-token-${axis.name}`}>{t("instInsp.variantToken", { axis: axis.name })}</label>
                <select
                  id={`${idPrefix}-var-token-${axis.name}`}
                  data-variant-token={axis.name}
                  className="lh-inspector-input"
                  value={node.variant_tokens?.[axis.name] ?? ""}
                  disabled={disabled}
                  onChange={(e) =>
                    runCmd(
                      { ok: true, instanceId: node.id.value, componentId: sourceComp.id.value, batch: { expected_revision: document.manifest.revision, operations: [variantTokenOperation(axis.name, e.currentTarget.value || null)] } },
                      t("instInsp.msg.variantToken", { axis: axis.name }),
                    )
                  }
                >
                  <option value="">{t("inspector.variables.none")}</option>
                  {variantTokens.map((token) => (
                    <option key={token.id.value} value={token.id.value}>
                      {token.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            {resolved.diagnostics.some((d) => d.code === "invalid_variant" && d.key === axis.name) ? (
              <p className="lh-inspector-hint" data-testid="instance-variant-token-problem" role="status">
                {t("instInsp.variantTokenProblem", { axis: axis.name })}
              </p>
            ) : null}
            </React.Fragment>
          ))}
        </div>
      )}

      {sourceComp && (sourceComp.properties?.length ?? 0) > 0 && (
        <InstancePropertiesPanel
          document={shown}
          component={sourceComp}
          node={node}
          resolved={resolved}
          disabled={disabled}
          onSet={handleSetOverride}
          onReset={handleResetOverride}
        />
      )}

      {sourceComp && curated && (
        <InstanceNestedPanel part="shown" document={shown} component={sourceComp} node={node} disabled={disabled} onSet={handleSetOverride} onReset={handleResetNested} />
      )}

      {sourceComp && !curated && (
        <InstanceNestedPanel document={shown} component={sourceComp} node={node} disabled={disabled} onSet={handleSetOverride} onReset={handleResetNested} />
      )}

      {sourceComp && (sourceComp.slots?.length ?? 0) > 0 && (
        <InstanceSlotsPanel
          document={document}
          pageId={pageId}
          node={node}
          component={sourceComp}
          disabled={disabled}
          run={runCmd}
        />
      )}

      {sourceComp && !curated && (
        <div className="lh-inspector-rows" data-testid="instance-overrides-controls">
          <div className="lh-inspector-token-row lh-inspector-subhead">
            <span className="lh-inspector-group-label">
              {t("instInsp.overrides", { active: activeOverrideCount, total: new Set([...sourceComp.overrides_whitelist, ...Object.keys(node.overrides)]).size })}
            </span>
            {activeOverrideCount > 0 && (
              <button
                type="button"
                className="lh-inspector-button lh-surface-quiet"
                disabled={disabled}
                title={t("instInsp.resetAll")}
                aria-label={t("instInsp.resetAll")}
                onClick={() => handleResetOverride()}
              >
                {t("instInsp.reset")}
              </button>
            )}
          </div>
          {rows.length === 0 ? (
            <p className="lh-inspector-hint">{t("instInsp.noOverrides")}</p>
          ) : (
            rows.map((key) => {
              const isOverridden = Object.prototype.hasOwnProperty.call(node.overrides, key);
              const currentVal = node.overrides[key];
              const drawn = drawnFor(key);
              const isTextChars = key === "text.characters" || key.endsWith(".text.characters");
              const isPaint = key === "paint" || key.endsWith(".paint");
              const tokenProperty = variableKeyProperty(key);
              const isFillToken =
                key === "token_bindings.fill" || key.endsWith(".token_bindings.fill");
              const isVisible = key === "visible" || (key.endsWith(".visible") && !tokenProperty);
              const isRadius = key === "radius" || key.endsWith(".radius");
              const isTextAlign = key === "text.align" || key.endsWith(".text.align");
              const isLineHeight = key === "text.line_height" || key.endsWith(".text.line_height");
              const isLetterSpacing = key === "text.letter_spacing" || key.endsWith(".text.letter_spacing");
              const isOpacity = key === "opacity" || key.endsWith(".opacity");
              const isIcon = key === "icon" || key.endsWith(".icon");
              // The component also allows values this panel has no control for (a whole layout, a font id).
              const hasControl = isIcon || isTextChars || isPaint || isFillToken || tokenProperty !== null || isVisible || isRadius || isTextAlign || isLineHeight || isLetterSpacing || isOpacity;
              if (!hasControl && !isOverridden) return null;
              // A label for a swapped icon: only while the instance uses another icon than the component's.
              // It is a row of its own below the icon row, with the same two edges as the other rows.
              const iconLabel = isIcon && isOverridden && currentVal && typeof currentVal === "object" && !Array.isArray(currentVal)
                ? (() => {
                    const drawing = (currentVal as { icon?: { set?: unknown; name?: unknown; label?: unknown } }).icon;
                    const templateIcon = drawn ? sourceComp?.nodes.find((item) => item.id.value === drawn.template_node_id.value)?.icon : undefined;
                    return drawing && drawn?.node.icon && templateIcon && (drawing.set !== templateIcon.set || drawing.name !== templateIcon.name)
                      ? typeof drawing.label === "string" ? drawing.label : ""
                      : null;
                  })()
                : null;

              return (
                <React.Fragment key={key}>
                <OverrideRow
                  data-override-key={key}
                  htmlFor={`${idPrefix}-ov-${key}`}
                  name={overrideFieldLabel(sourceComp, key)}
                  state={isOverridden ? t("instInsp.overridden") : t("instInsp.inherited")}
                  reset={isOverridden ? { label: t("instInsp.resetKey", { key: overrideKeyLabel(sourceComp, key) }), disabled, onReset: () => handleResetOverride(key) } : null}
                >
                  {isTextChars && (
                    <TextOverrideField
                      id={`${idPrefix}-ov-${key}`}
                      value={typeof currentVal === "string" ? currentVal : ""}
                      overridden={isOverridden}
                      placeholder={drawn?.node.text?.characters ?? t("instInsp.inheritedText")}
                      disabled={disabled}
                      onCommit={(v) => handleSetOverride(key, v)}
                      onClear={() => handleResetOverride(key)}
                    />
                  )}
                  {isIcon && (
                    <span className="lh-inspector-token-row">
                      <span className="lh-icons-name">{drawn?.node.icon?.name}</span>
                      {swapIcon ? (
                        <button
                          type="button"
                          id={`${idPrefix}-ov-${key}`}
                          className="lh-inspector-button"
                          // The row's label would take the place of the button's own words.
                          aria-label={`${t("icons.swap")}: ${overrideFieldLabel(sourceComp, key)}`}
                          disabled={disabled}
                          onClick={() => swapIcon({ kind: "instance", instanceId: node.id.value, key })}
                        >
                          {t("icons.swap")}
                        </button>
                      ) : null}
                    </span>
                  )}
                  {isPaint && (
                    <ColourField
                      id={`${idPrefix}-ov-${key}`}
                      name={overrideFieldLabel(sourceComp, key)}
                      value={readPaint(currentVal) ?? readPaint(drawn?.effective_paint)}
                      placeholder={t("instInsp.inheritedColour")}
                      disabled={disabled}
                      onChange={({ r, g, b, a }) => handleSetOverride(key, { solid: { r, g, b, a } })}
                    />
                  )}
                  {(isFillToken || tokenProperty) && (
                    <select
                      id={`${idPrefix}-ov-${key}`}
                      className="lh-inspector-input"
                      value={
                        typeof (currentVal as { token_id?: unknown } | undefined)?.token_id === "string"
                          ? (currentVal as { token_id: string }).token_id
                          : ""
                      }
                      disabled={disabled}
                      onChange={(e) => {
                        const tid = e.currentTarget.value;
                        if (!tid) {
                          handleResetOverride(key);
                        } else {
                          handleSetOverride(key, { token_id: tid });
                        }
                      }}
                    >
                      <option value="">{t("instInsp.inheritedFromDefinition")}</option>
                      {(tokenProperty
                        ? tokensForField(document.tokens, tokenProperty, [(currentVal as { token_id?: string } | undefined)?.token_id])
                        : colorTokens.filter((t) => t.id.value === (currentVal as { token_id?: string } | undefined)?.token_id || scopeAllows(t, "fill"))
                      ).map((t) => (
                        <option key={t.id.value} value={t.id.value}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {isVisible && (
                    <label className="lh-check-target">
                      <input
                        id={`${idPrefix}-ov-${key}`}
                        type="checkbox"
                        checked={typeof currentVal === "boolean" ? currentVal : (drawn?.node.visible ?? true)}
                        disabled={disabled}
                        onChange={(e) => handleSetOverride(key, e.currentTarget.checked)}
                      />
                    </label>
                  )}
                  {isRadius && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={0}
                      value={typeof currentVal === "number" ? currentVal : drawnRadius(drawn)}
                      mixedPlaceholder={t("inspector.radiusMixed")}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, n)}
                    />
                  )}
                  {isOpacity && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={0}
                      max={100}
                      value={Math.round(layerOpacity({ opacity: currentVal ?? drawn?.node.opacity }) * 10000) / 100}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, Math.round(n * 100) / 10000)}
                      onInvalid={() => onError(t("inspector.error.layerOpacity"))}
                    />
                  )}
                  {isTextAlign && (
                    <TextAlignSelect
                      id={`${idPrefix}-ov-${key}`}
                      value={TEXT_ALIGNS.find((align) => align === currentVal) ?? null}
                      emptyLabel={t(isOverridden ? "inspector.textAlign.auto" : "instInsp.inheritedFromDefinition")}
                      disabled={disabled}
                      onChange={(align) => (align ? handleSetOverride(key, align) : handleResetOverride(key))}
                    />
                  )}
                  {isLineHeight && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={MIN_LINE_HEIGHT}
                      max={MAX_COORDINATE}
                      value={typeof currentVal === "number" ? currentVal : null}
                      mixedPlaceholder={t(isOverridden ? "inspector.lineHeight.auto" : "instInsp.inheritedFromDefinition")}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, n)}
                      onInvalid={() => onError(t("inspector.error.lineHeight", { min: MIN_LINE_HEIGHT }))}
                    />
                  )}
                  {isLetterSpacing && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={-MAX_COORDINATE}
                      max={MAX_COORDINATE}
                      value={typeof currentVal === "number" ? currentVal : null}
                      mixedPlaceholder={t(isOverridden ? "inspector.lineHeight.auto" : "instInsp.inheritedFromDefinition")}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, n)}
                      onInvalid={() => onError(t("inspector.error.letterSpacing"))}
                    />
                  )}
                </OverrideRow>
                {iconLabel !== null && (
                  <div className="lh-inspector-row" data-testid="instance-icon-label-row">
                    <label htmlFor={`${idPrefix}-ov-${key}-label`}>{t("icons.label")}</label>
                    <IconLabelField
                      id={`${idPrefix}-ov-${key}-label`}
                      value={iconLabel}
                      disabled={disabled}
                      onCommit={(text) => {
                        const trimmed = text.trim();
                        if (trimmed === iconLabel.trim()) return;
                        const next = structuredClone(currentVal) as { icon: Record<string, unknown> };
                        if (trimmed) next.icon.label = trimmed;
                        else delete next.icon.label;
                        handleSetOverride(key, next);
                      }}
                    />
                  </div>
                )}
                </React.Fragment>
              );
            })
          )}
        </div>
      )}

      {sourceComp && curated && (rows.length > 0 || others.other.length > 0 || others.orphaned.length > 0) && (
        <details className="lh-property-more" data-testid="instance-other-changes">
          <summary>{t("instInsp.otherChanges", { count: otherCount })}</summary>
        <div className="lh-inspector-rows" data-testid="instance-overrides-controls">
          <div className="lh-inspector-token-row lh-inspector-subhead">
            {activeOverrideCount > 0 && (
              <button
                type="button"
                className="lh-inspector-button lh-surface-quiet"
                disabled={disabled}
                title={t("instInsp.resetAll")}
                aria-label={t("instInsp.resetAll")}
                onClick={() => handleResetOverride()}
              >
                {t("instInsp.reset")}
              </button>
            )}
          </div>
          {rows.length === 0 ? null : (
            rows.map((key) => {
              const isOverridden = Object.prototype.hasOwnProperty.call(node.overrides, key);
              const currentVal = node.overrides[key];
              const drawn = drawnFor(key);
              const isTextChars = key === "text.characters" || key.endsWith(".text.characters");
              const isPaint = key === "paint" || key.endsWith(".paint");
              const tokenProperty = variableKeyProperty(key);
              const isFillToken =
                key === "token_bindings.fill" || key.endsWith(".token_bindings.fill");
              const isVisible = key === "visible" || (key.endsWith(".visible") && !tokenProperty);
              const isRadius = key === "radius" || key.endsWith(".radius");
              const isTextAlign = key === "text.align" || key.endsWith(".text.align");
              const isLineHeight = key === "text.line_height" || key.endsWith(".text.line_height");
              const isLetterSpacing = key === "text.letter_spacing" || key.endsWith(".text.letter_spacing");
              const isOpacity = key === "opacity" || key.endsWith(".opacity");
              // The component also allows values this panel has no control for (a whole layout, a font id).
              const hasControl = isTextChars || isPaint || isFillToken || tokenProperty !== null || isVisible || isRadius || isTextAlign || isLineHeight || isLetterSpacing || isOpacity;
              if (!hasControl && !isOverridden) return null;

              return (
                <OverrideRow
                  key={key}
                  data-override-key={key}
                  htmlFor={`${idPrefix}-ov-${key}`}
                  name={overrideFieldLabel(sourceComp, key)}
                  state={isOverridden ? t("instInsp.overridden") : t("instInsp.inherited")}
                  reset={isOverridden ? { label: t("instInsp.resetKey", { key: overrideKeyLabel(sourceComp, key) }), disabled, onReset: () => handleResetOverride(key) } : null}
                >
                  {isTextChars && (
                    <TextOverrideField
                      id={`${idPrefix}-ov-${key}`}
                      value={typeof currentVal === "string" ? currentVal : ""}
                      overridden={isOverridden}
                      placeholder={drawn?.node.text?.characters ?? t("instInsp.inheritedText")}
                      disabled={disabled}
                      onCommit={(v) => handleSetOverride(key, v)}
                      onClear={() => handleResetOverride(key)}
                    />
                  )}
                  {isPaint && (
                    <ColourField
                      id={`${idPrefix}-ov-${key}`}
                      name={overrideFieldLabel(sourceComp, key)}
                      value={readPaint(currentVal) ?? readPaint(drawn?.effective_paint)}
                      placeholder={t("instInsp.inheritedColour")}
                      disabled={disabled}
                      onChange={({ r, g, b, a }) => handleSetOverride(key, { solid: { r, g, b, a } })}
                    />
                  )}
                  {(isFillToken || tokenProperty) && (
                    <select
                      id={`${idPrefix}-ov-${key}`}
                      className="lh-inspector-input"
                      value={
                        typeof (currentVal as { token_id?: unknown } | undefined)?.token_id === "string"
                          ? (currentVal as { token_id: string }).token_id
                          : ""
                      }
                      disabled={disabled}
                      onChange={(e) => {
                        const tid = e.currentTarget.value;
                        if (!tid) {
                          handleResetOverride(key);
                        } else {
                          handleSetOverride(key, { token_id: tid });
                        }
                      }}
                    >
                      <option value="">{t("instInsp.inheritedFromDefinition")}</option>
                      {(tokenProperty ? tokensForField(document.tokens, tokenProperty) : colorTokens).map((t) => (
                        <option key={t.id.value} value={t.id.value}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                  {isVisible && (
                    <label className="lh-check-target">
                      <input
                        id={`${idPrefix}-ov-${key}`}
                        type="checkbox"
                        checked={typeof currentVal === "boolean" ? currentVal : (drawn?.node.visible ?? true)}
                        disabled={disabled}
                        onChange={(e) => handleSetOverride(key, e.currentTarget.checked)}
                      />
                    </label>
                  )}
                  {isRadius && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={0}
                      value={typeof currentVal === "number" ? currentVal : drawnRadius(drawn)}
                      mixedPlaceholder={t("inspector.radiusMixed")}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, n)}
                    />
                  )}
                  {isOpacity && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={0}
                      max={100}
                      value={Math.round(layerOpacity({ opacity: currentVal ?? drawn?.node.opacity }) * 10000) / 100}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, Math.round(n * 100) / 10000)}
                      onInvalid={() => onError(t("inspector.error.layerOpacity"))}
                    />
                  )}
                  {isTextAlign && (
                    <TextAlignSelect
                      id={`${idPrefix}-ov-${key}`}
                      value={TEXT_ALIGNS.find((align) => align === currentVal) ?? null}
                      emptyLabel={t(isOverridden ? "inspector.textAlign.auto" : "instInsp.inheritedFromDefinition")}
                      disabled={disabled}
                      onChange={(align) => (align ? handleSetOverride(key, align) : handleResetOverride(key))}
                    />
                  )}
                  {isLineHeight && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={MIN_LINE_HEIGHT}
                      max={MAX_COORDINATE}
                      value={typeof currentVal === "number" ? currentVal : null}
                      mixedPlaceholder={t(isOverridden ? "inspector.lineHeight.auto" : "instInsp.inheritedFromDefinition")}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, n)}
                      onInvalid={() => onError(t("inspector.error.lineHeight", { min: MIN_LINE_HEIGHT }))}
                    />
                  )}
                  {isLetterSpacing && (
                    <NumberField
                      id={`${idPrefix}-ov-${key}`}
                      ariaLabel={overrideKeyLabel(sourceComp, key)}
                      min={-MAX_COORDINATE}
                      max={MAX_COORDINATE}
                      value={typeof currentVal === "number" ? currentVal : null}
                      mixedPlaceholder={t(isOverridden ? "inspector.lineHeight.auto" : "instInsp.inheritedFromDefinition")}
                      disabled={disabled}
                      onCommit={(n) => handleSetOverride(key, n)}
                      onInvalid={() => onError(t("inspector.error.letterSpacing"))}
                    />
                  )}
                </OverrideRow>
              );
            })
          )}
        </div>
          <InstanceNestedPanel part="other" document={shown} component={sourceComp} node={node} disabled={disabled} onSet={handleSetOverride} onReset={handleResetNested} />
        </details>
      )}

      {sourceComp && (
        <InstanceSwapPanel
          document={document}
          node={node}
          component={sourceComp}
          disabled={disabled}
          suggestedTargetId={replacementComp?.id.value ?? null}
          run={runCmd}
        />
      )}

      {sourceComp && (
        <div className="lh-inspector-actions lh-inspector-actions--wide">
          <button
            type="button"
            className="lh-inspector-button"
            disabled={disabled}
            onClick={handleDetach}
          >
            {t("instInsp.detach")}
          </button>
        </div>
      )}
    </div>
    </InspectorSection>
  );
};
