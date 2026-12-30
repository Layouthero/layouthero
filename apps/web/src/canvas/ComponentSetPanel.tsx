import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { componentUsage, setOfComponent, setsAfter, widthLosses, widthValue, type ApplyResult, type CommandResult, type ComponentSetStates, type Document, type Id, type Operation } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import type { CanvasBatch } from "./types.ts";
import {
  addVariant,
  assignLook,
  commonRole,
  CONTROL_LOOKS,
  guessStates,
  initialRole,
  isStateAxisName,
  renameAxis,
  renameSet,
  renameValue,
  roleKeptBy,
  roleOperations,
  separateLayers,
  setAxisStates,
  setMemberValues,
  switchAxis,
  takeOutOfSet,
  type ControlLook,
  variantWord,
} from "./variantSetEdits.ts";
import { widthLossText } from "./widthVariantWords.ts";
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
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  /** A step that stops a set from changing with the width: done after a yes. */
  const [losing, setLosing] = React.useState<{ text: string; go: () => void } | null>(null);
  const [asked, setAsked] = React.useState<Asked | null>(null);
  const [added, setAdded] = React.useState<Record<string, string>>({});
  // A state axis turned on with no look guessed by name: the choice stays on the screen until
  // the first look is chosen, because the core refuses an empty states object.
  const [pending, setPending] = React.useState<{ axis: number; states: ComponentSetStates; role: "button" | "link" | null | undefined } | null>(null);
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
  const ranges = document.manifest.breakpoints ?? [];
  /** Does `go` at once, or after the person has read which sets stop changing with the width. */
  const unlessLost = (operation: Operation, go: () => void) => {
    const sets = document.component_sets ?? [];
    const text = widthLossText(t, locale, widthLosses({ sets, ranges }, { sets: setsAfter(sets, operation), ranges }));
    if (text) setLosing({ text, go });
    else go();
  };
  const changed = (operation: Operation) => send([operation], t("sets.changed", { name: set.name }));
  const reworded = (operation: Operation) => unlessLost(operation, () => changed(operation));
  const stateAxisAt = set.axes.findIndex((axis) => axis.states !== undefined);
  const toggleStateAxis = (at: number, on: boolean) => {
    if (!on) {
      if (pending?.axis === at) return setPending(null);
      return send(setAxisStates(document, set, at, null), t("sets.statesOff", { axis: set.axes[at]!.name }));
    }
    setPending(null);
    const guessed = guessStates(set.axes[at]!, set.members[0]?.values[at] ?? "");
    const role = initialRole(set, document);
    if (Object.keys(guessed).length === 0) return setPending({ axis: at, states: {}, role });
    send(setAxisStates(document, set, at, guessed, role), t("sets.statesOn", { axis: set.axes[at]!.name }));
  };
  const chooseLook = (at: number, value: string, choice: string) => {
    if (pending?.axis === at) {
      const next: ComponentSetStates = {};
      for (const [name, held] of Object.entries(pending.states)) if (held !== value) next[name as ControlLook] = held;
      if (choice !== "nothing") next[choice as ControlLook] = value;
      if (Object.keys(next).length === 0) return setPending({ ...pending, states: next });
      if (send(setAxisStates(document, set, at, next, pending.role), t("sets.statesOn", { axis: set.axes[at]!.name }))) setPending(null);
      return;
    }
    if (choice === "nothing" && Object.values(set.axes[at]?.states ?? {}).filter((held) => held !== value).length === 0) {
      // Taking the last look away is one undo step, but the panel stays open as it does
      // before the first look is chosen: only the checkbox turns the axis off.
      if (changed(assignLook(set, at, value, null))) {
        const common = commonRole(set, document);
        setPending({ axis: at, states: {}, role: common === "button" || common === "link" ? common : undefined });
      }
      return;
    }
    changed(assignLook(set, at, value, choice === "nothing" ? null : (choice as ControlLook)));
  };
  const chooseRole = (at: number, value: string) => {
    const role = value === "notSaid" ? null : (value as "button" | "link");
    if (pending?.axis === at) return setPending({ ...pending, role });
    const operations = roleOperations(document, set, role);
    if (operations.length === 0) return report(t("sets.roleChanged", { role: t((role === null ? "sets.itIs.notSaid" : `sets.itIs.${role}`) as MessageKey) }), false);
    send(operations, t("sets.roleChanged", { role: t((role === null ? "sets.itIs.notSaid" : `sets.itIs.${role}`) as MessageKey) }));
  };
  /** A step that may take something from instances: they are listed, and it is done after a yes. */
  const askThenDo = (ask: Omit<Asked, "instances">) => {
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

  const guarded = (ask: Omit<Asked, "instances">) => unlessLost(ask.operation, () => askThenDo(ask));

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

  // Layers a state member has that match none at rest, matched in one walk per axis.
  const separateByAxis = React.useMemo(
    () =>
      set.axes.map((axis, at) => {
        const states = axis.states ?? (pending?.axis === at ? pending.states : undefined);
        if (!states) return [];
        return Object.entries(states).flatMap(([look, value]) => {
          const stateMember = set.members.find((entry) => entry.values[at] === value);
          const restMember = set.members[0];
          if (!stateMember || !restMember || stateMember === restMember) return [];
          const rest = document.components.find((item) => item.id.value === restMember.component_id.value);
          const state = document.components.find((item) => item.id.value === stateMember.component_id.value);
          if (!rest || !state) return [];
          const layers = separateLayers(rest, state);
          return layers.length > 0 ? [{ key: `${look}-${value}`, value, layers }] : [];
        });
      }),
    [set, document, pending],
  );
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

      {set.axes.map((axis, at) => {
        const draft = pending?.axis === at ? pending : null;
        const effectiveStates = axis.states ?? draft?.states;
        const isState = effectiveStates !== undefined;
        const restValue = set.members[0]?.values[at];
        const lookOf = (value: string): string =>
          value === restValue ? "rest" : (Object.entries(effectiveStates ?? {}).find(([, held]) => held === value)?.[0] ?? "nothing");
        return (
        <Fieldset key={at} data-axis={axis.name}>
          <legend>{axis.name}</legend>
          <div className="lh-sets-line">
            <Word label={t("sets.axisName", { position: at + 1 })} value={axis.name} onStore={(name) => reworded(renameAxis(set, at, name))} />
          </div>
          <div className="lh-sets-line">
            {axis.values.map((value) => (
              <Word key={value} label={t("sets.valueName", { axis: axis.name, value })} value={value} onStore={(next) => reworded(renameValue(set, at, value, next))} />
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
          {set.width_axis === axis.name ? (
            <p className="lh-inspector-hint">{t("sets.width.noState")}</p>
          ) : stateAxisAt >= 0 && stateAxisAt !== at ? (
            <p className="lh-inspector-hint">{t("sets.stateAxisOnOther", { axis: set.axes[stateAxisAt]!.name })}</p>
          ) : (
            <label className={`lh-sets-check${isStateAxisName(axis.name) ? " lh-sets-check--state" : ""}`}>
              <input type="checkbox" checked={isState} onChange={(event) => toggleStateAxis(at, event.currentTarget.checked)} />
              {t("sets.stateAxis")}
            </label>
          )}
          {isState ? (
            <>
              <div className="lh-sets-line lh-sets-looks">
                {axis.values.map((value) => (
                  <div key={value} className="lh-sets-look-cell">
                    <label className="lh-sets-look">
                      <span dir="auto">{value}</span>
                      <select
                        className="lh-inspector-input"
                        aria-label={t("sets.lookOf", { value })}
                        aria-describedby={value === restValue ? `${idPrefix}-rest-hint-${at}` : undefined}
                        value={lookOf(value)}
                        disabled={value === restValue}
                        onChange={(event) => chooseLook(at, value, event.currentTarget.value)}
                      >
                        <option value="rest">{t("sets.look.rest")}</option>
                        {CONTROL_LOOKS.map((look) => (
                          <option key={look} value={look}>
                            {t(`sets.look.${look}` as MessageKey)}
                          </option>
                        ))}
                        <option value="nothing">{t("sets.look.nothing")}</option>
                      </select>
                    </label>
                    {value === restValue ? (
                      <p id={`${idPrefix}-rest-hint-${at}`} className="lh-inspector-hint">
                        {t("sets.look.restHint", { value })}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
              {draft && Object.keys(draft.states).length === 0 ? <p className="lh-inspector-hint">{t("sets.look.pick")}</p> : null}
              <div className="lh-sets-line">
                <label htmlFor={`${idPrefix}-role-${at}`}>{t("sets.itIs")}</label>
                <select
                  id={`${idPrefix}-role-${at}`}
                  className="lh-inspector-input"
                  value={draft ? (draft.role === undefined ? "" : draft.role === null ? "notSaid" : draft.role) : (commonRole(set, document) ?? "")}
                  onChange={(event) => chooseRole(at, event.currentTarget.value)}
                >
                  <option value="" disabled>
                    {t("sets.itIs.different")}
                  </option>
                  <option value="button">{t("sets.itIs.button")}</option>
                  <option value="link">{t("sets.itIs.link")}</option>
                  <option value="notSaid">{t("sets.itIs.notSaid")}</option>
                </select>
                {roleKeptBy(set, document).total > 0 ? <p className="lh-inspector-hint">{t("sets.roleKept", { count: roleKeptBy(set, document).total })}</p> : null}
              </div>
              {separateByAxis[at]?.map(({ key, value, layers }) => (
                <div key={key}>
                  <p className="lh-inspector-hint">
                    {t("sets.separate")} — {t("sets.separateOf", { value })}
                  </p>
                  <ul className="lh-sets-pick">
                    {layers.slice(0, 8).map((layer) => (
                      <li key={layer.id}>
                        <button type="button" className="lh-inspector-button" onClick={() => onOpen(set.members.find((entry) => entry.values[at] === value)!.component_id.value)}>
                          {layer.path}
                        </button>
                      </li>
                    ))}
                    {layers.length > 8 ? <li>{t("sets.separateMore", { count: layers.length - 8 })}</li> : null}
                  </ul>
                </div>
              ))}
            </>
          ) : null}
        </Fieldset>
        );
      })}

      <div className="lh-sets-field" data-testid="set-width">
        <label htmlFor={`${idPrefix}-width`}>{t("sets.width.label")}</label>
        <select
          id={`${idPrefix}-width`}
          className="lh-inspector-input"
          value={set.width_axis ?? ""}
          onChange={(event) => changed({ kind: "UpdateComponentSet", id: set.id, patch: { width_axis: event.currentTarget.value || null } })}
        >
          <option value="">{t("sets.width.none")}</option>
          {set.axes.map((axis, at) =>
            axis.states === undefined && pending?.axis !== at ? (
              <option key={axis.name} value={axis.name}>
                {axis.name}
              </option>
            ) : null,
          )}
        </select>
        {(() => {
          const at = set.axes.findIndex((axis) => axis.name === set.width_axis);
          if (at < 0) return null;
          const axis = set.axes[at]!;
          if (ranges.length === 0) return <p className="lh-inspector-hint">{t("sets.width.noRanges", { axis: axis.name })}</p>;
          const named = (has: boolean) => ranges.filter((range) => (widthValue(axis.values, range.name) !== null) === has).map((range) => range.name).join(", ");
          return (
            <p className="lh-inspector-hint">
              {[
                named(true) ? t("sets.width.with", { names: named(true) }) : "",
                named(false) ? t("sets.width.without", { names: named(false) }) : "",
                t("sets.width.byHand", { axis: axis.name, value: set.members[0]!.values[at]! }),
              ]
                .filter(Boolean)
                .join(" ")}
            </p>
          );
        })()}
      </div>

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
              onStore={(next) => reworded(setMemberValues(set, componentId, member.values.map((value, index) => (index === at ? next : value))))}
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
        open={losing !== null}
        onClose={() => setLosing(null)}
        tone="danger"
        title={t("sets.width.loss.title")}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setLosing(null)}>
              {t("complib.removeAxisCancel")}
            </Button>
            <Button
              variant="danger"
              data-testid="set-width-confirm"
              onClick={() => {
                const go = losing?.go;
                setLosing(null);
                go?.();
              }}
            >
              {t("sets.width.loss.go")}
            </Button>
          </>
        }
      >
        <p>{losing?.text}</p>
      </ConfirmDialog>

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
