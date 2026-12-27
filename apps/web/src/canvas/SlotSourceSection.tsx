import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { MAX_SLOT_LIMIT, MAX_SLOT_NAME, MAX_SLOT_DESCRIPTION, type Component, type ComponentSlot, type NodeKind, type Operation } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerKindText } from "../i18n/layerKind.ts";
import { CommitInput } from "./CommitInput.tsx";
import { ComponentSourceContext, type ComponentSourceActions } from "./ComponentSource.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import { makeSlotCommand, newlyMarked, newSlotId, SLOT_KINDS, slotOffers, slotsOperation, type SlotOffer } from "./slotSourceCommand.ts";
import "./slots.css";

/** C061: makes the slot that an offer is for, in one change. */
export function makeSlot(actions: ComponentSourceActions, { source, kind }: SlotOffer, ids: readonly string[], done: (name: string) => string): void {
  const made = makeSlotCommand({
    document: actions.document,
    pageId: actions.pageId,
    componentId: source.component.id.value,
    ids,
    wrap: kind === "wrap",
    sceneNodes: actions.sceneNodes(),
  });
  if (!made.ok) actions.refuse(made.message);
  else actions.change(source.component, made.operations, done(made.name));
}

/** C060-C063, C066: the slots of the components made from the selected layers. */
export const SlotSourceSection: React.FC<{ nodeIds: readonly string[]; disabled: boolean }> = ({ nodeIds, disabled }) => {
  const { t } = useI18n();
  const actions = React.useContext(ComponentSourceContext);
  const key = nodeIds.join(" ");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const list = React.useMemo(() => (actions ? slotOffers(actions.document, actions.pageId, nodeIds) : []), [actions, key]);
  if (!actions || list.length === 0) return null;
  return (
    <InspectorSection id="component-slot" title={t("slotsrc.title")} open data-testid="component-slot">
      {list.map((offer) => (
        <div key={offer.source.component.id.value} className="lh-source lh-slot" data-slot-of={offer.source.component.id.value}>
          {list.length > 1 ? <p className="lh-inspector-group-label">{offer.source.component.name}</p> : null}
          {offer.kind === "edit" ? (
            <SlotEditor actions={actions} component={offer.source.component} index={offer.index} disabled={disabled} />
          ) : (
            <button type="button" className="lh-inspector-button" disabled={disabled} data-testid={`slot-${offer.kind}`} onClick={() => makeSlot(actions, offer, nodeIds, (name) => t("slotsrc.made", { name }))}>
              {t(offer.kind === "make" ? "slotsrc.make" : "slotsrc.wrap")}
            </button>
          )}
        </div>
      ))}
    </InspectorSection>
  );
};

const limit = (text: string): number | undefined | null => {
  if (text.trim() === "") return undefined;
  const value = Number(text);
  return Number.isInteger(value) && value >= 0 && value <= MAX_SLOT_LIMIT ? value : null;
};

/** The slot without the fields that were emptied: a default is never written into a file. */
function changed(slot: ComponentSlot, patch: { [K in keyof ComponentSlot]?: ComponentSlot[K] | undefined }): ComponentSlot {
  const next = { ...slot, ...patch } as ComponentSlot & Record<string, unknown>;
  for (const [name, value] of Object.entries(patch)) if (value === undefined) delete next[name];
  return next;
}

