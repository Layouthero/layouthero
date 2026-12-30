// "In this layout" (`layout.item.1`): the alignment, margin, order on top and keep-space of a
// layer that sits inside a row, a column, a wrapping row or a grid. One validated command per
// change, through `SetLayoutItem` (and `UpdateNode` for `stack_order`). An instance takes these
// from its component, so they are shown switched off; several items of one layout share the
// section, a mixed value shows as mixed, and a locked layer is skipped and counted.
import * as React from "react";
import {
  marginSide,
  normalizedMargin,
  type AlignSelf,
  type Document,
  type Layout,
  type Margin,
  type Node,
  type Operation,
} from "@layouthero/core";
import { NumberField } from "../components/NumberField.tsx";
import { SignToggle } from "../components/SignToggle.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { useI18n } from "../i18n/index.ts";
import { EditComponentButton } from "./ComponentSource.tsx";
import { InspectorSection } from "./InspectorSection.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";
import type { CanvasBatch } from "./types.ts";

export interface LayoutItemInspectorProps {
  document: Document;
  /** The chosen layers, as shown (a width range may say otherwise than the base). */
  nodes: readonly Node[];
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  onInvalid?: (message: string) => void;
  onInfo?: (message: string) => void;
}

const MIXED = Symbol("mixed");
const SIDES = ["top", "right", "bottom", "left"] as const;
type Side = (typeof SIDES)[number];

function common<T>(values: readonly T[]): T | typeof MIXED {
  if (values.length === 0) return MIXED;
  return values.every((value) => value === values[0]) ? values[0]! : MIXED;
}

function allNodes(document: Document): Node[] {
  return [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];
}

function parentOf(document: Document, node: Node): Node | undefined {
  return node.parent_id ? allNodes(document).find((item) => item.id.value === node.parent_id!.value) : undefined;
}

/** The component layer an instance takes its item fields from. */
function instanceSource(document: Document, node: Node): Node | undefined {
  const component = node.component_ref ? document.components.find((item) => item.id.value === node.component_ref!.value) : undefined;
  return component?.nodes.find((item) => item.id.value === component.root_node_id.value);
}

