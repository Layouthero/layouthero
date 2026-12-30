// V5-F08: the guides in the inspector: the exact position, the page or frame a guide belongs to, its lock, its color
// and its removal, for the chosen guide, for the guides of the page and for those of a frame. Everything the canvas
// does with a pointer is here for the keyboard and for a finger.
import * as React from "react";
import { createId, MAX_GUIDES, parseId, type Document, type Guide, type GuideAxis, type Node, type Operation, type Page } from "@layouthero/core";
import { Lock, LockOpen, Trash2 } from "lucide-react";
import { ColourField } from "../components/ColourField.tsx";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { NumberField } from "../components/NumberField.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type I18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { guidesOf, type GuideRef } from "./guideEdit.ts";
import { makeWorld, worldRect } from "./hierarchyCommand.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";
import type { SceneBox } from "./types.ts";

interface Editing {
  document: Document;
  page: Page;
  apply: (built: NodeCommandResult) => boolean;
  /** The guide chosen on the canvas, and how to choose another. */
  chosen: GuideRef | null;
  onChoose: (guide: GuideRef | null) => void;
  /** The boxes as the engine draws them: a frame inside a frame is not where its own numbers say. */
  scene?: readonly SceneBox[] | null;
  disabled?: boolean;
}

const target = (page: Page, owner: string | null) => ({ page_id: page.id, ...(owner === null ? {} : { node_id: parseId(owner) }) });

function commit(editing: Editing, ...operations: Operation[]): boolean {
  return editing.apply({ ok: true, batch: { expected_revision: editing.document.manifest.revision, operations } });
}

const frameOf = (page: Page, id: string | null): Node | null =>
  id === null ? null : (page.nodes.find((node) => node.id.value === id) ?? null);

/** "Vertical guide 2": the number counts the guides of the same direction of one owner. */
function guideName(t: I18n["t"], guides: readonly Guide[], guide: Guide): string {
  const index = guides.filter((item) => item.axis === guide.axis).findIndex((item) => item.id.value === guide.id.value) + 1;
  return t(guide.axis === "x" ? "inspector.guides.vertical" : "inspector.guides.horizontal", { index });
}

/** Gives a guide to the page or to another frame, where it keeps its place on the canvas. */
function move(editing: Editing, owner: string | null, guide: Guide, to: string | null): void {
  const { page, chosen, onChoose } = editing;
  // Where an owner starts on the canvas; the geometry of a nested frame counts from its parent.
  const world = makeWorld(page, editing.scene);
  const origin = (id: string | null) => (id !== null && world.byId.has(id) ? worldRect(world, id)[guide.axis] : 0);
  const position = Math.round((guide.position + origin(owner) - origin(to)) * 1000) / 1000;
  const taken = guidesOf(page, to).some((item) => item.id.value === guide.id.value);
  const id = taken ? createId() : guide.id;
  // An owner has one guide of each id, so a guide whose id is taken there goes over under a new one.
  const moved = taken
    ? commit(
        editing,
        { kind: "RemoveGuide", ...target(page, owner), id: guide.id },
        { kind: "AddGuide", ...target(page, to), guide: { ...guide, id, position } },
      )
    : commit(editing, { kind: "UpdateGuide", ...target(page, owner), id: guide.id, to: to === null ? null : parseId(to), position });
  if (moved && chosen && chosen.owner === owner && chosen.id === guide.id.value) onChoose({ owner: to, id: id.value });
}

/** One guide. `full` shows where it belongs and its color at once; otherwise they are folded. */
function GuideRow({ editing, owner, guide, full }: { editing: Editing; owner: string | null; guide: Guide; full?: boolean }) {
  const { t } = useI18n();
  const id = React.useId();
  const { page, chosen, onChoose } = editing;
  const frame = frameOf(page, owner);
  const disabled = Boolean(editing.disabled || frame?.locked);
  const name = guideName(t, guidesOf(page, owner), guide);
  const update = (change: { position?: number; locked?: boolean; color?: Guide["color"] | null }) =>
    commit(editing, { kind: "UpdateGuide", ...target(page, owner), id: guide.id, ...change });
  const remove = () => {
    if (commit(editing, { kind: "RemoveGuide", ...target(page, owner), id: guide.id }) && chosen && chosen.owner === owner && chosen.id === guide.id.value) {
      onChoose(null);
    }
  };
  const rest = (
    <div className="lh-guide-more">
      <label htmlFor={`${id}-owner`}>{t("inspector.guides.owner")}</label>
      <select
        id={`${id}-owner`}
        className="lh-inspector-input"
        aria-label={t("inspector.guides.ownerOf", { name })}
        value={owner ?? ""}
        disabled={disabled}
        onChange={(event) => move(editing, owner, guide, event.currentTarget.value || null)}
      >
        <option value="">{t("inspector.guides.page")}</option>
        {page.nodes
          .filter((node) => node.kind === "frame")
          .map((node) => (
            <option key={node.id.value} value={node.id.value} disabled={node.locked && node.id.value !== owner}>
              {layerLabel(node.name)}
            </option>
          ))}
      </select>
      <label htmlFor={`${id}-color`}>{t("inspector.guides.color")}</label>
      <ColourField
        id={`${id}-color`}
        name={t("inspector.guides.colorOf", { name })}
        value={guide.color ?? null}
        placeholder={t("inspector.guides.defaultColor")}
        disabled={disabled}
        onChange={(color) => update({ color: { ...color, a: 255 } })}
      />
      {guide.color ? (
        <button type="button" className="lh-inspector-button" disabled={disabled} onClick={() => update({ color: null })}>
          {t("inspector.guides.resetColor")}
        </button>
      ) : null}
    </div>
  );
  return (
    <li className="lh-guide-row" data-guide-row={guide.id.value}>
      <div className="lh-guide-row-main">
        <span className="lh-guide-name">{name}</span>
        <span aria-hidden="true">{guide.axis.toUpperCase()}</span>
        <NumberField
          id={`${id}-position`}
          ariaLabel={t("inspector.guides.positionOf", { name, axis: guide.axis.toUpperCase() })}
          value={guide.position}
          disabled={disabled}
          onCommit={(position) => update({ position })}
        />
        <label className="lh-inspector-flag" title={t("inspector.guides.lock")} data-on={guide.locked || undefined}>
          <input
            type="checkbox"
            checked={Boolean(guide.locked)}
            disabled={disabled}
            aria-label={t("inspector.guides.lockOf", { name })}
            onChange={() => update({ locked: !guide.locked })}
          />
          {guide.locked ? <Lock size={15} aria-hidden="true" /> : <LockOpen size={15} aria-hidden="true" />}
        </label>
        <button
          type="button"
          className="lh-inspector-button lh-inspector-button--icon"
          aria-label={t("inspector.guides.removeOf", { name })}
          title={t("inspector.guides.remove")}
          disabled={disabled}
          onClick={remove}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
      {full ? (
        rest
      ) : (
        <details className="lh-guide-fold">
          <summary>{t("inspector.guides.more")}</summary>
          {rest}
        </details>
      )}
    </li>
  );
}

