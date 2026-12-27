import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { MAX_SET_AXES, setOfComponent, type ApplyResult, type CommandResult, type Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";
import { combineOperations, combineProblems, draftSet, gridMoves, proposeCombine, type CombineDraft, type CombineProblem } from "./variantSetEdits.ts";
import "./variantSets.css";

export interface CombineVariantsDialogProps {
  document: Document;
  /** Components that are ticked when the dialog opens. */
  initial: readonly string[];
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onClose: () => void;
  /** After the set is made, with its name. */
  onDone: (message: string) => void;
  onError: (message: string) => void;
}

interface Edits {
  name?: string;
  axes?: string[];
  values: Record<string, Array<string | undefined>>;
}

/**
 * Making a set out of components: which ones, what the set and its axes are called and which values each has. What the
 * names say is filled in; whatever stands in the way is listed before anything happens.
 */
export const CombineVariantsDialog: React.FC<CombineVariantsDialogProps> = ({ document, initial, onCommand, onClose, onDone, onError }) => {
  const { t } = useI18n();
  const id = React.useId();
  const free = document.components.filter((component) => !setOfComponent(document.component_sets, component.id.value));
  const [ticked, setTicked] = React.useState<ReadonlySet<string>>(() => new Set(initial));
  const [edits, setEdits] = React.useState<Edits>({ values: {} });
  const [move, setMove] = React.useState(true);
  const chosen = free.filter((component) => ticked.has(component.id.value));
  const proposed = proposeCombine(chosen, (position) => t("sets.axisDefault", { position }));
  const axes = edits.axes ?? proposed.axes;
  const draft: CombineDraft = {
    name: edits.name ?? proposed.name,
    axes,
    rows: proposed.rows.map((row) => ({ ...row, values: axes.map((_, at) => edits.values[row.componentId]?.[at] ?? row.values[at] ?? "") })),
  };
  const problems = combineProblems(document, draft);
  const moves = problems.length === 0 ? gridMoves(document, draftSet(draft, "draft")) : null;

  const axisLabel = (axis: number) => draft.axes[axis]?.trim() || t("sets.axisDefault", { position: axis + 1 });
  const said = (problem: CombineProblem): string => {
    switch (problem.kind) {
      case "few":
        return t("sets.problem.few");
      case "setName":
        return t("sets.problem.name");
      case "axisName":
        return t("sets.problem.axisName", { position: problem.axis + 1 });
      case "axisTwice":
        return t("sets.problem.axisTwice", { name: problem.name });
      case "value":
        return t("sets.problem.value", { component: draft.rows[problem.row]!.name, axis: axisLabel(problem.axis) });
      case "long":
        return t("sets.problem.long");
      case "same":
        return t("sets.problem.same", { first: problem.first, second: problem.second });
      case "ruleAxis":
        return t("sets.problem.ruleAxis", { component: problem.component, axis: problem.axis });
      case "variants":
        return t("sets.problem.variants", { max: problem.max });
      case "layers":
        return t("sets.problem.layers", { max: problem.max });
      default:
        return problem.message;
    }
  };

  const write = (componentId: string, axis: number, value: string) =>
    setEdits((current) => {
      const values = [...(current.values[componentId] ?? [])];
      values[axis] = value;
      return { ...current, values: { ...current.values, [componentId]: values } };
    });

  const combine = () => {
    if (problems.length > 0) return;
    const { operations } = combineOperations(document, draft, move);
    const applied = onCommand({ expected_revision: document.manifest.revision, operations });
    if (!applied.ok) return onError(commandErrorText(applied.error));
    onDone(t("sets.combined", { name: draft.name.trim(), count: draft.rows.length }));
  };

  return (
    <ConfirmDialog
      open
      size="medium"
      onClose={onClose}
      title={t("sets.combine.title")}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("complib.removeAxisCancel")}
          </Button>
          <Button variant="primary" disabled={problems.length > 0} onClick={combine} data-testid="combine-confirm">
            {t("sets.combine.confirm")}
          </Button>
        </>
      }
    >
      <div className="lh-sets-form" data-testid="combine-variants">
        <Fieldset>
          <legend>{t("sets.combine.which")}</legend>
          <ul className="lh-sets-pick">
            {free.map((component) => (
              <li key={component.id.value}>
                <label>
                  <input
                    type="checkbox"
                    checked={ticked.has(component.id.value)}
                    onChange={(event) => {
                      const next = new Set(ticked);
                      if (event.currentTarget.checked) next.add(component.id.value);
                      else next.delete(component.id.value);
                      setTicked(next);
                    }}
                  />
                  <span dir="auto">{component.name}</span>
                </label>
              </li>
            ))}
          </ul>
        </Fieldset>

        {chosen.length >= 2 ? (
          <>
            <div className="lh-sets-field">
              <label htmlFor={`${id}-name`}>{t("sets.name")}</label>
              <input id={`${id}-name`} className="lh-inspector-input" value={draft.name} onChange={(event) => setEdits({ ...edits, name: event.currentTarget.value })} />
            </div>

            <Fieldset>
              <legend>{t("sets.axes")}</legend>
              {draft.axes.map((axis, at) => (
                <div key={at} className="lh-sets-line">
                  <input
                    className="lh-inspector-input"
                    aria-label={t("sets.axisName", { position: at + 1 })}
                    value={axis}
                    onChange={(event) => setEdits({ ...edits, axes: draft.axes.map((name, index) => (index === at ? event.currentTarget.value : name)) })}
                  />
                  {draft.axes.length > 1 ? (
                    <button
                      type="button"
                      className="lh-inspector-button"
                      onClick={() =>
                        setEdits({
                          ...edits,
                          axes: draft.axes.filter((_, index) => index !== at),
                          values: Object.fromEntries(draft.rows.map((row) => [row.componentId, row.values.filter((_, index) => index !== at)])),
                        })
                      }
                    >
                      {t("sets.removeAxis")}
                      <span className="lh-sr-only"> {axisLabel(at)}</span>
                    </button>
                  ) : null}
                </div>
              ))}
              {draft.axes.length < MAX_SET_AXES ? (
                <button type="button" className="lh-inspector-button" onClick={() => setEdits({ ...edits, axes: [...draft.axes, t("sets.axisDefault", { position: draft.axes.length + 1 })] })}>
                  {t("sets.addAxis")}
                </button>
              ) : null}
            </Fieldset>

            <Fieldset>
              <legend>{t("sets.values")}</legend>
              <ul className="lh-sets-rows">
                {draft.rows.map((row) => (
                  <li key={row.componentId}>
                    <span className="lh-sets-row-name" dir="auto">
                      {row.name}
                    </span>
                    <span className="lh-sets-line">
                      {row.values.map((value, at) => (
                        <input
                          key={at}
                          className="lh-inspector-input"
                          aria-label={t("sets.valueOf", { axis: axisLabel(at), component: row.name })}
                          placeholder={axisLabel(at)}
                          aria-invalid={value.trim() ? undefined : true}
                          value={value}
                          onChange={(event) => write(row.componentId, at, event.currentTarget.value)}
                        />
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </Fieldset>
          </>
        ) : null}

        {problems.length > 0 ? (
          <ul className="lh-sets-problems" role="status" data-testid="combine-problems">
            {problems.slice(0, 6).map((problem, at) => (
              <li key={at}>{said(problem)}</li>
            ))}
          </ul>
        ) : null}

        {moves && moves.frames > 0 ? (
          <label className="lh-sets-check">
            <input type="checkbox" checked={move} onChange={(event) => setMove(event.currentTarget.checked)} />
            <span>{t("sets.move", { count: moves.frames, pages: moves.pages.join(", ") })}</span>
          </label>
        ) : null}
        {moves && moves.stay > 0 ? <p className="lh-inspector-hint">{t("sets.stay", { count: moves.stay })}</p> : null}
      </div>
    </ConfirmDialog>
  );
};
