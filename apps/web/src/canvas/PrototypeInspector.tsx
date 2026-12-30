import * as React from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import {
  PROTOTYPE_DEFAULT_TRANSITION_MS,
  PROTOTYPE_EASINGS,
  PROTOTYPE_MAX_DELAY_MS,
  PROTOTYPE_MAX_TRANSITION_MS,
  PROTOTYPE_MIN_DELAY_MS,
  PROTOTYPE_MIN_TRANSITION_MS,
  PROTOTYPE_OVERLAY_POSITIONS,
  PROTOTYPE_TRIGGERS,
  createId,
  createPrototypeLinkBatch,
  defaultVariantMap,
  deletePrototypeLinkBatch,
  documentInUse,
  isValidPrototypeDelay,
  isValidTransitionDuration,
  linksFromNode,
  owningFrame,
  parseId,
  setPrototypeStartFrameBatch,
  variantChangeProblem,
  type Document,
  type Node,
  type Page,
  type PrototypeAction,
  type PrototypeEasing,
  type PrototypeLink,
  type PrototypeOverlayPosition,
  type PrototypeTrigger,
} from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { isInsideFrame, variantValuesText } from "../play/hotspots.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";
import { setPrototypeSectionOpen } from "./prototypeUiState.ts";
import "./prototype.css";

export interface PrototypeInspectorProps {
  document: Document;
  page: Page;
  node: Node;
  disabled: boolean;
  /** Runs preview + apply and reports errors itself. Returns true when applied. */
  apply: (built: NodeCommandResult) => boolean;
  /** Arranges the frames of the page by the links between them (V5-F08). */
  onArrange?: () => void;
}

