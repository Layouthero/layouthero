import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import {
  composeForUi,
  effectiveArtworkTheme,
  PINNED_ARABIC_FALLBACK_FONT_ID,
  resolveNodeTypography,
  type Document,
  type Node,
  type TextComposition,
} from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { isFlagOn } from "../rollout/flags.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n } from "../i18n/index.ts";
import { loadFallbackFonts, type FallbackFontOption } from "./textFonts.ts";
import { buildSurfaceCommand, cloneSurface, type SurfaceBuild } from "./surfaceEdit.ts";

export interface TextCompositionInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  apply: (built: SurfaceBuild) => boolean;
  /** Renderer diagnostics of the active scene. Missing glyphs come from the Rust text crate. */
  diagnostics?: readonly RendererDiagnostic[];
}

const DEFAULT_COMPOSITION: TextComposition = { direction: "auto", ligatures: true, fallback_font_id: null };

/**
 * ED35: paragraph direction and ligature flag. The fallback font shown is what the composer picks
 * for right-to-left runs in the current text. Missing-glyph warnings come from the renderer scene
 * (Rust text crate, `MISSING_GLYPH` with character ranges); the text itself is never edited.
 */
export const TextCompositionInspector: React.FC<TextCompositionInspectorProps> = ({
  document,
  node,
  disabled,
  apply,
  diagnostics,
}) => {
  const { t } = useI18n();
  const editable = isFlagOn("text.composition");
  const composition = node.surface?.text_composition ?? DEFAULT_COMPOSITION;
  const characters = node.text?.characters ?? "";
  const missing = (diagnostics ?? [])
    .filter((item) => item.code === "MISSING_GLYPH" && item.nodeId === node.id.value)
    .flatMap((item) => item.ranges ?? []);
  const substitutedFamily = (diagnostics ?? []).some(
    (item) => item.code === "FONT_SUBSTITUTED" && item.nodeId === node.id.value,
  )
    ? resolveNodeTypography(document, node, effectiveArtworkTheme(document))?.font_family
    : undefined;
  const [fonts, setFonts] = React.useState<FallbackFontOption[]>([]);
  React.useEffect(() => {
    let live = true;
    void loadFallbackFonts().then((list) => {
      if (live && list) setFonts(list);
    });
    return () => {
      live = false;
    };
  }, []);
  const chosenFont = composition.fallback_font_id;
  // A stored id the registry does not list stays selectable, so the control never lies about the document.
  const fontOptions =
    chosenFont && !fonts.some((font) => font.id === chosenFont) ? [...fonts, { id: chosenFont, name: chosenFont }] : fonts;
  const rtlRun = composeForUi(characters, composition, () => true).runs.find((run) => run.direction === "rtl");

  const edit = (change: (next: TextComposition) => void) => {
    if (!editable) return;
    const surface = cloneSurface(node.surface);
    const next = { ...(surface.text_composition ?? DEFAULT_COMPOSITION) };
    change(next);
    surface.text_composition = next;
    apply(buildSurfaceCommand(document, node.id.value, surface));
  };

  return (
    <InspectorSection id="composition" title={t("surface.text.section")} open={Boolean(node.surface?.text_composition) || Boolean(substitutedFamily)}>
    <section className="lh-surface" aria-label={t("surface.text.section")}>
      {substitutedFamily ? (
        <p className="lh-library-warning" role="status" data-testid="font-substituted">
          {t("surface.text.fontSubstituted", { family: substitutedFamily })}
        </p>
      ) : null}
      <Fieldset className="lh-surface-group" disabled={disabled || !editable}>
        <legend>{t("surface.text.direction")}</legend>
        {editable ? null : (
          <p className="lh-inspector-hint" role="status" data-testid="flag-off-text-composition">
            {t("rollout.flagOff.textComposition")}
          </p>
        )}
        <div className="lh-surface-row">
          <select
            className="lh-inspector-input"
            aria-label={t("surface.text.direction")}
            value={composition.direction}
            onChange={(event) => {
              const direction = event.currentTarget.value as TextComposition["direction"];
              edit((next) => {
                next.direction = direction;
              });
            }}
          >
            <option value="auto">{t("surface.text.direction.auto")}</option>
            <option value="ltr">{t("surface.text.direction.ltr")}</option>
            <option value="rtl">{t("surface.text.direction.rtl")}</option>
          </select>
          <label className="lh-surface-check">
            <input
              type="checkbox"
              checked={composition.ligatures}
              aria-label={t("surface.text.ligatures")}
              onChange={(event) => {
                const ligatures = event.currentTarget.checked;
                edit((next) => {
                  next.ligatures = ligatures;
                });
              }}
            />
            {t("surface.text.ligatures")}
          </label>
        </div>
        <div className="lh-surface-row">
          <select
            className="lh-inspector-input"
            aria-label={t("surface.text.fallbackFont")}
            value={chosenFont ?? ""}
            onChange={(event) => {
              const id = event.currentTarget.value;
              edit((next) => {
                next.fallback_font_id = id === "" ? null : id;
              });
            }}
          >
            <option value="">{t("surface.text.fallbackFont.default")}</option>
            {fontOptions.map((font) => (
              <option key={font.id} value={font.id}>
                {font.name}
              </option>
            ))}
          </select>
        </div>
        {rtlRun ? (
          <p className="lh-inspector-hint" data-testid="text-rtl-font">
            {t("surface.text.rtlFont", { font: rtlRun.font_id || PINNED_ARABIC_FALLBACK_FONT_ID })}
          </p>
        ) : null}
        {missing.length > 0 ? (
          <p className="lh-inspector-hint" role="status" data-testid="text-missing-glyphs">
            {t("surface.text.missingGlyphs", {
              ranges: missing
                .map(
                  (range) =>
                    `${range.codepoint} (${range.end - range.start > 1 ? `${range.start + 1}–${range.end}` : range.start + 1})`,
                )
                .join(", "),
            })}
          </p>
        ) : null}
      </Fieldset>
    </section>
    </InspectorSection>
  );
};
