import * as React from "react";
import { TriangleAlert, X } from "lucide-react";
import { CJK_FONTS, TEXT_LANGUAGES, hasEmoji, lettersSay, needsCjkFont, textLanguageOf, textLanguageOfTag, type Document, type Page, type TextLanguage } from "@layouthero/core";
import { cjkFontsOf, expandInstances } from "@layouthero/export";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { Menu } from "../components/Menu.tsx";
import { pluralLayers, useI18n } from "../i18n/index.ts";
import { cjkFontState, emojiFontState, ensureCjkFont, ensureEmojiFont, onFontState } from "./emojiFont.ts";

/** How many different characters the notice writes out. */
const SHOWN = 8;

export interface MissingGlyphs {
  /** Layers of the page with such characters, in the order of the page. */
  nodeIds: string[];
  /** Name of the first of them. */
  layer: string;
  /** Different characters no bundled font has, in the order they are met. */
  characters: string[];
}

/** A layer as it is drawn: the page layer it belongs to, and its words. */
export interface ShownLayer {
  owner: string;
  characters: string;
  /** The language the layer states for its Chinese, Japanese and Korean letters. */
  language?: TextLanguage | undefined;
}

/**
 * Every layer of every page by the id the engine reports it under, with instances written out and the values of
 * variables filled in: what is stored on a layer is not always what it shows.
 */
export function shownLayers(document: Document): Map<string, ShownLayer> {
  const { document: shown, templateLayers } = expandInstances(document);
  return new Map(
    shown.manifest.pages.flatMap((page) =>
      page.nodes.map((node) => [
        node.id.value,
        { owner: templateLayers.get(node.id.value)?.value ?? node.id.value, characters: node.text?.characters ?? "", language: textLanguageOf(node.text) },
      ]),
    ),
  );
}

/**
 * The characters of a page that the engine drew as empty boxes, from its own report. With `shown`, layers inside
 * instances count for their instance.
 */
export function missingGlyphsOf(page: Page, diagnostics: readonly RendererDiagnostic[], shown?: ReadonlyMap<string, ShownLayer>): MissingGlyphs | null {
  const nodeIds: string[] = [];
  const characters = new Set<string>();
  let layer = "";
  const reported = new Map(diagnostics.filter((item) => item.code === "MISSING_GLYPH").map((item) => [item.nodeId, item]));
  if (reported.size === 0) return null;
  const own = new Map(page.nodes.map((node) => [node.id.value, node]));
  const drawn: Iterable<[string, ShownLayer]> = shown ?? page.nodes.map((node) => [node.id.value, { owner: node.id.value, characters: node.text?.characters ?? "" }]);
  for (const [id, { owner, characters: words }] of drawn) {
    const item = reported.get(id);
    const node = own.get(owner);
    if (!item || !node) continue;
    if (nodeIds.length === 0) layer = node.name;
    if (!nodeIds.includes(owner)) nodeIds.push(owner);
    // The engine counts characters, not UTF-16 units.
    const text = [...words];
    for (const range of item.ranges ?? []) {
      for (const character of text.slice(range.start, range.end)) characters.add(character);
    }
  }
  return nodeIds.length > 0 ? { nodeIds, layer, characters: [...characters] } : null;
}

/**
 * For a document without color emoji whose boxes include one: how many other layers the switch changes,
 * on any page or in a component. Null where there is nothing to offer.
 */
export function emojiOffer(document: Document, missing: MissingGlyphs, shown: ReadonlyMap<string, ShownLayer>): { others: number } | null {
  if (document.script_fonts?.emoji) return null;
  const listed = new Set(missing.nodeIds);
  const holders = new Set([...shown.values()].filter((layer) => hasEmoji(layer.characters)).map((layer) => layer.owner));
  if (![...holders].some((id) => listed.has(id))) return null;
  return { others: [...holders].filter((id) => !listed.has(id)).length };
}

/** The order languages that letters name are offered in. */
const NAMED: readonly TextLanguage[] = ["ja", "ko", "zh-Hans", "zh-Hant"];

/**
 * The same for Chinese, Japanese and Korean, with the languages to offer: those of the listed layers' own
 * setting, kana, Hangul or bopomofo, and a Chinese whose letters Japanese does not write. Where nothing of the
 * first kind says anything, all four: the Chinese whose letters stand there first, then the browser's.
 */