export const LayoutItemInspector: React.FC<LayoutItemInspectorProps> = ({ document, nodes, disabled, apply, onInvalid, onInfo }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const parent = nodes.length > 0 ? parentOf(document, nodes[0]!) : undefined;
  const layout: Exclude<Layout, { kind: "none" }> | null =
    parent && nodes.length > 0 && nodes.every((node) => node.parent_id?.value === parent.id.value && node.placement == null) &&
    parent.layout.kind !== "none" ? parent.layout : null;
  const singleInstance = nodes.length === 1 && nodes[0]!.kind === "instance" ? nodes[0]! : null;
  const source = singleInstance ? instanceSource(document, singleInstance) ?? singleInstance : null;
  const shown = source ? [source] : [...nodes];
  // As every edit of a mixed selection: a locked or a hidden layer is left as it is.
  const editable = singleInstance ? [] : nodes.filter((node) => !node.locked && node.visible && node.kind !== "instance");
  const skipped = singleInstance ? 0 : nodes.length - editable.length;
  const readOnly = disabled || editable.length === 0;
  const orderValue = shown.length > 0 ? common(shown.map((node) => node.stack_order ?? null)) : MIXED;
  const [userExpanded, setUserExpanded] = useStateOf(nodes.map((node) => node.id.value).join(","), false);
  const [orderDraft, setOrderDraft] = useStateOf(
    `${nodes.map((node) => node.id.value).join(",")}|${orderValue === MIXED ? "mixed" : orderValue}`,
    orderValue === MIXED || orderValue === null ? "" : String(orderValue),
  );
  const [orderError, setOrderError] = useStateOf(
    `${nodes.map((node) => node.id.value).join(",")}|${orderValue === MIXED ? "mixed" : orderValue}`,
    false,
  );
  const [orderTouched, setOrderTouched] = useStateOf(
    `${nodes.map((node) => node.id.value).join(",")}|${orderValue === MIXED ? "mixed" : orderValue}`,
    false,
  );
  const keepsValue = common(shown.map((node) => node.keeps_space === true));
  const keepsRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (keepsRef.current) keepsRef.current.indeterminate = keepsValue === MIXED;
  }, [keepsValue]);
  if (nodes.length === 0 || !layout) return null;

  const commitItem = (set: { align_self?: AlignSelf | null; margin?: Margin | null; keeps_space?: boolean | null }): boolean =>
    commitItemPerNode(() => set);

  /** One batch (one undo step), but each layer gets its own `set`, built from its own values. */
  const commitItemPerNode = (setFor: (node: Node) => { align_self?: AlignSelf | null; margin?: Margin | null; keeps_space?: boolean | null }): boolean => {
    if (editable.length === 0) return false;
    const operations: Operation[] = editable.map((node) => ({ kind: "SetLayoutItem", id: node.id, set: setFor(node) }));
    const batch: CanvasBatch = { expected_revision: document.manifest.revision, operations };
    const ok = apply({ ok: true, batch });
    if (ok && skipped > 0) onInfo?.(t("layoutItem.skipped", { count: String(skipped) }));
    return ok;
  };

  const commitOrder = (value: number | null): boolean => {
    if (editable.length === 0) return false;
    const operations: Operation[] = editable.map((node) => ({ kind: "UpdateNode", id: node.id, patch: { stack_order: value } }));
    const batch: CanvasBatch = { expected_revision: document.manifest.revision, operations };
    const ok = apply({ ok: true, batch });
    if (ok && skipped > 0) onInfo?.(t("layoutItem.skipped", { count: String(skipped) }));
    return ok;
  };

  // Alignment: the cross axis fills, so there is nothing to align on.
  const crossFill = shown.some((node) => (layout.kind === "column" ? node.size_mode[0] : node.size_mode[1]) === "fill");
  const alignValue = common(shown.map((node) => node.align_self ?? null));
  const alignOptions: Array<{ value: string; label: string }> = [
    { value: "", label: t("layoutItem.align.asLayout") },
    { value: "start", label: t("layoutItem.align.start") },
    { value: "center", label: t("layoutItem.align.center") },
    { value: "end", label: t("layoutItem.align.end") },
    ...(layout.kind === "row" || layout.kind === "wrap" ? [{ value: "baseline", label: t("layoutItem.align.baseline") }] : []),
  ];

  // Margin: one value while all four sides agree, four fields otherwise.
  const sideValues = SIDES.map((side) => common(shown.map((node) => marginSide(node.margin, side))));
  const uniform = sideValues.every((value) => value !== MIXED && value === sideValues[0]);
  const showFour = !uniform || userExpanded;
  const setMargin = (next: Margin | null) => {
    if (next && normalizedMargin(next) === undefined) commitItem({ margin: null });
    else commitItem({ margin: next });
  };
  const setUniformMargin = (value: number) => setMargin(value === 0 ? null : { top: value, right: value, bottom: value, left: value });
  // Per layer: the other sides stay as that layer has them (a side that is unset
  // stays unset), so a mixed side never zeroes a layer's own value.
  const setSide = (side: Side, value: number) => {
    commitItemPerNode((node) => {
      const next: Margin = { ...(node.margin ?? {}) };
      next[side] = value;
      return { margin: normalizedMargin(next) ?? null };
    });
  };

  const commitOrderDraft = (raw: string): boolean => {
    const text = raw.trim();
    if (text === "") {
      setOrderError(false);
      // An empty field left without typing changes nothing: only a typed-and-cleared field clears the orders.
      if (!orderTouched) return true;
      return orderValue === null ? true : commitOrder(null);
    }
    const parsed = Number(text);
    if (!Number.isInteger(parsed) || parsed < -99 || parsed > 99) {
      // Said beside the field only: the line there is read out, the panel and the status bar stay quiet.
      setOrderError(true);
      return false;
    }
    setOrderError(false);
    return orderValue === parsed ? true : commitOrder(parsed);
  };

  return (
    <InspectorSection id="layout-item" title={t("layoutItem.title")} open data-testid="layout-item-section">
      {singleInstance ? (
        <p className="lh-inspector-hint" data-testid="layout-item-instance-note">{t("layoutItem.instance")}</p>
      ) : null}
      {layout.kind !== "grid" ? (
        <div className="lh-inspector-field">
          <label htmlFor={`${idPrefix}-align`}>{t("layoutItem.align")}</label>
          <select
            id={`${idPrefix}-align`}
            className="lh-inspector-input"
            data-testid="layout-item-align"
            value={alignValue === MIXED ? "mixed" : alignValue === null ? "" : alignValue}
            disabled={readOnly || crossFill}
            aria-describedby={crossFill ? `${idPrefix}-align-fill` : undefined}
            onChange={(event) => {
              const value = event.currentTarget.value;
              commitItem({ align_self: value ? (value as AlignSelf) : null });
            }}
          >
            {alignValue === MIXED ? <option value="mixed" disabled>{t("layoutItem.mixed")}</option> : null}
            {alignOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          {crossFill ? <p className="lh-inspector-hint" id={`${idPrefix}-align-fill`}>{t("layoutItem.align.fill")}</p> : null}
        </div>
      ) : null}
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-margin`}>{t("layoutItem.margin")}</label>
        {showFour ? (
          <div className="lh-inspector-grid">
            {SIDES.map((side) => (
              <div key={side} className="lh-inspector-field" data-short={side === "top" ? "↑" : side === "right" ? "→" : side === "bottom" ? "↓" : "←"} title={t(`layoutItem.margin.${side}` as never)}>
                <div className="lh-sign-field">
                <NumberField
                  key={`${nodes.map((node) => node.id.value).join(",")}-${side}`}
                  id={`${idPrefix}-margin-${side}`}
                  label={t(`layoutItem.margin.${side}` as never)}
                  data={{ "data-testid": `layout-item-margin-${side}` }}
                  className="lh-inspector-input"
                  value={sideValues[SIDES.indexOf(side)] === MIXED ? null : (sideValues[SIDES.indexOf(side)] as number)}
                  mixedPlaceholder={t("layoutItem.mixed")}
                  min={-1000}
                  max={1000}
                  disabled={readOnly}
                  onCommit={(value) => setSide(side, value)}
                  onInvalid={() => onInvalid?.(t("layoutItem.margin.error"))}
                  onRevert={() => undefined}
                />
                <SignToggle value={sideValues[SIDES.indexOf(side)] === MIXED ? null : (sideValues[SIDES.indexOf(side)] as number)} disabled={readOnly} ariaLabel={t("inspector.changeSign", { name: t(`layoutItem.margin.${side}` as never) })} testId={`layout-item-margin-${side}-sign`} onToggle={(value) => setSide(side, value)} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="lh-sign-field">
          <NumberField
            key={nodes.map((node) => node.id.value).join(",")}
            id={`${idPrefix}-margin`}
            ariaLabel={t("layoutItem.margin.all")}
            data={{ "data-testid": "layout-item-margin" }}
            className="lh-inspector-input"
            value={uniform ? (sideValues[0] as number) : null}
            mixedPlaceholder={t("layoutItem.mixed")}
            min={-1000}
            max={1000}
            disabled={readOnly}
            onCommit={setUniformMargin}
            onInvalid={() => onInvalid?.(t("layoutItem.margin.error"))}
            onRevert={() => undefined}
          />
          <SignToggle value={uniform ? (sideValues[0] as number) : null} disabled={readOnly} ariaLabel={t("inspector.changeSign", { name: t("layoutItem.margin.all") })} testId="layout-item-margin-sign" onToggle={setUniformMargin} />
          </div>
        )}
        {uniform ? (
          <button
            type="button"
            className="lh-inspector-button"
            data-testid={userExpanded ? "layout-item-margin-one-value" : "layout-item-margin-expand"}
            disabled={readOnly && !showFour}
            onClick={() => setUserExpanded(!userExpanded)}
          >
            {userExpanded ? t("layoutItem.margin.oneValue") : t("layoutItem.margin.eachSide")}
          </button>
        ) : null}
      </div>
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-order`}>{t("layoutItem.order")}</label>
        <div className="lh-sign-field">
        <input
          id={`${idPrefix}-order`}
          className="lh-inspector-input"
          data-testid="layout-item-order"
          inputMode="numeric"
          value={orderDraft}
          placeholder={orderValue === MIXED ? t("layoutItem.order.mixed") : t("layoutItem.order.none")}
          disabled={readOnly}
          aria-invalid={orderError || undefined}
          aria-describedby={orderError ? `${idPrefix}-order-error` : undefined}
          onChange={(event) => { setOrderTouched(true); setOrderDraft(event.currentTarget.value); }}
          onBlur={(event) => commitOrderDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              // The focus stays in the field, which a blur would give to the page.
              event.preventDefault();
              commitOrderDraft(event.currentTarget.value);
            } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              const base = orderValue === MIXED || orderValue === null ? 0 : (orderValue as number);
              const next = Math.max(-99, Math.min(99, base + (event.key === "ArrowUp" ? 1 : -1)));
              setOrderDraft(String(next));
              commitOrder(next);
            }
          }}
        />
        <SignToggle value={orderDraft.trim() === "" ? (orderValue === MIXED ? null : (orderValue as number | null)) : (Number.isInteger(Number(orderDraft)) ? Number(orderDraft) : null)} disabled={readOnly} ariaLabel={t("inspector.changeSign", { name: t("layoutItem.order") })} testId="layout-item-order-sign" onToggle={(value) => { setOrderDraft(String(value)); commitOrder(value); }} />
        </div>
        <p className="lh-inspector-hint">{t("layoutItem.order.hint")}</p>
        {orderError ? <p className="lh-field-error" id={`${idPrefix}-order-error`} role="alert" data-testid="layout-item-order-error">{t("layoutItem.order.error")}</p> : null}
      </div>
      {layout.kind !== "grid" ? (
        <div className="lh-inspector-field lh-inspector-toggle">
          <label>
            <input
              ref={keepsRef}
              type="checkbox"
              data-testid="layout-item-keeps-space"
              checked={keepsValue === true}
              disabled={readOnly}
              onChange={(event) => commitItem({ keeps_space: event.currentTarget.checked })}
            />
            {t("layoutItem.keepsSpace")}
          </label>
        </div>
      ) : null}
      {singleInstance && source ? <EditComponentButton componentId={nodes[0]!.component_ref!.value} /> : null}
    </InspectorSection>
  );
};
