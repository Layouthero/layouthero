import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import {
  componentAtPath,
  findProperty,
  parseId,
  planInstanceMigration,
  propertyKey,
  sharedSet,
  type Component,
  type Document,
  type MigrationFieldMapEntry,
  type Node,
} from "@layouthero/core";
import { slotProblemText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { migrateInstancesCommand, type ComponentCommandResult } from "./componentCommand.ts";
import { restingNames } from "./InstanceSetControls.tsx";

export interface InstanceMigrationPanelProps {
  document: Document;
  /** Source component whose page instances are migrated. */
  component: Component;
  disabled?: boolean;
  run: (built: ComponentCommandResult, okMsg: string) => boolean;
}

const DROP = "__drop__";

function pageInstances(document: Document, componentId: string): Node[] {
  const out: Node[] = [];
  for (const page of document.manifest.pages) {
    for (const n of page.nodes) {
      if (n.kind === "instance" && n.component_ref?.value === componentId) out.push(n);
    }
  }
  return out;
}

/** How a person knows a stored key: the property's name, after the names of the parts it sits in. */
function fieldName(document: Document, component: Component, key: string): string {
  const path = key.split("/");
  const last = path.pop()!;
  const names: string[] = [];
  let owner = component;
  for (const segment of path) {
    const layer = owner.nodes.find((n) => n.id.value === segment);
    const inside = componentAtPath(owner, [segment], document.components, {});
    if (!layer || !inside) return key;
    names.push(layer.name);
    owner = inside;
  }
  return [...names, findProperty(owner, last)?.name ?? last].join(" · ");
}

/** DS13: dry-run migration review of all instances with one approval; unresolved conflicts block it. */
export const InstanceMigrationPanel: React.FC<InstanceMigrationPanelProps> = ({
  document,
  component,
  disabled = false,
  run,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const [targetId, setTargetId] = useStateOf(component.id.value, "");
  const [excluded, setExcluded] = useStateOf<Set<string>>(component.id.value, new Set());
  const [mapping, setMapping] = useStateOf<Record<string, string>>(component.id.value, {});

  const instances = pageInstances(document, component.id.value);
  const selected = instances.filter((n) => !excluded.has(n.id.value));
  const target = document.components.find((c) => c.id.value === targetId) ?? null;
  const fromKeys = [...new Set(selected.flatMap((n) => Object.keys(n.overrides)))].sort();
  // The value of an option is the key that will be stored; the person reads the name.
  const toFields = target
    ? [
        ...new Map([
          ...target.overrides_whitelist.map((key) => [key, key] as const),
          ...(target.properties ?? []).map((p) => [propertyKey(p), p.name] as const),
        ]),
      ].sort(([, a], [, b]) => a.localeCompare(b))
    : [];
  const fieldMap: MigrationFieldMapEntry[] = fromKeys.flatMap((from) => {
    const choice = mapping[from] ?? "";
    if (choice === "") return [];
    return [{ from, to: choice === DROP ? null : choice }];
  });

  const planResult = React.useMemo(
    () =>
      target && selected.length > 0
        ? planInstanceMigration(document, {
            instance_ids: selected.map((n) => parseId(n.id.value)),
            target_component_id: parseId(target.id.value),
            field_map: fieldMap,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document, target?.id.value, selected.map((n) => n.id.value).join("|"), JSON.stringify(fieldMap)],
  );
  const plan = planResult && planResult.ok ? planResult.value : null;
  const conflictCount = plan ? plan.instances.reduce((sum, item) => sum + item.conflicts.length, 0) : 0;

  // Between variants of one set the migration is a switch: what waits is said as the inspector says it.
  const set = target ? sharedSet(document, component.id.value, target.id.value) : null;

  const nodeName = (id: string) => instances.find((n) => n.id.value === id)?.name ?? id;

  if (instances.length === 0) {
    return (
      <div className="lh-library-form" data-testid="instance-migration">
        <p className="lh-inspector-hint">{t("migration.noInstances")}</p>
      </div>
    );
  }

  return (
    <div className="lh-library-form" data-testid="instance-migration" role="group" aria-label={t("migration.title")}>
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-mig-target`}>{t("migration.target")}</label>
        <select
          id={`${idPrefix}-mig-target`}
          className="lh-inspector-input"
          value={targetId}
          disabled={disabled}
          onChange={(e) => {
            setTargetId(e.currentTarget.value);
            setMapping({});
          }}
        >
          <option value="">{t("migration.pick")}</option>
          {document.components
            .filter((c) => c.id.value !== component.id.value)
            .map((c) => (
              <option key={c.id.value} value={c.id.value}>
                {c.name}
              </option>
            ))}
        </select>
      </div>

      {target && (
        <>
          {fromKeys.length > 0 && (
            <Fieldset className="lh-inspector-field">
              <legend className="lh-inspector-group-label">{t("migration.fieldMap")}</legend>
              {fromKeys.map((from) => (
                <div key={from} className="lh-inspector-token-row">
                  <label htmlFor={`${idPrefix}-map-${from}`}>{t("migration.field", { name: fieldName(document, component, from) })}</label>
                  <select
                    id={`${idPrefix}-map-${from}`}
                    className="lh-inspector-input"
                    value={mapping[from] ?? ""}
                    disabled={disabled}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      setMapping((cur) => ({ ...cur, [from]: v }));
                    }}
                  >
                    <option value="">{t("migration.keepName")}</option>
                    {toFields.map(([key, name]) => (
                      <option key={key} value={key}>
                        → {name}
                      </option>
                    ))}
                    <option value={DROP}>{t("migration.dropField")}</option>
                  </select>
                </div>
              ))}
            </Fieldset>
          )}

          <Fieldset className="lh-inspector-field">
            <legend className="lh-inspector-group-label">{t("migration.selected", { selected: selected.length, total: instances.length })}</legend>
            {instances.map((n) => (
              <div key={n.id.value} className="lh-library-check">
                <input
                  id={`${idPrefix}-inst-${n.id.value}`}
                  type="checkbox"
                  checked={!excluded.has(n.id.value)}
                  disabled={disabled}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    setExcluded((cur) => {
                      const next = new Set(cur);
                      if (checked) next.delete(n.id.value);
                      else next.add(n.id.value);
                      return next;
                    });
                  }}
                />
                <label htmlFor={`${idPrefix}-inst-${n.id.value}`}>{n.name}</label>
              </div>
            ))}
          </Fieldset>

          {planResult && !planResult.ok && (
            <div className="lh-inspector-status lh-inspector-status--error" role="alert">
              {t("migration.planFailed")}
              <TechnicalDetails text={planResult.error} />
            </div>
          )}

          {plan && (
            <div data-testid="migration-plan">
              <p className="lh-inspector-hint">
                {t("migration.plan", { count: plan.instances.length, name: target.name })}
              </p>
              <ul className="lh-library-list" aria-label={t("migration.review")}>
                {plan.instances.map((item) => (
                  <li key={item.instance_id} className="lh-library-token-item" data-testid="migration-item">
                    <span>
                      {nodeName(item.instance_id)}:{" "}
                      {JSON.stringify(
                        Object.fromEntries(
                          Object.entries(item.result_overrides)
                            .filter(([key]) => !item.resting?.includes(key))
                            .map(([key, value]) => [fieldName(document, target, key), value]),
                        ),
                      )}
                    </span>
                    {set && item.resting?.length ? (
                      <span className="lh-inspector-hint">
                        {t("sets.resting", { count: item.resting.length, names: restingNames(document, set, component, item.resting) })}
                      </span>
                    ) : null}
                    {item.conflicts.map((c) => (
                      <span key={c.field} className="lh-library-warning" role="alert">
                        {t("migration.conflict", {
                          field: c.field.replace(/^override\.(.+)$/, (_, key: string) => `override.${fieldName(document, component, key)}`),
                          reason: c.slot_problem ? slotProblemText(c.slot_problem) : c.reason,
                        })}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
              {plan.blocked && (
                <p className="lh-inspector-status lh-inspector-status--error" role="alert" data-testid="migration-blocked">
                  {t("migration.blocked", { count: conflictCount })}
                </p>
              )}
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled || plan.blocked}
                onClick={() =>
                  run(
                    migrateInstancesCommand({
                      document,
                      instanceIds: selected.map((n) => n.id.value),
                      targetComponentId: target.id.value,
                      fieldMap,
                      confirm: true,
                    }),
                    t("migration.msg.done", { count: selected.length, name: target.name }),
                  )
                }
              >
                {t("migration.confirm", { count: selected.length })}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