const SlotEditor: React.FC<{ actions: ComponentSourceActions; component: Component; index: number; disabled: boolean }> = ({ actions, component, index, disabled }) => {
  const { t } = useI18n();
  const slot = component.slots![index]!;
  const [marking, setMarking] = React.useState<{ operations: Operation[]; done: string; count: number } | null>(null);
  const id = React.useId();

  const commit = (slots: ComponentSlot[], done: string) => {
    const operations = [slotsOperation(component, slots)];
    const count = newlyMarked(actions.document, component.id.value, operations);
    if (count > 0) setMarking({ operations, done, count });
    else actions.change(component, operations, done);
  };
  const save = (patch: Parameters<typeof changed>[1]) =>
    commit(component.slots!.map((item, at) => (at === index ? changed(item, patch) : item)), t("slotsrc.saved", { name: slot.name }));

  const takes = slot.allowed_kinds;
  const others = actions.document.components.filter((item) => item.id.value !== component.id.value);
  const allowed = slot.allowed_components?.map((item) => item.value);
  const preferred = slot.preferred?.map((item) => item.value) ?? [];
  const toggled = (list: readonly string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  const picker = (label: string, summary: string, offered: readonly Component[], chosen: readonly string[], set: (ids: string[]) => void) => (
    <details className="lh-property-more">
      <summary>
        {label}: {summary}
      </summary>
      <ul>
        {offered.map((item) => (
          <li key={item.id.value}>
            <label className="lh-property-check">
              <input type="checkbox" checked={chosen.includes(item.id.value)} disabled={disabled} onChange={() => set(toggled(chosen, item.id.value))} />
              {item.name}
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
  const ids = (list: readonly string[]) => (list.length > 0 ? list.map((value) => ({ value })) : undefined);
  const number = (name: "min" | "max") => (
    <label className="lh-slot-field" htmlFor={`${id}-${name}`}>
      <span>{t(`slotsrc.${name}`)}</span>
      <CommitInput
        id={`${id}-${name}`}
        value={slot[name]?.toString() ?? ""}
        disabled={disabled}
        placeholder={t("slotsrc.noLimit")}
        onCommit={(text) => {
          const value = limit(text);
          if (value === null) actions.refuse(t("slotsrc.badLimit", { max: MAX_SLOT_LIMIT }));
          else save({ [name]: value });
        }}
      />
    </label>
  );

  return (
    <>
      <label className="lh-slot-field" htmlFor={`${id}-name`}>
        <span>{t("slotsrc.name")}</span>
        <CommitInput
          id={`${id}-name`}
          value={slot.name}
          disabled={disabled}
          onCommit={(text) => {
            const name = [...text.trim()].slice(0, MAX_SLOT_NAME).join("");
            if (name) save({ name });
          }}
        />
      </label>
      {slot.id === undefined ? (
        <>
          <p className="lh-inspector-hint">{t("slotsrc.older")}</p>
          <button type="button" className="lh-inspector-button" disabled={disabled} data-testid="slot-upgrade" onClick={() => save({ id: newSlotId() })}>
            {t("slotsrc.upgrade")}
          </button>
        </>
      ) : (
        <label className="lh-slot-field" htmlFor={`${id}-description`}>
          <span>{t("slotsrc.description")}</span>
          <textarea
            key={slot.description ?? ""}
            id={`${id}-description`}
            className="lh-inspector-input"
            rows={2}
            maxLength={MAX_SLOT_DESCRIPTION}
            defaultValue={slot.description ?? ""}
            disabled={disabled}
            onBlur={(event) => {
              const description = event.currentTarget.value.trim();
              if (description !== (slot.description ?? "")) save({ description: description || undefined });
            }}
          />
        </label>
      )}
      <Fieldset className="lh-slot-kinds">
        <legend>{t("slotsrc.takes")}</legend>
        {SLOT_KINDS.map((kind: NodeKind) => (
          <label key={kind} className="lh-property-check">
            <input
              type="checkbox"
              checked={takes.includes(kind)}
              // A slot takes at least one kind.
              disabled={disabled || (takes.length === 1 && takes.includes(kind))}
              onChange={() => save({ allowed_kinds: SLOT_KINDS.filter((item) => toggled(takes, kind).includes(item)) })}
            />
            {layerKindText(t, kind)}
          </label>
        ))}
      </Fieldset>
      {takes.includes("instance") && others.length > 0
        ? picker(t("slotsrc.allowed"), allowed ? String(allowed.length) : t("slotsrc.any"), others, allowed ?? [], (list) => save({ allowed_components: ids(list) }))
        : null}
      {slot.id !== undefined && takes.includes("instance") && others.length > 0
        ? picker(
            t("slotsrc.preferred"),
            String(preferred.length),
            others.filter((item) => !allowed || allowed.includes(item.id.value)),
            preferred,
            (list) => save({ preferred: ids(list) }),
          )
        : null}
      <div className="lh-slot-limits">
        {number("min")}
        {number("max")}
      </div>
      <button
        type="button"
        className="lh-inspector-button"
        disabled={disabled}
        data-testid="slot-remove"
        onClick={() => actions.change(component, [slotsOperation(component, component.slots!.filter((_, at) => at !== index))], t("slotsrc.removed", { name: slot.name }))}
      >
        {t("slotsrc.remove")}
      </button>
      <ConfirmDialog
        open={marking !== null}
        onClose={() => setMarking(null)}
        title={t("slotsrc.narrow.title", { name: slot.name })}
        actions={
          <>
            <Button variant="ghost" data-autofocus onClick={() => setMarking(null)}>
              {t("complib.removeAxisCancel")}
            </Button>
            <Button
              variant="primary"
              data-testid="slot-narrow-confirm"
              onClick={() => {
                if (marking) actions.change(component, marking.operations, marking.done);
                setMarking(null);
              }}
            >
              {t("slotsrc.confirm.apply")}
            </Button>
          </>
        }
      >
        <p>{t("slotsrc.narrow.body", { count: marking?.count ?? 0 })}</p>
      </ConfirmDialog>
    </>
  );
};
