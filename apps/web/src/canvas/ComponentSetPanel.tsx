import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { componentUsage, setOfComponent, type ApplyResult, type CommandResult, type Document, type Id, type Operation } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";
import { addVariant, renameAxis, renameSet, renameValue, setMemberValues, switchAxis, takeOutOfSet, variantWord } from "./variantSetEdits.ts";
import "./variantSets.css";

export interface ComponentSetPanelProps {
  document: Document;
  componentId: string;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** Opens another variant in the library. */
  onOpen: (componentId: string) => void;
  report: (message: string, isError: boolean) => void;
}

/** A field whose text is one step: stored with Enter or when it is left, and put back with Escape. */
const Word: React.FC<{ value: string; label: string; id?: string; onStore: (next: string) => void }> = ({ value, label, id, onStore }) => {
  const [draft, setDraft] = React.useState<string | null>(null);
  const store = () => {
    setDraft(null);
    if (draft !== null && variantWord(draft) && variantWord(draft) !== value) onStore(variantWord(draft));
  };
  return (
    <input
      id={id}
      className="lh-inspector-input"
      aria-label={id ? undefined : label}
      value={draft ?? value}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={store}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          store();
        } else if (event.key === "Escape" && draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
};

interface Asked {
  operation: Operation;
  title: string;
  body: string;
  action: string;
  instances: Id[];
  done: string;
}

/** The set the open component is a variant of: its names, its variants and what can be done with them. */
export const ComponentSetPanel: React.FC<ComponentSetPanelProps> = ({ document, componentId, onCommand, onOpen, report }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const [asked, setAsked] = React.useState<Asked | null>(null);
  const [added, setAdded] = React.useState<Record<string, string>>({});
  const place = setOfComponent(document.component_sets, componentId);
  if (!place) return null;
  const { set, member } = place;
  const component = document.components.find((item) => item.id.value === componentId)!;
  const nameOf = (values: readonly string[]) => values.join(" / ");
  // Under a pin the instances of released variants show the release, whatever is changed here (DS11).
  const release = document.library?.releases.find((item) => item.version === document.library?.pin);
  const held = release?.components.some((item) => set.members.some((entry) => entry.component_id.value === item.id.value)) ? release.version : null;

  const send = (operations: Operation[], done: string) => {
    const applied = onCommand({ expected_revision: document.manifest.revision, operations });
    report(applied.ok ? done : commandErrorText(applied.error), !applied.ok);
    return applied.ok;
  };
  const changed = (operation: Operation) => send([operation], t("sets.changed", { name: set.name }));
  /** A step that may take something from instances: they are listed, and it is done after a yes. */
  const guarded = (ask: Omit<Asked, "instances">) => {
    const applied = onCommand({ expected_revision: document.manifest.revision, operations: [ask.operation] });
    if (applied.ok) return report(ask.done, false);
    const instances = (applied.error.details as { instance_ids?: string[] } | undefined)?.instance_ids?.map((value) => ({ value }));
    if (!instances?.length) return report(commandErrorText(applied.error), true);
    if (ask.operation.kind !== "DeleteComponent") return setAsked({ ...ask, instances });
    const users = [...document.manifest.pages, ...document.components].flatMap((owner) =>
      owner.nodes.filter((node) => node.component_ref?.value === componentId && instances.some(({ value }) => value === node.id.value)),
    );
    // With no other variant there is nowhere to move to: a yes would only be refused.
    if (users.length > 0 && set.members.length === 1) return report(t("sets.lastInUse", { names: users.map((node) => node.name).join(", ") }), true);
    // Those listed may only lose values they kept for this variant: then nothing moves.
    setAsked(users.length > 0 ? { ...ask, instances } : { ...ask, instances, body: t("sets.lost"), action: t("sets.delete") });
  };

  const places = (instances: readonly Id[]) =>
    instances.flatMap(({ value }) => {
      for (const owner of [...document.manifest.pages, ...document.components]) {
        const byId = new Map(owner.nodes.map((item) => [item.id.value, item]));
        const node = byId.get(value);
        if (!node) continue;
        // The change reaches a locked instance too, so it says that it is one.
        let locked = false;
        for (let at: typeof node | undefined = node; at && !locked; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) locked = at.locked;
        return [{ key: value, container: owner.name, layer: node.name, locked }];
      }
      return [];
    });

  const wanted = set.axes.map((axis, at) => variantWord(added[axis.name] ?? member.values[at]!));
  const taken = set.members.some((item) => item.values.every((value, at) => value === wanted[at]));
  const combinations = set.axes.reduce((total, axis) => total * axis.values.length, 1);

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (taken || wanted.some((value) => !value)) return;
    const next = addVariant(document, set, componentId, wanted);
    if (next && send(next.operations, t("sets.added", { name: nameOf(wanted) }))) {
      setAdded({});
      onOpen(next.componentId);
    }
  };

  const remove = () =>
    guarded({
      operation: { kind: "DeleteComponent", id: component.id },
      title: t("sets.delete.title", { name: nameOf(member.values) }),
      body: t("sets.delete.body"),
      action: t("sets.delete.confirm"),
      done: t("sets.deleted", { name: nameOf(member.values) }),
    });
  const takeOut = () =>
    guarded({
      operation: takeOutOfSet(set, componentId),
      title: t("sets.takeOut.title", { name: nameOf(member.values) }),
      body: t("sets.lost"),
      action: t("sets.takeOut"),
      done: t("sets.takenOut", { name: component.name }),
    });
  const takeApart = () =>
    guarded({
      operation: { kind: "DeleteComponentSet", id: set.id },
      title: t("sets.apart.title", { name: set.name }),
      body: t("sets.lost"),
      action: t("sets.apart"),
      done: t("sets.takenApart", { name: set.name }),
    });
  const confirm = () => {
    if (!asked) return;
    send([{ ...asked.operation, confirm: true } as Operation], asked.done);
    setAsked(null);
  };

  return (
    <div className="lh-sets-form lh-sets-panel" data-testid="component-set">
      {held === null ? null : (
        <p className="lh-inspector-hint" data-testid="set-pinned">
          {t("sets.pinned", { version: held })}
        </p>
      )}
      <div className="lh-sets-field">
        <label htmlFor={`${idPrefix}-set`}>{t("sets.name")}</label>
        <Word id={`${idPrefix}-set`} label={t("sets.name")} value={set.name} onStore={(name) => changed(renameSet(set, name))} />
      </div>

      {set.axes.map((axis, at) => (
        <Fieldset key={at} data-axis={axis.name}>
          <legend>{axis.name}</legend>
          <div className="lh-sets-line">
            <Word label={t("sets.axisName", { position: at + 1 })} value={axis.name} onStore={(name) => changed(renameAxis(set, at, name))} />
          </div>
          <div className="lh-sets-line">
            {axis.values.map((value) => (
              <Word key={value} label={t("sets.valueName", { axis: axis.name, value })} value={value} onStore={(next) => changed(renameValue(set, at, value, next))} />
            ))}
          </div>
          {axis.values.length === 2 ? (
            <div className="lh-sets-line">
              <label htmlFor={`${idPrefix}-switch-${at}`}>{t("sets.switch")}</label>
              <select
                id={`${idPrefix}-switch-${at}`}
                className="lh-inspector-input"
                value={axis.switch_on ?? ""}
                onChange={(event) => changed(switchAxis(set, at, event.currentTarget.value || null))}
              >
                <option value="">{t("sets.switch.none")}</option>
                {axis.values.map((value) => (
                  <option key={value} value={value}>
                    {t("sets.switch.on", { value })}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </Fieldset>
      ))}

      <Fieldset>
        <legend>{t("sets.variants", { count: set.members.length })}</legend>
        <ul className="lh-sets-variants" data-testid="set-variants">
          {set.members.map((item) => {
            const uses = componentUsage(document, item.component_id).instance_ids.length;
            return (
              <li key={item.component_id.value}>
                <button type="button" className="lh-inspector-button" aria-current={item === member ? "true" : undefined} onClick={() => onOpen(item.component_id.value)}>
                  <span dir="auto">{nameOf(item.values)}</span>
                  <span className="lh-sets-uses">{t("sets.uses", { count: uses })}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {combinations > set.members.length ? <p className="lh-inspector-hint">{t("sets.missingCount", { count: combinations - set.members.length })}</p> : null}
      </Fieldset>

      <Fieldset>
        <legend>{t("sets.thisVariant")}</legend>
        <div className="lh-sets-line">
          {set.axes.map((axis, at) => (
            <Word
              key={`${componentId} ${at}`}
              label={t("sets.valueOf", { axis: axis.name, component: nameOf(member.values) })}
              value={member.values[at]!}
              onStore={(next) => changed(setMemberValues(set, componentId, member.values.map((value, index) => (index === at ? next : value))))}
            />
          ))}
        </div>
        <div className="lh-sets-line">
          <button type="button" className="lh-inspector-button" onClick={takeOut}>
            {t("sets.takeOut")}
          </button>
          <button type="button" className="lh-inspector-button lh-inspector-button--danger" onClick={remove}>
            {t("sets.delete")}
          </button>
        </div>
      </Fieldset>

      <form onSubmit={add} data-testid="set-add-variant">
        <Fieldset>
          <legend>{t("sets.add")}</legend>
          <div className="lh-sets-line">
            {set.axes.map((axis, at) => (
              <input
                key={at}
                className="lh-inspector-input"
                aria-label={t("sets.newValue", { axis: axis.name })}
                value={added[axis.name] ?? member.values[at]!}
                onChange={(event) => setAdded({ ...added, [axis.name]: event.currentTarget.value })}
              />
            ))}
          </div>
          <button type="submit" className="lh-inspector-button" disabled={taken || wanted.some((value) => !value)}>
            {t("sets.add")}
          </button>
          {taken ? <p className="lh-inspector-hint">{t("sets.add.taken")}</p> : null}
        </Fieldset>
      </form>

      <button type="button" className="lh-inspector-button" onClick={takeApart}>
        {t("sets.apart")}
      </button>

      <ConfirmDialog
        open={asked !== null}
        onClose={() => setAsked(null)}
        tone="danger"
        title={asked?.title ?? ""}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setAsked(null)}>
              {t("complib.removeAxisCancel")}
            </Button>
            <Button variant="danger" data-testid="set-confirm" onClick={confirm}>
              {asked?.action}
            </Button>
          </>
        }
      >
        <p>{asked?.body}</p>
        <ul data-testid="set-affected-instances" style={{ paddingInlineStart: 18 }}>
          {places(asked?.instances ?? []).map((item) => (
            <li key={item.key}>{t(item.locked ? "sets.usageLocked" : "assets.usage", { container: item.container, layer: item.layer })}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
};
