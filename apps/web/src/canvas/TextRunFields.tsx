// The styles of the letters, set on the whole text of several layers at once.
import * as React from "react";
import { charLength, effectiveArtworkTheme, linkError, resolveNodeTypography, runsOf, type Document, type Node, type Operation, type TextCase, type TextFormat } from "@layouthero/core";
import { Italic, Strikethrough, Subscript, Superscript, Underline } from "lucide-react";
import { useI18n } from "../i18n/index.ts";
import { describeSelectionBlock, selectionBlock } from "./selection.ts";
import { shownPage } from "./drawnRange.ts";
import type { SceneBox } from "./types.ts";
import { formatRefusal, selectionLook, toggleFormat, type DraftFaces, type TextDraft } from "./textDraft.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export const TextRunFields: React.FC<{
  document: Document;
  pageId: string;
  /** Text layers only. */
  nodes: readonly Node[];
  /** The boxes of the canvas: they say which width range a screen that fills the view is drawn with. */
  sceneNodes?: readonly SceneBox[] | null | undefined;
  disabled: boolean;
  apply: (built: NodeCommandResult, label: string) => boolean;
  onError: (message: string) => void;
}> = ({ document, pageId, nodes, sceneNodes, disabled, apply, onError }) => {
  const { t } = useI18n();
  const [address, setAddress] = React.useState<string | null>(null);
  const theme = effectiveArtworkTheme(document);
  /** The layers that have letters, each as the whole of its text. */
  const texts = nodes.flatMap((node) => {
    if (!node.text?.characters) return [];
    const draft: TextDraft = { characters: node.text.characters, runs: [...runsOf(node.text)] };
    const faces: DraftFaces = { text: node.text, typography: resolveNodeTypography(document, node, theme), fonts: document.fonts };
    const all = { start: 0, end: charLength(node.text.characters) };
    return [{ node, draft, faces, all, look: selectionLook(draft, all, faces) }];
  });
  if (texts.length === 0) return null;
  const every = (test: (item: (typeof texts)[number]) => boolean) => texts.every(test);
  const common = <T,>(values: readonly (T | "mixed")[]): T | "mixed" => (values.every((value) => value === values[0]) ? values[0]! : "mixed");

  /** One transaction over all layers; refused as a whole, so a selection never ends up half styled. */
  const run = (change: (item: (typeof texts)[number]) => TextFormat, label: string): void => {
    const page = document.manifest.pages.find((item) => item.id.value === pageId);
    const operations: Operation[] = [];
    for (const item of texts) {
      const block = page ? selectionBlock(shownPage(document, page, sceneNodes), item.node.id.value) : undefined;
      if (page && block && !block.ok) return onError(describeSelectionBlock(page, item.node.id.value, block.reason));
      const format = change(item);
      const why = formatRefusal(item.draft, item.all, format, item.faces);
      if (why) return onError("family" in why ? t(`textStyle.refused.${why.reason}`, { family: why.family }) : t(`textStyle.refused.${why.reason}`));
      operations.push({ kind: "FormatText", id: item.node.id, ...item.all, format });
    }
    apply({ ok: true, batch: { expected_revision: document.manifest.revision, operations } }, label);
  };

  const italic = every((item) => item.look.italic);
  const underline = every((item) => item.look.underline);
  const strikethrough = every((item) => item.look.strikethrough);
  const position = common(texts.map((item) => item.look.position));
  const letterCase = common(texts.map((item) => item.look.case));
  const link = common(texts.map((item) => item.look.link));
  const toggle = (label: string, pressed: boolean, icon: React.ReactNode, onClick: () => void) => (
    <button type="button" className="lh-text-bar-button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {icon}
    </button>
  );
  const commitLink = (): void => {
    if (address === null) return;
    const value = address.trim();
    setAddress(null);
    if (value === (typeof link === "string" && link !== "mixed" ? link : "")) return;
    if (value && linkError(value) !== null) return onError(t("textStyle.refused.link"));
    run(() => ({ link: value || null }), t("textStyle.link"));
  };
  return (
    <div className="lh-inspector-rows" data-text-runs="true">
      <div className="lh-inspector-text-runs">
        {toggle(t("textStyle.italic"), italic, <Italic size={15} aria-hidden="true" />, () =>
          run((item) => toggleFormat(item.draft, item.all, "italic", item.faces, !italic), t("textStyle.italic")),
        )}
        {toggle(t("textStyle.underline"), underline, <Underline size={15} aria-hidden="true" />, () =>
          run(() => ({ underline: !underline }), t("textStyle.underline")),
        )}
        {toggle(t("textStyle.strikethrough"), strikethrough, <Strikethrough size={15} aria-hidden="true" />, () =>
          run(() => ({ strikethrough: !strikethrough }), t("textStyle.strikethrough")),
        )}
        {toggle(t("textStyle.superscript"), position === "super", <Superscript size={15} aria-hidden="true" />, () =>
          run(() => ({ position: position === "super" ? null : "super" }), t("textStyle.superscript")),
        )}
        {toggle(t("textStyle.subscript"), position === "sub", <Subscript size={15} aria-hidden="true" />, () =>
          run(() => ({ position: position === "sub" ? null : "sub" }), t("textStyle.subscript")),
        )}
        <select
          className="lh-inspector-input"
          aria-label={t("textStyle.case")}
          title={t("textStyle.case")}
          value={letterCase === "mixed" ? "mixed" : (letterCase ?? "none")}
          disabled={disabled}
          onChange={(event) => {
            const value = event.currentTarget.value;
            run(() => ({ case: value === "none" ? null : (value as TextCase) }), t("textStyle.case"));
          }}
        >
          {letterCase === "mixed" ? (
            <option value="mixed" disabled>
              {t("multi.mixed")}
            </option>
          ) : null}
          <option value="none">{t("textStyle.case.none")}</option>
          <option value="upper">{t("textStyle.case.upper")}</option>
          <option value="lower">{t("textStyle.case.lower")}</option>
          <option value="title">{t("textStyle.case.title")}</option>
        </select>
      </div>
      <input
        type="url"
        className="lh-inspector-input"
        aria-label={t("textStyle.link")}
        placeholder={link === "mixed" ? t("multi.mixed") : t("textStyle.address")}
        value={address ?? (link === "mixed" ? "" : (link ?? ""))}
        disabled={disabled}
        onChange={(event) => setAddress(event.currentTarget.value)}
        onBlur={commitLink}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          commitLink();
        }}
      />
    </div>
  );
};
