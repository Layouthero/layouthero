import * as React from "react";
import {
  componentUsage,
  documentInUse,
  effectiveArtworkTheme,
  previewPushOverrides,
  resolveInstance,
  type ApplyResult,
  type CommandResult,
  type Document,
  propertyKey,
  type Node,
  type PreviewResult,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { EditComponentButton } from "./ComponentSource.tsx";
import { InstancePropertiesPanel } from "./InstancePropertiesPanel.tsx";
import { InstanceNestedPanel, nestedParts } from "./InstanceNestedPanel.tsx";
import { InstanceLookPanel } from "./InstanceLookPanel.tsx";
import type { Asset } from "../components/AssetPanel.tsx";
import { localizeCommandResult } from "../i18n/commandErrors.ts";
import { InstanceSlotsPanel } from "./InstanceSlotsPanel.tsx";
import { InstanceSwapPanel } from "./InstanceSwapPanel.tsx";
import { SelectAllInstances } from "./SelectAllInstances.tsx";
import { InstanceSetControls } from "./InstanceSetControls.tsx";
import { PushOverridesDialog } from "./PushOverridesDialog.tsx";
import { keyInWords } from "./pushWords.ts";
import { countDetachInstances, detachBatch, DetachDialog, hasNestedInstance } from "./detachMenu.tsx";
import {
  detachInstanceCommand,
  overrideKeyLabel,
  relinkInstanceCommand,
  resetInstanceOverrideCommand,
  restoreDefaultVariantCommand,
  setInstanceOverrideCommand,
  setInstanceVariantCommand,
  type ComponentCommandResult,
} from "./componentCommand.ts";

export interface ComponentInstanceInspectorProps {
  document: Document;
  pageId: string;
  node: Node;
  disabled: boolean;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onError: (msg: string) => void;
  onInfo: (msg: string) => void;
  assets?: readonly Asset[];
  /** A new file for a picture layer of the component: the asset and the value go in one undo step. */
  onReplaceInstancePicture?: (instanceId: string, key: string, file: File) => Promise<{ ok: boolean; error?: string }>;
  /** Selects the instances of the source component; for another page, opens that page. */
  onSelectInstances?: (pageId: string, ids: string[]) => void;
}

export const ComponentInstanceInspector: React.FC<ComponentInstanceInspectorProps> = ({
  document,
  pageId,
  node,
  disabled,
  onCommand,
  onPreview,
  onError,
  onInfo,
  assets,
  onReplaceInstancePicture,
  onSelectInstances,
}) => {
  const { t, tCount } = useI18n();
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
          const localized = localizeCommandResult(prev);
          if (!localized.ok) onError(localized.error.message);
          return false;
        }
      }
      const res = onCommand(built.batch);
      if (!res.ok) {
        const localized = localizeCommandResult(res);
        if (!localized.ok) onError(localized.error.message);
        return false;
      }
      onInfo(okMsg);
      return true;
    },
    [onCommand, onPreview, onError, onInfo],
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
    const name = document.tokens.find((item) => item.id.value === token)?.name;
    runCmd(
      { ...built, batch: { ...built.batch, operations: [...built.batch.operations, variantTokenOperation(axisName, null)] } },
      name ? `${said} ${t("editor.detachedTokens", { names: name })}` : said,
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

  /** The key of a value in words: a property by its name, a layer field by layer names. Never an id. */
  const spoken = (key: string): string => (sourceComp ? keyInWords(t, document, sourceComp, key, node.overrides) : t("instPush.field.field"));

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

  const handleResetOverride = (key?: string | string[]) => {
    const first = Array.isArray(key) ? key[0] : key;
    runCmd(
      resetInstanceOverrideCommand({
        document,
        instanceId: node.id.value,
        key: key ?? null,
      }),
      first ? t("instInsp.msg.resetKey", { key: spoken(first) }) : t("instInsp.msg.resetAll"),
    );
  };

  const handleSetMany = (entries: Array<readonly [string, unknown]>) => {
    runCmd(
      { ok: true, batch: { expected_revision: document.manifest.revision, operations: entries.map(([key, value]) => ({ kind: "SetOverride" as const, instance_id: node.id, key, value })) } },
      t("instInsp.msg.override", { key: t("instLook.title") }),
    );
  };

  const handleResetNested = (keys: string[], named: string) => {
    runCmd(resetInstanceOverrideCommand({ document, instanceId: node.id.value, key: keys }), t("instInsp.msg.resetKey", { key: spoken(named) }));
  };

  /** The push being shown: all of the instance's values, or the keys of one section of the look panel. */
  const [pushAsk, setPushAsk] = React.useState<readonly string[] | undefined>(undefined);
  const [pushOpen, setPushOpen] = React.useState(false);
  const askPush = (keys?: readonly string[]) => {
    setPushAsk(keys);
    setPushOpen(true);
  };
  const doPush = (keys?: readonly string[]) => {
    setPushOpen(false);
    // Only the values the preview says will be pushed count; the ones that stay on the instance do not.
    const preview = previewPushOverrides(document, node.id, keys);
    if (!preview.ok) return;
    runCmd(
      {
        ok: true,
        batch: {
          expected_revision: document.manifest.revision,
          operations: [{ kind: "PushOverrides" as const, instance_id: node.id, ...(keys ? { keys: [...keys] } : {}), confirm: true }],
        },
      },
      tCount("instPush.done", preview.values.length, { name: preview.componentName }),
    );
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

  /** Detach with everything inside asks first: every instance inside stops following too. */
  const [deepAsk, setDeepAsk] = React.useState(false);
  const deepAvailable = hasNestedInstance(document, pageId, [node.id.value]);
  const handleDetachDeep = () => {
    runCmd({ ok: true, batch: detachBatch(document, pageId, [node.id.value], true) }, t("instInsp.msg.detached"));
  };

  /** With properties or shown parts of its own, the component says what is common; the rest is folded. */
  const curated = (sourceComp?.properties?.length ?? 0) > 0 || (sourceComp?.nested_properties?.length ?? 0) > 0;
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
      {sourceComp?.description ? (
        <p className="lh-component-description" data-testid="component-description" dir="auto">
          {sourceComp.description}
        </p>
      ) : null}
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
      {sourceComp && onSelectInstances ? (
        <SelectAllInstances document={document} componentId={sourceComp.id.value} pageId={pageId} disabled={disabled} onSelect={onSelectInstances} />
      ) : null}

      {sourceComp && Object.keys(node.overrides).length > 0 && (
        <div className="lh-inspector-actions lh-inspector-actions--wide">
          <button
            type="button"
            className="lh-inspector-button"
            data-testid="inst-push-open"
            disabled={disabled}
            onClick={() => askPush()}
          >
            {t("instPush.push")}
          </button>
        </div>
      )}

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

      {sourceComp && (
        <InstanceLookPanel
          document={shown}
          component={sourceComp}
          node={node}
          disabled={disabled}
          assets={assets}
          onSet={handleSetOverride}
          onSetMany={handleSetMany}
          onReset={(keys) => handleResetOverride(keys)}
          onError={(msg) => onError(msg)}
          onPushSection={(keys) => askPush(keys)}
          {...(onReplaceInstancePicture ? { onReplacePicture: (key: string, file: File) => onReplaceInstancePicture(node.id.value, key, file) } : {})}
        />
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

      {sourceComp && curated && (
        <details className="lh-property-more" data-testid="instance-other-changes">
          <summary>{t("instInsp.otherChanges", { count: otherCount })}</summary>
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
          {deepAvailable ? (
            <button
              type="button"
              className="lh-inspector-button"
              disabled={disabled}
              onClick={() => setDeepAsk(true)}
            >
              {t("layers.menu.detachDeep")}
            </button>
          ) : null}
        </div>
      )}
      <DetachDialog
        open={deepAsk}
        count={countDetachInstances(document, pageId, [node.id.value], true)}
        onCancel={() => setDeepAsk(false)}
        onConfirm={() => {
          setDeepAsk(false);
          handleDetachDeep();
        }}
      />
    </div>
    {pushOpen && sourceComp && (
      <PushOverridesDialog
        document={document}
        instanceId={node.id.value}
        {...(pushAsk ? { keys: pushAsk } : {})}
        onClose={() => setPushOpen(false)}
        onPush={doPush}
      />
    )}
    </InspectorSection>
  );
};