export function cjkOffer(document: Document, missing: MissingGlyphs, shown: ReadonlyMap<string, ShownLayer>, browser: readonly string[] = navigator.languages ?? []): { others: number; languages: TextLanguage[] } | null {
  if (document.script_fonts?.cjk) return null;
  const listed = new Set(missing.nodeIds);
  const holders = [...shown.values()].filter((layer) => needsCjkFont(layer.characters));
  if (!holders.some((layer) => listed.has(layer.owner))) return null;
  const signs = holders.map((layer) => (layer.language ? { says: [layer.language] } : lettersSay(layer.characters)));
  const said = new Set(signs.flatMap((sign) => sign.says ?? []));
  const own = signs.flatMap((sign) => ("own" in sign && sign.own && sign.form ? [sign.form] : []));
  const leaning = new Set(signs.flatMap((sign) => ("form" in sign && sign.form ? [sign.form] : [])));
  const all = [...(leaning.size === 1 ? leaning : []), ...browser.map(textLanguageOfTag).filter((tag) => tag !== undefined), ...TEXT_LANGUAGES];
  return {
    others: new Set(holders.filter((layer) => !listed.has(layer.owner)).map((layer) => layer.owner)).size,
    languages: said.size > 0 ? NAMED.filter((tag) => said.has(tag) || own.includes(tag as (typeof own)[number])) : [...new Set(all)],
  };
}

/**
 * P2-B-14: says that a character has no font here, as soon as it is on the canvas. The boxes in its
 * place are also in the PNG, so it must not be a surprise after the export. One line among the tools
 * above the canvas, so it does not lie on the layer it is about.
 */
