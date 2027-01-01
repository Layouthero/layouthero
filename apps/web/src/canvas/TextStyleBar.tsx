// The small bar over a text that is being written: the style of the selected letters and the list of their lines.
import * as React from "react";
import { Bold, Italic, Link, List, ListIndentDecrease, ListIndentIncrease, ListOrdered, RemoveFormatting, SlidersHorizontal, Strikethrough, Subscript, Superscript, Underline } from "lucide-react";
import { allFamilies, colorValueToHex, decorationThickness, familyFaces, isItalicFamily, scriptBox, underlineOffset, type Document, type TextColor, type TextFormat } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { CLEAR_FORMAT, formatRefusal, listDraft, paragraphAt, selectionLook, tabInList, toggleFormat, type DraftFaces, type FormatRefusal, type TextDraft, type TextSelection } from "./textDraft.ts";
import { LinkField } from "./LinkField.tsx";

export interface TextStyleBarProps {
  draft: TextDraft;
  selection: TextSelection;
  faces: DraftFaces;
  /** Of the text where a range says nothing: what the fields show then. */
  fontSize: number;
  colour: string;
  /** Changes of the same field in a row, as when a colour is dragged, are one undo step. */
  onFormat: (format: TextFormat, merge?: string) => void;
  /** The lines of the selection were made a list, moved a level or made plain. */
  onList: (next: TextDraft) => void;
  /** Why the last change was not made, or null. */
  refusal: FormatRefusal | null;
  onRefuse: (refusal: FormatRefusal | null) => void;
  /** Back to writing, with the selection as it was. */
  onDone: () => void;
  /** The project, for the link field's pages and places. Without it the link panel keeps an address only. */
  document?: Document;
  style?: React.CSSProperties;
  barRef?: React.Ref<HTMLDivElement>;
}

const hexColour = (hex: string): TextColor => ({
  r: Number.parseInt(hex.slice(1, 3), 16),
  g: Number.parseInt(hex.slice(3, 5), 16),
  b: Number.parseInt(hex.slice(5, 7), 16),
  a: 255,
});