/** The guide chosen on the canvas. */
export function ChosenGuide(editing: Editing) {
  const { t } = useI18n();
  const ref = editing.chosen;
  const guide = ref ? guidesOf(editing.page, ref.owner).find((item) => item.id.value === ref.id) : undefined;
  if (!ref || !guide) return null;
  return (
    <section className="lh-inspector-guides" aria-label={t("inspector.guides.chosen")} data-testid="chosen-guide">
      <h3 className="lh-inspector-heading">{t("inspector.guides.chosen")}</h3>
      <ul className="lh-guide-list">
        <GuideRow key={`${ref.owner}:${ref.id}`} editing={editing} owner={ref.owner} guide={guide} full />
      </ul>
      {guide.locked ? <p className="lh-inspector-hint">{t("inspector.guides.lockedHint")}</p> : null}
    </section>
  );
}

function AddGuide({ editing, owner }: { editing: Editing; owner: string | null }) {
  const { t, locale } = useI18n();
  const id = React.useId();
  const [axis, setAxis] = React.useState<GuideAxis>("x");
  const [typed, setTyped] = React.useState<string | null>(null);
  const frame = frameOf(editing.page, owner);
  const guides = guidesOf(editing.page, owner);
  const full = guides.length >= MAX_GUIDES;
  const disabled = Boolean(editing.disabled || frame?.locked || full);
  // In the middle of a frame; a page has no middle.
  const middle = frame ? Math.round(frame.geometry[axis === "x" ? "width" : "height"] / 2) : 0;
  const text = typed ?? formatLocaleNumber(middle, locale);
  const add = () => {
    const position = numberDraft(text, locale);
    if (!Number.isFinite(position)) return;
    if (commit(editing, { kind: "AddGuide", ...target(editing.page, owner), guide: { id: createId(), axis, position } })) {
      setTyped(null);
    }
  };
  return (
    <form
      className="lh-guide-add"
      onSubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <label htmlFor={`${id}-axis`}>{t("inspector.guides.direction")}</label>
      <select id={`${id}-axis`} className="lh-inspector-input" value={axis} disabled={disabled} onChange={(event) => setAxis(event.currentTarget.value === "y" ? "y" : "x")}>
        <option value="x">{t("inspector.guides.directionX")}</option>
        <option value="y">{t("inspector.guides.directionY")}</option>
      </select>
      <label htmlFor={`${id}-position`}>{t("inspector.guides.position")}</label>
      <LocaleNumberInput id={`${id}-position`} className="lh-inspector-input" value={text} disabled={disabled} onChange={setTyped} />
      <button type="submit" className="lh-inspector-button" disabled={disabled}>
        {t("inspector.guides.add")}
      </button>
      {full ? <p className="lh-inspector-hint">{t("inspector.guides.full", { count: MAX_GUIDES })}</p> : null}
    </form>
  );
}

/** The guides of the page (`owner` null) or of one frame, and the way to add one without a ruler. */
export function GuideSection({ owner, ...editing }: Editing & { owner: string | null }) {
  const { t } = useI18n();
  const guides = guidesOf(editing.page, owner);
  const frame = frameOf(editing.page, owner);
  const title = t(owner === null ? "inspector.guides.pageTitle" : "inspector.guides.title");
  return (
    <InspectorSection id={owner === null ? "page-guides" : "guides"} title={title} open={guides.length > 0} note={guides.length || undefined}>
      <section className="lh-inspector-guides" aria-label={title}>
        <p className="lh-inspector-hint">{t(owner === null ? "inspector.guides.pageHint" : "inspector.guides.hint")}</p>
        {frame?.locked ? <p className="lh-inspector-hint">{t("inspector.guides.frameLocked")}</p> : null}
        {guides.length > 0 ? (
          <ul className="lh-guide-list">
            {guides.map((guide) => (
              <GuideRow key={`${owner}:${guide.id.value}`} editing={editing} owner={owner} guide={guide} />
            ))}
          </ul>
        ) : null}
        <AddGuide key={owner ?? ""} editing={editing} owner={owner} />
      </section>
    </InspectorSection>
  );
}
