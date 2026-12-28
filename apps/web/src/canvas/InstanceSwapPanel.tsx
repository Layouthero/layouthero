import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import * as React from "react";
import { useStateOf } from "../components/useStateOf.ts";
import { documentInUse, parseId, planInstanceSwap, setOfComponent, setsForInstance, variantSwitch, type Component, type Document, type Node } from "@layouthero/core";
import { migrationReasonText } from "../i18n/migrationReasons.ts";
import { changesText, choicesText, refusedChangeText } from "./changeWords.ts";
import { useI18n } from "../i18n/index.ts";
import { swapInstanceCommand, type ComponentCommandResult } from "./componentCommand.ts";
import { restingNames } from "./InstanceSetControls.tsx";

export interface InstanceSwapPanelProps {
  document: Document;
  node: Node;
  component: Component;
  disabled: boolean;
  /** Pre-selected target (e.g. the replacement of a deprecated component). */
  suggestedTargetId?: string | null;
  run: (built: ComponentCommandResult, okMsg: string) => boolean;
}

/** DS08: instance swap picker with a diff and a confirmation step for incompatible state. */
export const InstanceSwapPanel: React.FC<InstanceSwapPanelProps> = ({
  document,
  node,
  component,
  disabled,
  suggestedTargetId,
  run,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const confirmRef = React.useRef<HTMLButtonElement | null>(null);
  const candidates = document.components.filter((c) => c.id.value !== component.id.value);

  const chosenFor = JSON.stringify([node.id.value, component.id.value, suggestedTargetId]);
  const [targetId, setTargetId] = useStateOf(chosenFor, suggestedTargetId && candidates.some((c) => c.id.value === suggestedTargetId) ? suggestedTargetId : "");
  const [confirming, setConfirming] = useStateOf(chosenFor, false);

  React.useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const target = candidates.find((c) => c.id.value === targetId) ?? null;
  // Another variant of the same set is a change of variant: the command keeps the values, so nothing is compared.
  const own = setOfComponent(setsForInstance(document, component.id.value), component.id.value)?.set;
  const sibling = target && own?.members.some((member) => member.component_id.value === target.id.value) ? own : null;
  const switched = sibling && target ? variantSwitch(documentInUse(document), node, sibling, target) : null;
  const plan = React.useMemo(
    () => (targetId && !sibling ? planInstanceSwap(document, node, parseId(targetId)) : null),
    [document, node, targetId, sibling],
  );

  const doSwap = (confirm: boolean) => {
    if (!target) return;
    const ok = run(
      swapInstanceCommand({
        document,
        instanceId: node.id.value,
        targetComponentId: target.id.value,
        confirm,
      }),
      t("swap.msg.done", { name: target.name }),
    );
    if (ok) {
      setTargetId("");
    }
    setConfirming(false);
  };

  const option = (c: Component) => (
    <option key={c.id.value} value={c.id.value}>
      {c.name}
      {c.deprecation ? t("swap.deprecatedSuffix") : ""}
    </option>
  );

  if (candidates.length === 0) return null;
  /** The own changes the new component takes over, in words. */
  const kept = plan?.ok ? changesText(t, document, component, plan.value.diff.overrides.to) : null;
  return (
    <div className="lh-inspector-field" data-testid="instance-swap" role="group" aria-label={t("swap.aria")}>
      <div className="lh-inspector-row">
        <label htmlFor={`${idPrefix}-swap-target`}>{t("swap.target")}</label>
        <select
          id={`${idPrefix}-swap-target`}
          className="lh-inspector-input"
          value={targetId}
          disabled={disabled}
          onChange={(e) => {
            setTargetId(e.currentTarget.value);
            setConfirming(false);
          }}
        >
          <option value="">{t("migration.pick")}</option>
          {/* The variants of a set stand together, under its name. */}
          {candidates.filter((c) => !setOfComponent(document.component_sets, c.id.value)).map(option)}
          {(document.component_sets ?? []).map((set) => {
            const variants = candidates.filter((c) => setOfComponent(document.component_sets, c.id.value)?.set === set);
            return variants.length === 0 ? null : (
              <optgroup key={set.id.value} label={set.name}>
                {variants.map(option)}
              </optgroup>
            );
          })}
        </select>
      </div>

      {sibling && switched && target && (
        <div data-testid="swap-diff">
          <p className="lh-inspector-hint">{t("swap.component", { from: component.name, to: target.name })}</p>
          {switched.ok ? (
            <>
              <p className="lh-inspector-hint">{t("sets.swapKeeps", { name: sibling.name })}</p>
              {switched.value.resting.length > 0 ? (
                <p className="lh-inspector-hint">
                  {t("sets.resting", { count: switched.value.resting.length, names: restingNames(document, sibling, component, switched.value.resting) })}
                </p>
              ) : null}
              <button type="button" className="lh-inspector-button" disabled={disabled} onClick={() => doSwap(false)}>
                {t("swap.title")}
              </button>
            </>
          ) : (
            <div className="lh-inspector-status lh-inspector-status--error" role="alert">
              {migrationReasonText({ code: switched.code, params: switched.params, field: "slot", reason: switched.error, slot_problem: switched.problem })}
              <TechnicalDetails text={switched.error} />
            </div>
          )}
        </div>
      )}

      {plan && !plan.ok && (
        <div className="lh-inspector-status lh-inspector-status--error" role="alert">
          {t("swap.planFailed")}
          <TechnicalDetails text={plan.error} />
        </div>
      )}

      {plan && plan.ok && (
        <div data-testid="swap-diff">
          <p className="lh-inspector-hint">
            {t("swap.component", { from: component.name, to: target?.name ?? "" })}
          </p>
          <p className="lh-inspector-hint">
            {t("swap.variant", { from: choicesText(plan.value.diff.variant.from), to: choicesText(plan.value.diff.variant.to) })}
          </p>
          <p className="lh-inspector-hint">
            {kept ? t("swap.keeps", { names: kept }) : t("swap.keepsNone")}
          </p>
          {plan.value.mismatches.length > 0 && (
            <ul className="lh-library-warnings" data-testid="swap-mismatches">
              {plan.value.mismatches.map((m) => (
                <li key={m.field}>
                  {refusedChangeText(t, document, component, m, node.overrides)}
                </li>
              ))}
            </ul>
          )}
          {!confirming && (
            <button
              type="button"
              className="lh-inspector-button"
              disabled={disabled}
              onClick={() => (plan.value.requires_confirmation ? setConfirming(true) : doSwap(false))}
            >
              {plan.value.requires_confirmation ? t("swap.swapEllipsis") : t("swap.title")}
            </button>
          )}
          {confirming && (
            <div role="alertdialog" aria-label={t("swap.confirmAria")} className="lh-library-warning">
              <p>
                {t("swap.confirmBody", { count: plan.value.mismatches.length })}
              </p>
              <button
                ref={confirmRef}
                type="button"
                className="lh-inspector-button lh-inspector-button--danger"
                disabled={disabled}
                onClick={() => doSwap(true)}
              >
                {t("swap.confirm")}
              </button>
              <button type="button" className="lh-inspector-button" onClick={() => setConfirming(false)}>
                {t("sections.cancel")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