export const TextStyleBar: React.FC<TextStyleBarProps> = ({ draft, selection, faces, fontSize, colour, onFormat, onList, refusal, onRefuse, onDone, style, barRef, document }) => {
  const { t } = useI18n();
  const id = React.useId();
  const look = selectionLook(draft, selection, faces);
  const [linking, setLinking] = React.useState(false);
  const linked = typeof look.link === "string" ? look.link : "";
  const linkedRuns = draft.runs.filter((run) => run.start >= selection.start && run.end <= selection.end && run.link !== undefined);
  const linkNewTab = linkedRuns.length > 0 && linkedRuns.every((run) => run.link_new_tab === true);
  const [address, setAddress] = React.useState(linked);
  const [size, setSize] = React.useState<string | null>(null);
  const [underlining, setUnderlining] = React.useState(false);
  /** A thickness or offset being typed. */
  const [typed, setTyped] = React.useState<{ key: "underline_thickness" | "underline_offset"; value: string } | null>(null);
  const families = allFamilies(faces.fonts);
  // An italic file is reached with the italic button of its family, not as a typeface of its own.
  const listed = families.filter((name) => !isItalicFamily(name) || !families.includes(name.replace(/\s(?:italic|oblique)$/i, "")));
  const family = look.family === "mixed" ? null : look.family;
  const weights = family ? familyFaces(family, faces.fonts) : [];
  const shownSize = look.size === "mixed" ? "" : String(look.size ?? fontSize);
  const ownSize = typeof look.size === "number" ? look.size : fontSize;
  /** The size the selected letters are drawn at, which the usual underline follows. */
  const letterSize = typeof look.position === "string" && look.position !== "mixed" ? scriptBox(ownSize, look.position).size : ownSize;
  const shownColour =
    look.color === "mixed" || look.color === undefined ? colour : colorValueToHex({ ...look.color, a: 255 }).slice(0, 7);

  /** Refuses what cannot be drawn, with a message; otherwise makes the change. */
  const apply = (format: TextFormat, merge?: string): boolean => {
    const why = formatRefusal(draft, selection, format, faces);
    onRefuse(why);
    if (why) return false;
    onFormat(format, merge);
    return true;
  };
  const commitSize = () => {
    if (size === null) return;
    const value = Number(size);
    if (size.trim() !== "" && Number.isFinite(value) && value >= 1 && value <= 10_000 && size !== shownSize) apply({ font_size: value });
    setSize(null);
  };
  /** Empty: as the size of the letters says. */
  const commitLine = () => {
    if (typed === null) return;
    const value = typed.value.trim() === "" ? null : Number(typed.value);
    const least = typed.key === "underline_thickness" ? 0.1 : -1000;
    if (value === null || (Number.isFinite(value) && value >= least && value <= 1000)) apply({ [typed.key]: value });
    setTyped(null);
  };
  /** `usual`: what the size of the letters gives, shown where nothing else is set. */
  const lineField = (key: "underline_thickness" | "underline_offset", label: string, shown: number | undefined | "mixed", usual: number) => (
    <label className="lh-text-bar-line">
      <span>{label}</span>
      <input
        type="number"
        step="any"
        placeholder={shown === "mixed" ? t("multi.mixed") : String(usual)}
        value={typed?.key === key ? typed.value : typeof shown === "number" ? String(shown) : ""}
        onChange={(event) => setTyped({ key, value: event.currentTarget.value })}
        onBlur={commitLine}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commitLine();
        }}
      />
    </label>
  );
  const lineColour =
    look.underlineColor === "mixed" || look.underlineColor === undefined ? shownColour : colorValueToHex({ ...look.underlineColor, a: 255 }).slice(0, 7);
  const toggle = (label: string, pressed: boolean, icon: React.ReactNode, press: () => void) => (
    <button type="button" tabIndex={0} className="lh-text-bar-button" aria-label={label} title={label} aria-pressed={pressed} onClick={press}>
      {icon}
    </button>
  );
  // A selection that ends after a line feed, as a whole line picked up does, leaves the line below alone.
  const lines = [...draft.characters][selection.end - 1] === "\n" ? { start: selection.start, end: Math.max(selection.start, selection.end - 1) } : selection;
  const first = paragraphAt(draft.characters, lines.start).paragraph;
  const last = paragraphAt(draft.characters, lines.end).paragraph;
  const kinds = new Map((draft.items ?? []).map((item) => [item.paragraph, item.kind]));
  const isList = (kind: "bullet" | "number") => Array.from({ length: last - first + 1 }, (_, at) => kinds.get(first + at)).every((own) => own === kind);
  const listButton = (kind: "bullet" | "number", icon: React.ReactNode) =>
    toggle(t(`inspector.list.${kind}`), isList(kind), icon, () => onList(listDraft(draft, first, last, isList(kind) ? null : { kind })));
  const levelButton = (outward: boolean, label: string, icon: React.ReactNode) => {
    const next = tabInList(draft, lines, outward);
    const moves = next !== null && JSON.stringify(next.items) !== JSON.stringify(draft.items);
    return (
      <button type="button" tabIndex={0} className="lh-text-bar-button" aria-label={label} title={label} disabled={!moves} onClick={() => moves && onList(next)}>
        {icon}
      </button>
    );
  };
  const message = refusal
    ? refusal.reason === "italic" || refusal.reason === "upright" || refusal.reason === "typeface"
      ? t(`textStyle.refused.${refusal.reason}`, { family: refusal.family })
      : t(`textStyle.refused.${refusal.reason}`)
    : null;

  return (
    <div
      ref={barRef}
      className="lh-text-bar"
      data-text-style-bar="true"
      role="toolbar"
      aria-label={t("textStyle.bar")}
      style={style}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape") return;
        event.preventDefault();
        if (linking) setLinking(false);
        onDone();
      }}
    >
      {/* With a finger these scroll sideways in one row, so that the bar does not cover the canvas. */}
      <div className="lh-text-bar-tools">
        <select
          className="lh-text-bar-family"
          aria-label={t("textStyle.typeface")}
          title={t("textStyle.typeface")}
          value={family ?? ""}
          onChange={(event) => apply({ font_family: event.currentTarget.value })}
        >
          {family === null ? <option value="">{t("multi.mixed")}</option> : null}
          {family !== null && !listed.includes(family) ? <option value={family}>{family}</option> : null}
          {listed.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          className="lh-text-bar-weight"
          aria-label={t("textStyle.weight")}
          title={t("textStyle.weight")}
          value={look.weight === "mixed" ? "" : look.weight}
          disabled={weights.length < 2}
          onChange={(event) => apply({ font_weight: Number(event.currentTarget.value) })}
        >
          {look.weight === "mixed" ? <option value="">{t("multi.mixed")}</option> : null}
          {typeof look.weight === "number" && !weights.some((face) => face.weight === look.weight) ? (
            <option value={look.weight}>{look.weight}</option>
          ) : null}
          {weights.map((face) => (
            <option key={face.id} value={face.weight}>
              {face.style}
            </option>
          ))}
        </select>
        <input
          className="lh-text-bar-size"
          type="number"
          min={1}
          max={10_000}
          aria-label={t("textStyle.size")}
          title={t("textStyle.size")}
          placeholder={look.size === "mixed" ? t("multi.mixed") : undefined}
          value={size ?? shownSize}
          onChange={(event) => setSize(event.currentTarget.value)}
          onBlur={commitSize}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitSize();
            }
          }}
        />
        <input
          className="lh-text-bar-colour"
          type="color"
          aria-label={t("textStyle.color")}
          title={t("textStyle.color")}
          value={shownColour}
          onChange={(event) => apply({ color: hexColour(event.currentTarget.value) }, "color")}
        />
        <select
          className="lh-text-bar-case"
          aria-label={t("textStyle.case")}
          title={t("textStyle.case")}
          value={look.case === "mixed" ? "" : (look.case ?? "none")}
          onChange={(event) => apply({ case: event.currentTarget.value === "none" ? null : (event.currentTarget.value as "upper" | "lower" | "title") })}
        >
          {look.case === "mixed" ? <option value="">{t("multi.mixed")}</option> : null}
          <option value="none">{t("textStyle.case.none")}</option>
          <option value="upper">{t("textStyle.case.upper")}</option>
          <option value="lower">{t("textStyle.case.lower")}</option>
          <option value="title">{t("textStyle.case.title")}</option>
        </select>
        {toggle(t("textStyle.bold"), look.weight !== "mixed" && look.weight >= 600, <Bold size={15} aria-hidden="true" />, () =>
          apply(toggleFormat(draft, selection, "bold", faces)),
        )}
        {toggle(t("textStyle.italic"), look.italic, <Italic size={15} aria-hidden="true" />, () => apply(toggleFormat(draft, selection, "italic", faces)))}
        {toggle(t("textStyle.underline"), look.underline, <Underline size={15} aria-hidden="true" />, () => apply({ underline: !look.underline }))}
        {toggle(t("textStyle.strikethrough"), look.strikethrough, <Strikethrough size={15} aria-hidden="true" />, () =>
          apply({ strikethrough: !look.strikethrough }),
        )}
        {toggle(t("textStyle.superscript"), look.position === "super", <Superscript size={15} aria-hidden="true" />, () =>
          apply({ position: look.position === "super" ? null : "super" }),
        )}
        {toggle(t("textStyle.subscript"), look.position === "sub", <Subscript size={15} aria-hidden="true" />, () =>
          apply({ position: look.position === "sub" ? null : "sub" }),
        )}
        <button
          type="button"
          tabIndex={0}
          className="lh-text-bar-button"
          aria-label={t("textStyle.underlineOptions")}
          title={t("textStyle.underlineOptions")}
          aria-expanded={underlining && look.underline}
          disabled={!look.underline}
          onClick={() => setUnderlining(!underlining)}
        >
          <SlidersHorizontal size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          tabIndex={0}
          className="lh-text-bar-button"
          aria-label={t("textStyle.link")}
          title={t("textStyle.link")}
          aria-pressed={look.link !== undefined}
          aria-expanded={linking}
          onClick={() => {
            setAddress(linked);
            onRefuse(null);
            setLinking(!linking);
          }}
        >
          <Link size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          tabIndex={0}
          className="lh-text-bar-button"
          aria-label={t("textStyle.clear")}
          title={t("textStyle.clear")}
          disabled={!look.styled}
          onClick={() => apply(CLEAR_FORMAT)}
        >
          <RemoveFormatting size={15} aria-hidden="true" />
        </button>
        {listButton("bullet", <List size={15} aria-hidden="true" />)}
        {listButton("number", <ListOrdered size={15} aria-hidden="true" />)}
        {kinds.size > 0 ? (
          <>
            {levelButton(true, t("inspector.list.outdent"), <ListIndentDecrease size={15} aria-hidden="true" />)}
            {levelButton(false, t("inspector.list.indent"), <ListIndentIncrease size={15} aria-hidden="true" />)}
          </>
        ) : null}
      </div>
      {underlining && look.underline ? (
        <div className="lh-text-bar-under">
          {lineField("underline_thickness", t("textStyle.thickness"), look.underlineThickness, decorationThickness(letterSize))}
          {lineField("underline_offset", t("textStyle.offset"), look.underlineOffset, underlineOffset(letterSize))}
          <input
            className="lh-text-bar-colour"
            type="color"
            aria-label={t("textStyle.underlineColor")}
            title={t("textStyle.underlineColor")}
            value={lineColour}
            onChange={(event) => apply({ underline_color: hexColour(event.currentTarget.value) }, "underline-color")}
          />
          <button type="button" tabIndex={0} className="lh-button lh-button--ghost lh-button--compact" onClick={() => apply({ underline_thickness: null, underline_offset: null, underline_color: null })}>
            {t("textStyle.auto")}
          </button>
        </div>
      ) : null}
      {linking && document ? (
        <div className="lh-text-bar-link">
          <LinkField
            document={document}
            value={linked ? { to: linked, ...(linkNewTab ? { new_tab: true as const } : {}) } : undefined}
            onCommit={(value) => {
              if (apply({ link: value?.to ?? null, link_new_tab: value?.new_tab ? true : null })) {
                setLinking(false);
                onDone();
              }
            }}
          />
        </div>
      ) : linking ? (
        <div className="lh-text-bar-link">
          <label htmlFor={`${id}-address`}>{t("textStyle.address")}</label>
          <input
            id={`${id}-address`}
            type="url"
            autoFocus
            spellCheck={false}
            placeholder="https://"
            value={address}
            aria-invalid={refusal?.reason === "link" || undefined}
            aria-describedby={message ? `${id}-message` : undefined}
            onChange={(event) => setAddress(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
              event.preventDefault();
              if (apply({ link: address.trim() })) {
                setLinking(false);
                onDone();
              }
            }}
          />
          <button
            type="button"
            tabIndex={0}
            className="lh-button lh-button--primary lh-button--compact"
            onClick={() => {
              if (apply({ link: address.trim() })) {
                setLinking(false);
                onDone();
              }
            }}
          >
            {t("textStyle.setLink")}
          </button>
          {look.link !== undefined ? (
            <button
              type="button"
              tabIndex={0}
              className="lh-button lh-button--ghost lh-button--compact"
              onClick={() => {
                apply({ link: null });
                setLinking(false);
                onDone();
              }}
            >
              {t("textStyle.removeLink")}
            </button>
          ) : null}
        </div>
      ) : null}
      <p id={`${id}-message`} className="lh-text-bar-message" role="status">
        {message}
      </p>
    </div>
  );
};