/** Links of the selected layer, "Set as start screen" on a frame. Every edit is one validated command. */
export const PrototypeInspector: React.FC<PrototypeInspectorProps> = ({ document, page, node, disabled, apply, onArrange }) => {
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  const frames = page.nodes.filter((item) => item.kind === "frame");
  const [target, setTarget] = React.useState("");
  const [trigger, setTrigger] = React.useState<PrototypeTrigger>("click");
  const [delay, setDelay] = React.useState("1000");
  const [delayError, setDelayError] = React.useState(false);
  const [action, setAction] = React.useState<"navigate" | PrototypeAction>("navigate");
  const [position, setPosition] = React.useState<PrototypeOverlayPosition>("center");
  const [modal, setModal] = React.useState(true);
  const [closeOutside, setCloseOutside] = React.useState(false);
  const [instanceId, setInstanceId] = React.useState("");
  // Axis name → chosen value; an axis without an entry (or "") keeps its value.
  const [picked, setPicked] = React.useState<Record<string, string> | null>(null);
  const [valuesError, setValuesError] = React.useState(false);
  const [dissolve, setDissolve] = React.useState(false);
  const [duration, setDuration] = React.useState(String(PROTOTYPE_DEFAULT_TRANSITION_MS));
  const [durationError, setDurationError] = React.useState(false);
  const [easing, setEasing] = React.useState<PrototypeEasing>("ease_in_out");
  // Filled fields look like a link that is already there, so they come only when a link is being made.
  // The same fields change a link that is there: they open under its row.
  // Another layer begins without the form.
  const [form, setForm] = useStateOf<"new" | { link: string } | null>(node.id.value, null);
  const adding = form === "new";
  const editedId = form !== null && form !== "new" ? form.link : null;
  const opener = React.useRef<HTMLButtonElement>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const firstField = React.useRef<HTMLSelectElement>(null);
  /** The row the keyboard goes back to; nothing: the button that adds a link. */
  const backTo = React.useRef<string | null>(null);
  const wasOpen = React.useRef<typeof form>(null);
  // With another layer the keyboard stays where the person is.
  React.useEffect(() => {
    wasOpen.current = null;
  }, [node.id.value]);
  React.useEffect(() => {
    if (form !== null && form !== wasOpen.current) firstField.current?.focus();
    else if (form === null && wasOpen.current !== null) {
      const row = [...(list.current?.querySelectorAll<HTMLElement>("li[data-link-id]") ?? [])].find((item) => item.dataset.linkId === backTo.current);
      // The row of a changed link comes with the document, which may be one render later.
      if (!row && backTo.current !== null) return;
      (row?.querySelector<HTMLElement>("[data-prototype-edit]") ?? opener.current)?.focus();
    }
    wasOpen.current = form;
  }, [form, page]);
  // The canvas shows links while this is on screen: with another tab, or no layer selected, it does not.
  React.useEffect(() => {
    setPrototypeSectionOpen(true);
    return () => setPrototypeSectionOpen(false);
  }, []);

  const links = linksFromNode(page, node.id.value);
  const nameOf = (id: string) => page.nodes.find((item) => item.id.value === id)?.name ?? null;
  const isStart = page.prototype?.start_frame_id?.value === node.id.value;
  const effectiveTarget = target && frames.some((frame) => frame.id.value === target) ? target : (frames[0]?.id.value ?? "");

  // close_overlay and set_variant need a frame that owns the layer; it is also the link's target.
  const ownFrame = owningFrame(page, node);
  // Instances anywhere inside that frame whose component has variant axes.
  const instances = ownFrame
    ? page.nodes.flatMap((item) => {
        if (item.kind !== "instance" || !isInsideFrame(page, item, ownFrame.id.value)) return [];
        const component = documentInUse(document).components.find((entry) => entry.id.value === item.component_ref?.value);
        return component?.variant_axes?.length ? [{ node: item, component }] : [];
      })
    : [];
  const effectiveAction =
    (action === "close_overlay" && !ownFrame) || (action === "set_variant" && instances.length === 0) ? "navigate" : action;
  const keepsFrame = effectiveAction === "close_overlay" || effectiveAction === "set_variant";
  const linkTarget = keepsFrame ? ownFrame!.id.value : effectiveTarget;

  const instance = instances.find((entry) => entry.node.id.value === instanceId) ?? instances[0] ?? null;
  const axes = instance?.component.variant_axes ?? [];
  // Until the user picks, propose the first other value of the first axis.
  const values: Record<string, string> = {};
  if (instance) {
    const current = { ...defaultVariantMap(instance.component), ...instance.node.variant };
    const first = axes[0]!;
    const proposed = picked ?? { [first.name]: first.values.find((value) => value !== current[first.name]) ?? "" };
    for (const axis of axes) {
      const value = proposed[axis.name];
      if (value && axis.values.includes(value)) values[axis.name] = value;
    }
  }

  const run = (build: () => ReturnType<typeof createPrototypeLinkBatch>): boolean => apply({ ok: true, batch: build() });

  const clearErrors = () => {
    setDelayError(false);
    setDurationError(false);
    setValuesError(false);
  };
  const openNew = () => {
    backTo.current = null;
    clearErrors();
    setForm("new");
  };
  const openLink = (link: PrototypeLink) => {
    backTo.current = link.id.value;
    clearErrors();
    setAction(link.action ?? "navigate");
    setTarget(link.target_frame_id.value);
    setTrigger(link.trigger);
    if (link.delay_ms !== undefined) setDelay(String(link.delay_ms));
    setPosition(link.overlay?.position ?? "center");
    setModal(link.overlay?.modal ?? true);
    setCloseOutside(link.overlay?.close_on_outside_click ?? false);
    setInstanceId(link.variant_change?.instance_node_id.value ?? "");
    setPicked(link.variant_change ? { ...link.variant_change.values } : null);
    setDissolve(link.transition !== undefined);
    if (link.transition) {
      setDuration(String(link.transition.duration_ms));
      setEasing(link.transition.easing);
    }
    setForm({ link: link.id.value });
  };

  const saveLink = () => {
    if (!linkTarget) return;
    let delayMs: number | undefined;
    if (trigger === "after_delay") {
      const parsed = numberDraft(delay, locale);
      if (!isValidPrototypeDelay(parsed)) {
        setDelayError(true);
        return;
      }
      delayMs = parsed;
    }
    setDelayError(false);
    const durationMs = numberDraft(duration, locale);
    if (dissolve && !isValidTransitionDuration(durationMs)) {
      setDurationError(true);
      return;
    }
    setDurationError(false);
    if (effectiveAction === "set_variant" && Object.keys(values).length === 0) {
      setValuesError(true);
      return;
    }
    setValuesError(false);
    const id = createId();
    const saved = run(() => {
      const made = createPrototypeLinkBatch(document, page.id, {
        id,
        sourceNodeId: node.id,
        trigger,
        targetFrameId: parseId(linkTarget),
        ...(effectiveAction !== "navigate" ? { action: effectiveAction } : {}),
        ...(effectiveAction === "open_overlay"
          ? { overlay: { modal, position, ...(closeOutside ? { close_on_outside_click: true } : {}) } }
          : {}),
        ...(effectiveAction === "set_variant" ? { variantChange: { instance_node_id: instance!.node.id, values } } : {}),
        ...(dissolve ? { transition: { kind: "dissolve" as const, duration_ms: durationMs, easing } } : {}),
        ...(delayMs !== undefined ? { delayMs } : {}),
      });
      // A changed link takes the place of the old one in one step, so one undo brings the old one back.
      if (editedId === null) return made;
      const old = deletePrototypeLinkBatch(document, page.id, parseId(editedId));
      return { ...old, operations: [...old.operations, ...made.operations] };
    });
    if (!saved) return;
    if (editedId !== null) backTo.current = id.value;
    setForm(null);
  };

  const fields = (
    <div
      className="lh-prototype-add"
      role="group"
      aria-label={t(editedId === null ? "proto.new" : "proto.change")}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        setForm(null);
      }}
    >
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-action`}>{t("proto.action")}</label>
        <select
          ref={firstField}
          id={`${idPrefix}-action`}
          className="lh-inspector-input"
          value={effectiveAction}
          disabled={disabled}
          onChange={(event) => setAction(event.currentTarget.value as "navigate" | PrototypeAction)}
          data-testid="prototype-action"
        >
          <option value="navigate">{t("proto.action.navigate")}</option>
          <option value="open_overlay">{t("proto.action.open_overlay")}</option>
          <option value="close_overlay" disabled={!ownFrame}>
            {t("proto.action.close_overlay")}
          </option>
          <option value="set_variant" disabled={instances.length === 0}>
            {t("proto.action.set_variant")}
          </option>
        </select>
      </div>
      {keepsFrame ? null : (
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-target`}>{t("proto.target")}</label>
        <select
          id={`${idPrefix}-target`}
          className="lh-inspector-input"
          value={effectiveTarget}
          disabled={disabled}
          onChange={(event) => setTarget(event.currentTarget.value)}
          data-testid="prototype-target"
        >
          {frames.map((frame) => (
            <option key={frame.id.value} value={frame.id.value}>
              {layerLabel(frame.name)}
            </option>
          ))}
        </select>
      </div>
      )}
      {effectiveAction === "set_variant" && instance ? (
        <>
          <div className="lh-inspector-field">
            <label htmlFor={`${idPrefix}-instance`}>{t("proto.variant.instance")}</label>
            <select
              id={`${idPrefix}-instance`}
              className="lh-inspector-input"
              value={instance.node.id.value}
              disabled={disabled}
              onChange={(event) => {
                setInstanceId(event.currentTarget.value);
                setPicked(null);
                setValuesError(false);
              }}
              data-testid="prototype-variant-instance"
            >
              {instances.map((entry) => (
                <option key={entry.node.id.value} value={entry.node.id.value}>
                  {layerLabel(entry.node.name)}
                </option>
              ))}
            </select>
          </div>
          {axes.map((axis, index) => (
            <div className="lh-inspector-field" key={axis.name}>
              <label htmlFor={`${idPrefix}-axis-${index}`}>{axis.name}</label>
              <select
                id={`${idPrefix}-axis-${index}`}
                className="lh-inspector-input"
                value={values[axis.name] ?? ""}
                disabled={disabled}
                onChange={(event) => {
                  setPicked({ ...values, [axis.name]: event.currentTarget.value });
                  setValuesError(false);
                }}
                data-testid={`prototype-variant-axis-${axis.name}`}
              >
                <option value="">{t("proto.variant.keep")}</option>
                {axis.values.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {valuesError ? (
            <p className="lh-inspector-status lh-inspector-status--error" role="alert">
              {t("proto.variant.pickValue")}
            </p>
          ) : null}
        </>
      ) : null}
      {effectiveAction === "open_overlay" ? (
        <>
          <div className="lh-inspector-field">
            <label htmlFor={`${idPrefix}-position`}>{t("proto.overlay.position")}</label>
            <select
              id={`${idPrefix}-position`}
              className="lh-inspector-input"
              value={position}
              disabled={disabled}
              onChange={(event) => setPosition(event.currentTarget.value as PrototypeOverlayPosition)}
              data-testid="prototype-overlay-position"
            >
              {PROTOTYPE_OVERLAY_POSITIONS.map((item) => (
                <option key={item} value={item}>
                  {t(`proto.overlay.pos.${item}`)}
                </option>
              ))}
            </select>
          </div>
          <label className="lh-prototype-check">
            <input
              type="checkbox"
              checked={modal}
              disabled={disabled}
              onChange={(event) => setModal(event.currentTarget.checked)}
              data-testid="prototype-overlay-modal"
            />
            {t("proto.overlay.modal")}
          </label>
          <label className="lh-prototype-check">
            <input
              type="checkbox"
              checked={closeOutside}
              disabled={disabled}
              onChange={(event) => setCloseOutside(event.currentTarget.checked)}
              data-testid="prototype-overlay-outside"
            />
            {t("proto.overlay.closeOutside")}
          </label>
        </>
      ) : null}
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-trigger`}>{t("proto.trigger")}</label>
        <select
          id={`${idPrefix}-trigger`}
          className="lh-inspector-input"
          value={trigger}
          disabled={disabled}
          onChange={(event) => setTrigger(event.currentTarget.value as PrototypeTrigger)}
          data-testid="prototype-trigger"
        >
          {PROTOTYPE_TRIGGERS.map((item) => (
            <option key={item} value={item}>
              {t(`proto.trigger.${item}`)}
            </option>
          ))}
        </select>
      </div>
      {trigger === "after_delay" ? (
        <div className="lh-inspector-field">
          <label htmlFor={`${idPrefix}-delay`}>{t("proto.delay")}</label>
          <LocaleNumberInput
            id={`${idPrefix}-delay`}
            className="lh-inspector-input"
            inputMode="numeric"
            value={delay}
            disabled={disabled}
            aria-invalid={delayError || undefined}
            onChange={(val) => {
              setDelay(val);
              setDelayError(false);
            }}
            data-testid="prototype-delay"
          />
          {delayError ? (
            <p className="lh-inspector-status lh-inspector-status--error" role="alert">
              {t("proto.delayInvalid", { min: String(PROTOTYPE_MIN_DELAY_MS), max: String(PROTOTYPE_MAX_DELAY_MS) })}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="lh-inspector-field">
        <label htmlFor={`${idPrefix}-transition`}>{t("proto.transition")}</label>
        <select
          id={`${idPrefix}-transition`}
          className="lh-inspector-input"
          value={dissolve ? "dissolve" : "none"}
          disabled={disabled}
          onChange={(event) => setDissolve(event.currentTarget.value === "dissolve")}
          data-testid="prototype-transition"
        >
          <option value="none">{t("proto.transition.none")}</option>
          <option value="dissolve">{t("proto.transition.dissolve")}</option>
        </select>
      </div>
      {dissolve ? (
        <>
          <div className="lh-inspector-field">
            <label htmlFor={`${idPrefix}-duration`}>{t("proto.transition.duration")}</label>
            <LocaleNumberInput
              id={`${idPrefix}-duration`}
              className="lh-inspector-input"
              inputMode="numeric"
              value={duration}
              disabled={disabled}
              aria-invalid={durationError || undefined}
              onChange={(val) => {
              setDuration(val);
              setDurationError(false);
            }}
              data-testid="prototype-transition-duration"
            />
            {durationError ? (
              <p className="lh-inspector-status lh-inspector-status--error" role="alert">
                {t("proto.transition.durationInvalid", {
                  min: String(PROTOTYPE_MIN_TRANSITION_MS),
                  max: String(PROTOTYPE_MAX_TRANSITION_MS),
                })}
              </p>
            ) : null}
          </div>
          <div className="lh-inspector-field">
            <label htmlFor={`${idPrefix}-easing`}>{t("proto.transition.easing")}</label>
            <select
              id={`${idPrefix}-easing`}
              className="lh-inspector-input"
              value={easing}
              disabled={disabled}
              onChange={(event) => setEasing(event.currentTarget.value as PrototypeEasing)}
              data-testid="prototype-transition-easing"
            >
              {PROTOTYPE_EASINGS.map((item) => (
                <option key={item} value={item}>
                  {t(`proto.transition.easing.${item}`)}
                </option>
              ))}
            </select>
          </div>
        </>
      ) : null}
      <div className="lh-prototype-actions">
        <button type="button" className="lh-inspector-button" onClick={() => setForm(null)}>
          {t("proto.cancel")}
        </button>
        <button
          type="button"
          className="lh-inspector-button lh-inspector-button--primary"
          disabled={disabled || !linkTarget}
          onClick={saveLink}
          data-testid="prototype-add"
        >
          {t(editedId === null ? "proto.add" : "proto.save")}
        </button>
      </div>
    </div>
  );

  return (
    <section className="lh-inspector-prototype" data-testid="prototype-section" aria-label={t("proto.title")}>
      {/* Said until there is a link on the page: from then on the links say it themselves. */}
      {(page.prototype?.links.length ?? 0) === 0 ? <p className="lh-inspector-hint">{t("proto.hint")}</p> : null}

      {node.kind === "frame" ? (
        <div className="lh-inspector-field">
          {isStart ? <p className="lh-inspector-hint" data-testid="prototype-is-start">{t("proto.startIs")}</p> : null}
          <button
            type="button"
            className="lh-inspector-button"
            disabled={disabled}
            data-testid="prototype-start-toggle"
            onClick={() => run(() => setPrototypeStartFrameBatch(document, page.id, isStart ? null : node.id))}
          >
            {isStart ? t("proto.startClear") : t("proto.startSet")}
          </button>
        </div>
      ) : null}

      <h4 className="lh-inspector-subheading">{t("proto.links")}</h4>
      {links.length === 0 ? (
        <p className="lh-inspector-hint" data-testid="prototype-no-links">{t("proto.noLinks")}</p>
      ) : (
        <ul ref={list} className="lh-prototype-links" data-testid="prototype-links">
          {links.map((link) => {
            const targetName = nameOf(link.target_frame_id.value);
            const triggerText =
              link.delay_ms !== undefined
                ? t("proto.triggerDelay", { trigger: t(`proto.trigger.${link.trigger}`), delay: String(link.delay_ms) })
                : t(`proto.trigger.${link.trigger}`);
            const rowKey =
              link.action === "open_overlay" ? "proto.linkRowOpen" : link.action === "close_overlay" ? "proto.linkRowClose" : "proto.linkRow";
            const change = link.variant_change;
            const base = change
              ? t("proto.linkRowVariant", {
                  trigger: triggerText,
                  instance: nameOf(change.instance_node_id.value) ?? change.instance_node_id.value,
                  values: variantValuesText(change.values),
                })
              : t(rowKey, { trigger: triggerText, target: targetName ?? link.target_frame_id.value });
            const label = link.transition
              ? t("proto.linkRowTransition", { label: base, duration: String(link.transition.duration_ms) })
              : base;
            const problem = change ? variantChangeProblem(page, link, documentInUse(document).components) : null;
            return (
              <li
                key={link.id.value}
                data-link-id={link.id.value}
                data-dangling={targetName === null ? "true" : undefined}
                data-problem={problem ?? undefined}
              >
                <div className="lh-prototype-link-row">
                  <button
                    type="button"
                    className="lh-prototype-link-label"
                    data-prototype-edit
                    disabled={disabled}
                    aria-expanded={editedId === link.id.value}
                    aria-label={t("proto.changeAria", { label })}
                    title={t("proto.change")}
                    data-testid={`prototype-edit-${link.id.value}`}
                    onClick={() => (editedId === link.id.value ? setForm(null) : openLink(link))}
                  >
                    <span>{label}</span>
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <Button
                    variant="icon"
                    size="compact"
                    disabled={disabled}
                    aria-label={t("proto.removeAria", { label })}
                    title={t("proto.remove")}
                    data-testid={`prototype-remove-${link.id.value}`}
                    onClick={() => run(() => deletePrototypeLinkBatch(document, page.id, link.id))}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </div>
                {editedId === link.id.value ? fields : null}
                {targetName === null ? (
                  <p className="lh-inspector-status lh-inspector-status--error" role="alert">
                    {t("proto.dangling")}
                  </p>
                ) : null}
                {problem ? (
                  <p className="lh-inspector-status lh-inspector-status--error" role="alert">
                    {t(`proto.variantProblem.${problem}`)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {frames.length === 0 ? (
        <p className="lh-inspector-hint">{t("proto.noFrames")}</p>
      ) : adding ? (
        fields
      ) : (
        <button ref={opener} type="button" className="lh-inspector-button lh-prototype-open" disabled={disabled} onClick={openNew} data-testid="prototype-open-form">
          <Plus size={14} aria-hidden="true" /> {t("proto.add")}
        </button>
      )}
      {onArrange && (page.prototype?.links.length ?? 0) > 0 ? (
        <button type="button" className="lh-inspector-button" disabled={disabled} onClick={onArrange} data-testid="prototype-arrange">
          {t("arrange.byLinks")}
        </button>
      ) : null}
    </section>
  );
};