export const MissingGlyphNotice: React.FC<{
  page: Page;
  diagnostics: readonly RendererDiagnostic[];
  onShow: (nodeId: string) => void;
  document?: Document;
  /** Writes the emoji switch into the stored document; absent where nothing can be written. */
  onDrawEmoji?: () => void;
  /** The same for the Chinese, Japanese or Korean switch. */
  onDrawCjk?: (language: TextLanguage) => void;
}> = ({ page, diagnostics, onShow, document, onDrawEmoji, onDrawCjk }) => {
  const { t, locale } = useI18n();
  // Writing the instances out costs time, so it is done only for a page that has boxes.
  const boxes = diagnostics.some((item) => item.code === "MISSING_GLYPH");
  const written = React.useMemo(() => (document && boxes ? shownLayers(document) : undefined), [document, boxes]);
  const missing = React.useMemo(() => missingGlyphsOf(page, diagnostics, written), [page, diagnostics, written]);
  const offer = React.useMemo(() => (document && written && missing ? emojiOffer(document, missing, written) : null), [document, written, missing]);
  const cjk = React.useMemo(() => (document && written && missing ? cjkOffer(document, missing, written) : null), [document, written, missing]);
  const [closed, setClosed] = React.useState("");
  const [shown, setShown] = React.useState(0);
  const font = React.useSyncExternalStore(onFontState, emojiFontState);
  // The files the letters of the document wait for, while the engine reports one missing (V5-E03).
  const waiting = diagnostics.some((item) => item.code === "CJK_FONT_MISSING");
  const files = React.useMemo(() => (waiting && document ? cjkFontsOf(document).map((used) => used.font) : []), [waiting, document]);
  const states = React.useSyncExternalStore(onFontState, () => files.map(cjkFontState).join(" "));
  const failed = files.filter((file) => cjkFontState(file) === "failed");
  const languages = (failed.length > 0 ? failed : files.length > 0 ? files : CJK_FONTS).map((file) => file.language);
  const language = [...new Set(languages)].map((tag) => t(`viewport.cjk.${tag}`)).join(", ");
  if (waiting && failed.length > 0 && states) {
    return (
      <div className="lh-canvas-glyph-note" role="status" data-testid="canvas-cjk-missing">
        <TriangleAlert size={16} aria-hidden="true" />
        <p title={t("viewport.cjk.notLoaded.whole", { language })}>
          <span aria-hidden="true">{t("viewport.cjk.notLoaded", { language })}</span>
          <span className="lh-sr-only">{t("viewport.cjk.notLoaded.whole", { language })}</span>
        </p>
        <button type="button" className="lh-button lh-button--compact" onClick={() => failed.forEach((file) => void ensureCjkFont(file))}>
          {t("viewport.emoji.retry")}
        </button>
      </div>
    );
  }
  // The document asks for color emoji and the font of the build has not arrived (V5-E03).
  if (diagnostics.some((item) => item.code === "EMOJI_FONT_MISSING")) {
    if (font !== "failed") {
      return (
        <div className="lh-canvas-glyph-note" role="status" data-testid="canvas-emoji-missing">
          <p>{t("viewport.emoji.loading")}</p>
        </div>
      );
    }
    return (
      <div className="lh-canvas-glyph-note" role="status" data-testid="canvas-emoji-missing">
        <TriangleAlert size={16} aria-hidden="true" />
        <p title={t("viewport.emoji.notLoaded.whole")}>
          <span aria-hidden="true">{t("viewport.emoji.notLoaded")}</span>
          <span className="lh-sr-only">{t("viewport.emoji.notLoaded.whole")}</span>
        </p>
        <button type="button" className="lh-button lh-button--compact" onClick={() => void ensureEmojiFont()}>
          {t("viewport.emoji.retry")}
        </button>
      </div>
    );
  }
  if (waiting) {
    return (
      <div className="lh-canvas-glyph-note" role="status" data-testid="canvas-cjk-missing">
        <p>{t("viewport.cjk.loading", { language })}</p>
      </div>
    );
  }
  if (!missing) return null;
  const key = `${missing.nodeIds.join(" ")}|${missing.characters.join("")}`;
  if (closed === key) return null;
  const characters = missing.characters.slice(0, SHOWN).join(" ") + (missing.characters.length > SHOWN ? " …" : "");
  const count = missing.nodeIds.length;
  const others = Math.max(offer && onDrawEmoji ? offer.others : 0, cjk && onDrawCjk ? cjk.others : 0);
  const whole = `${t("viewport.missingGlyphs", { characters })} ${count === 1 ? t("viewport.missingGlyphs.layer", { layer: missing.layer }) : t("viewport.missingGlyphs.layers", { count })}`;
  return (
    <div className="lh-canvas-glyph-note" role="status" data-testid="canvas-missing-glyphs">
      <TriangleAlert size={16} aria-hidden="true" />
      <p title={whole}>
        <span aria-hidden="true">{t("viewport.missingGlyphs.short", { count: missing.characters.length })}</span>
        <span className="lh-sr-only">{whole}</span>
      </p>
      {others > 0 ? <p>{t("viewport.emoji.others", { layers: pluralLayers(others, locale) })}</p> : null}
      {offer && onDrawEmoji ? (
        <button type="button" className="lh-button lh-button--compact" onClick={onDrawEmoji}>
          {t("viewport.emoji.draw")}
        </button>
      ) : null}
      {cjk && onDrawCjk
        ? cjk.languages.slice(0, 2).map((tag) => (
            <button key={tag} type="button" className="lh-button lh-button--compact" onClick={() => onDrawCjk(tag)}>
              {t(`viewport.cjk.draw.${tag}`)}
            </button>
          ))
        : null}
      {cjk && onDrawCjk && cjk.languages.length > 2 ? (
        <Menu
          label={t("viewport.cjk.other")}
          triggerClassName="lh-button lh-button--compact"
          triggerContent={t("viewport.cjk.other")}
          items={cjk.languages.slice(2).map((tag) => ({ id: tag, label: t(`inspector.textLanguage.${tag}`), onSelect: () => onDrawCjk(tag) }))}
        />
      ) : null}
      <button
        type="button"
        className="lh-button lh-button--compact"
        aria-label={count === 1 ? t("viewport.missingGlyphs.show") : t("viewport.missingGlyphs.showNext")}
        onClick={() => {
          onShow(missing.nodeIds[shown % count]!);
          setShown(shown + 1);
        }}
      >
        {t("viewport.missingGlyphs.go")}
      </button>
      <button
        type="button"
        className="lh-icon-btn"
        aria-label={t("viewport.missingGlyphs.close")}
        onClick={() => setClosed(key)}
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
};
