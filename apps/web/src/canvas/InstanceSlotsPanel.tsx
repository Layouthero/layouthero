import * as React from "react";
import { resolveInstanceSlots, type Component, type Document, type Node } from "@layouthero/core";
import {
  addSlotFillNodeCommand,
  createInstanceCommand,
  removeSlotFillCommand,
  type ComponentCommandResult,
} from "./componentCommand.ts";
import { useI18n } from "../i18n/index.ts";
import { layerKindText } from "../i18n/layerKind.ts";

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
  if (tpl) return tpl.name;
  for (const page of document.manifest.pages) {
    const n = page.nodes.find((entry) => entry.id.value === id);
    if (n) return n.name;
  }
  return id;
}

/** DS06: fill the content slot of an instance and reset it to the component example. */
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
  const [choice, setChoice] = React.useState<Record<string, string>>({});
  const resolved = resolveInstanceSlots(document, node);
  if (resolved.slots.length === 0) return null;

  return (
    <div className="lh-inspector-field" data-testid="instance-slots" role="group" aria-label={t("slots.title")}>
      <span className="lh-inspector-group-label">{t("slots.title")}</span>
      {resolved.slots.map((slot) => {
        const def = (component.slots ?? []).find((s) => s.name === slot.name);
        if (!def) return null;
        const options: Array<{ value: string; label: string }> = [];
        for (const kind of def.allowed_kinds) {
          if (kind === "instance") continue;
          options.push({ value: `kind:${kind}`, label: t("slots.optionKind", { kind: layerKindText(t, kind) }) });
        }
        if (def.allowed_kinds.includes("instance")) {
          const allowedIds = def.allowed_components?.map((c) => c.value);
          for (const c of document.components) {
            if (allowedIds && !allowedIds.includes(c.id.value)) continue;
            options.push({ value: `comp:${c.id.value}`, label: t("slots.optionInstance", { name: c.name }) });
          }
        }
        const selected = choice[slot.name] ?? options[0]?.value ?? "";
        const atMax = def.max !== undefined && slot.fill_node_ids.length >= def.max;
        const selectId = `${idPrefix}-slot-${slot.name}`;

        const add = () => {
          if (selected.startsWith("kind:")) {
            run(
              addSlotFillNodeCommand({
                document,
                pageId,
                instanceId: node.id.value,
                kind: selected.slice(5) as Node["kind"],
              }),
              t("slots.msg.added", { name: slot.name }),
            );
          } else if (selected.startsWith("comp:")) {
            run(
              createInstanceCommand({
                document,
                pageId,
                componentId: selected.slice(5),
                parentId: node.id.value,
              }),
              t("slots.msg.inserted", { name: slot.name }),
            );
          }
        };

        return (
          <div key={slot.name} className="lh-override-row" data-slot-name={slot.name}>
            <p className="lh-inspector-hint" data-testid={`slot-state-${slot.name}`}>
              <strong>{slot.name}</strong> ·{" "}
              {slot.using_fallback
                ? t("slots.fallback", {
                    list:
                      slot.effective_node_ids.map((id) => nodeName(component, document, id.value)).join(", ") ||
                      t("impact.none"),
                  })
                : t("slots.own", { count: slot.fill_node_ids.length })}
              {def.max !== undefined ? t("slots.limit", { max: def.max }) : ""}
            </p>
            {slot.fill_node_ids.length > 0 && (
              <ul className="lh-library-list">
                {slot.fill_node_ids.map((id) => (
                  <li key={id.value} className="lh-library-token-item">
                    <span>{nodeName(component, document, id.value)}</span>
                    <button
                      type="button"
                      className="lh-inspector-button"
                      disabled={disabled}
                      onClick={() =>
                        run(
                          removeSlotFillCommand({ document, nodeIds: [id.value] }),
                          t("slots.msg.removed", { name: slot.name }),
                        )
                      }
                    >
                      {t("slots.remove", { name: nodeName(component, document, id.value) })}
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
            <div className="lh-inspector-token-row">
              <label htmlFor={selectId}>{t("slots.typeLabel", { name: slot.name })}</label>
              <select
                id={selectId}
                className="lh-inspector-input"
                value={selected}
                disabled={disabled || atMax}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setChoice((cur) => ({ ...cur, [slot.name]: v }));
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
                onClick={add}
              >
                {t("slots.add", { name: slot.name })}
              </button>
            </div>
            {atMax && (
              <p className="lh-inspector-hint">
                {t("slots.atMax", { max: def.max ?? "" })}
              </p>
            )}
            {slot.fill_node_ids.length > 0 && (
              <button
                type="button"
                className="lh-inspector-button"
                disabled={disabled}
                onClick={() =>
                  run(
                    removeSlotFillCommand({
                      document,
                      nodeIds: slot.fill_node_ids.map((id) => id.value),
                    }),
                    t("slots.msg.restored", { name: slot.name }),
                  )
                }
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
