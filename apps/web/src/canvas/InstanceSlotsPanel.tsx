import * as React from "react";
import { resolveInstanceSlots, type Component, type ComponentSlot, type Document, type Node, type ResolvedSlot } from "@layouthero/core";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import {
  addSlotFillNodeCommand,
  createInstanceCommand,
  moveSlotItemCommand,
  removeSlotFillCommand,
  type ComponentCommandResult,
} from "./componentCommand.ts";
import { useI18n, type MessageKey, type MessageParams } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { layerKindText } from "../i18n/layerKind.ts";
import { useSlotAddRequest } from "./slotAddRequest.ts";
import "./slots.css";

export interface InstanceSlotsPanelProps {
  document: Document;
  pageId: string;
  node: Node;
  component: Component;
  disabled: boolean;
  run: (built: ComponentCommandResult, okMsg: string) => boolean;
}

function nodeName(component: Component, document: Document, id: string): string {
  const tpl = component.nodes.find((n) => n.id.value === id);
  if (tpl) return layerWord(tpl.name);
  for (const page of document.manifest.pages) {
    const n = page.nodes.find((entry) => entry.id.value === id);
    if (n) return layerWord(n.name);
  }
  return id;
}

type Translate = (key: MessageKey, params?: MessageParams) => string;

/** "2 of 1–4", or with what there is of a minimum and a maximum. */
function countText(t: Translate, slot: ComponentSlot, count: number): string {
  const { min, max } = slot;
  if (min !== undefined && min > 0 && max !== undefined) return t("slots.count.range", { count, min, max });
  if (max !== undefined) return t("slots.count.max", { count, max });
  if (min !== undefined && min > 0) return t("slots.count.min", { count, min });
  return t("slots.count.plain", { count });
}

function markTexts(t: Translate, slot: ResolvedSlot, names: (id: string) => string): string[] {
  const { over, not_allowed, needs } = slot.marks ?? {};
  return [
    ...(over === undefined ? [] : [t("slots.mark.over", { n: over })]),
    ...(not_allowed === undefined ? [] : [t("slots.mark.notAllowed", { names: not_allowed.map(names).join(", ") })]),
    ...(needs === undefined ? [] : [t("slots.mark.needs", { n: needs })]),
  ];
}

/** What Add offers: the preferred components first, then layer kinds, then the other components the slot takes. */
export function addOptions(t: Translate, document: Document, def: ComponentSlot): Array<{ value: string; label: string }> {
  const kinds = def.allowed_kinds.filter((kind) => kind !== "instance").map((kind) => ({ value: `kind:${kind}`, label: t("slots.optionKind", { kind: layerKindText(t, kind) }) }));
  const allowed = def.allowed_components?.map((c) => c.value);
  const components = def.allowed_kinds.includes("instance")
    ? document.components.filter((c) => !allowed || allowed.includes(c.id.value))
    : [];
  const preferred = (def.preferred ?? []).flatMap((id) => components.filter((c) => c.id.value === id.value));
  const option = (c: Component) => ({ value: `comp:${c.id.value}`, label: t("slots.optionInstance", { name: c.name }) });
  return [
    ...preferred.map((c) => ({ ...option(c), label: t("slots.preferred", { option: option(c).label }) })),
    ...kinds,
    ...components.filter((c) => !preferred.includes(c)).map(option),
  ];
}

/** DS06, C060-C066: one block for each slot of an instance. */
export const InstanceSlotsPanel: React.FC<InstanceSlotsPanelProps> = ({
  document,
  pageId,
  node,
  component,
  disabled,
  run,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const root = React.useRef<HTMLDivElement>(null);
  const [choice, setChoice] = React.useState<Record<string, string>>({});
  // The row that was moved, so that the focus goes along with it.
  const [moved, setMoved] = React.useState<{ id: string; way: "up" | "down" } | null>(null);
  React.useLayoutEffect(() => {
    if (!moved) return;
    const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>(`[data-row="${CSS.escape(moved.id)}"] [data-move]`) ?? [])];
    const same = buttons.find((button) => button.dataset.move === moved.way && !button.disabled);
    (same ?? buttons.find((button) => !button.disabled))?.focus();
    setMoved(null);
  }, [moved]);
  // A click on an empty slot of the canvas ends here: at the choice of what to add to it.
  useSlotAddRequest(node.id.value, (slotId) => {
    const select = root.current?.querySelector<HTMLSelectElement>(`[data-slot-id="${CSS.escape(slotId)}"] select`);
    if (!select || root.current!.checkVisibility?.() === false) return false;
    for (let at = select.closest("details"); at; at = at.parentElement?.closest("details") ?? null) at.open = true;
    // Not centred: that would scroll what is around the inspector too.
    select.scrollIntoView?.({ block: "nearest" });
    select.focus();
    return true;
  });
  const resolved = resolveInstanceSlots(document, node);
  if (resolved.slots.length === 0) return null;

  return (
    <div ref={root} className="lh-inspector-field lh-slots" data-testid="instance-slots" role="group" aria-label={t("slots.title")}>
      <span className="lh-inspector-group-label">{t("slots.title")}</span>
      {resolved.slots.map((slot, index) => {
        const def = component.slots?.[index];
        if (!def) return null;
        const options = addOptions(t, document, def);
        const selected = options.find((option) => option.value === choice[slot.name])?.value ?? options[0]?.value ?? "";
        const ids = slot.fill_node_ids.map((id) => id.value);
        const atMax = def.max !== undefined && ids.length >= def.max;
        const selectId = `${idPrefix}-select-${index}`;
        const fullId = `${idPrefix}-full-${index}`;
        const names = (id: string) => nodeName(component, document, id);
        const marks = markTexts(t, slot, names);
        // A slot of the new kind with no example has nothing to say about one.
        const fallback = slot.using_fallback && (def.id === undefined || slot.effective_node_ids.length > 0)
          ? t("slots.fallback", { list: slot.effective_node_ids.map((id) => names(id.value)).join(", ") || t("impact.none") })
          : null;

        const add = () => {
          if (selected.startsWith("kind:")) {
            run(
              addSlotFillNodeCommand({ document, pageId, instanceId: node.id.value, kind: selected.slice(5) as Node["kind"], slot: def.id }),
              t("slots.msg.added", { name: slot.name }),
            );
          } else if (selected.startsWith("comp:")) {
            run(
              createInstanceCommand({ document, pageId, componentId: selected.slice(5), parentId: node.id.value, slot: def.id }),
              t("slots.msg.inserted", { name: slot.name }),
            );
          }
        };
        const move = (at: number, way: "up" | "down") => {
          const id = ids[at]!;
          const other = ids[way === "up" ? at - 1 : at + 1]!;
          if (run(moveSlotItemCommand({ document, instance: node, id, other }), t("slots.msg.moved", { name: names(id), slot: slot.name }))) {
            setMoved({ id, way });
          }
        };

        return (
          <div key={def.id ?? slot.name} className="lh-override-row lh-slot" data-slot-name={slot.name} data-slot-id={def.id}>
            <p className="lh-inspector-hint" data-testid={`slot-state-${slot.name}`}>
              <strong>{slot.name}</strong> ·{" "}
              {def.id === undefined ? (
                <>
                  {fallback ?? t("slots.own", { count: ids.length })}
                  {def.max !== undefined ? t("slots.limit", { max: def.max }) : ""}
                </>
              ) : (
                <>
                  {/* With the example and no limit there is nothing to count. */}
                  {fallback && !def.min && def.max === undefined ? fallback : countText(t, def, ids.length)}
                  {marks.map((mark) => (
                    <span key={mark} className="lh-slot-mark"> · {mark}</span>
                  ))}
                  {fallback && (def.min || def.max !== undefined) ? ` · ${fallback}` : ""}
                </>
              )}
            </p>
            {def.description && <p className="lh-slot-description">{def.description}</p>}
            {ids.length > 0 && (
              <ul className="lh-slot-rows">
                {ids.map((id, at) => (
                  <li key={id} data-row={id}>
                    <span>{names(id)}</span>
                    {(["up", "down"] as const).map((way) => {
                      const label = t(way === "up" ? "slots.moveUp" : "slots.moveDown", { name: names(id) });
                      const Icon = way === "up" ? ArrowUp : ArrowDown;
                      return (
                        <button
                          key={way}
                          type="button"
                          data-move={way}
                          className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                          disabled={disabled || at === (way === "up" ? 0 : ids.length - 1)}
                          title={label}
                          aria-label={label}
                          onClick={() => move(at, way)}
                        >
                          <Icon size={14} aria-hidden="true" />
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                      disabled={disabled}
                      title={t("slots.remove", { name: names(id) })}
                      aria-label={t("slots.remove", { name: names(id) })}
                      onClick={() => run(removeSlotFillCommand({ document, nodeIds: [id] }), t("slots.msg.removed", { name: slot.name }))}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {slot.diagnostics.map((d, idx) => (
              <p key={idx} className="lh-inspector-status lh-inspector-status--error" role="alert">
                [{d.code}] {d.message}
              </p>
            ))}
            <div className="lh-slot-add">
              <label htmlFor={selectId} className="lh-sr-only">{t("slots.typeLabel", { name: slot.name })}</label>
              <select
                id={selectId}
                className="lh-inspector-input"
                value={selected}
                disabled={disabled || atMax}
                onChange={(e) => {
                  const value = e.currentTarget.value;
                  setChoice((current) => ({ ...current, [slot.name]: value }));
                }}
              >
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled || atMax || options.length === 0}
                aria-label={t("slots.add", { name: slot.name })}
                aria-describedby={atMax ? fullId : undefined}
                onClick={add}
              >
                {t("slots.addShort")}
              </button>
            </div>
            {atMax && (
              <p id={fullId} className="lh-inspector-hint">
                {t("slots.atMax", { max: def.max ?? "" })}
              </p>
            )}
            {ids.length > 0 && (
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled}
                onClick={() => run(removeSlotFillCommand({ document, nodeIds: ids }), t("slots.msg.restored", { name: slot.name }))}
              >
                {t("slots.restore", { name: slot.name })}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
