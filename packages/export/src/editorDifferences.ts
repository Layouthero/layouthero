// Where the editor's own picture is known to differ from this export. The export follows the document;
// the engine (benchmarks/native/adapter/src/projection.rs, benchmarks/native/render) leaves some of it
// out or draws it differently. Each such layer gets a finding, so that no difference
// is silent. `apps/web/src/export/pixelParity.browser.test.ts` compares the pictures and fails when a
// difference has no finding here. When the engine learns one of these, its rule goes.
import {
  blurDraws,
  drawnFace,
  effectiveArtworkTheme,
  EMOJI_FONT_FAMILY,
  needsCjkFont,
  resolveNodeTypography,
  type CjkFont,
  type Node,
  type TextLanguage,
} from "@layouthero/core";
import { emojiTextIn } from "./emojiCss";
import { cjkFontsBrought, cjkLanguageOfNode } from "./cjkCss";
import { cjkFontsOf } from "./cjkFonts";
import type { ExpandedDocument } from "./expandInstances";
import { isNetworkNode } from "./networkSvg";
import { textFont } from "./textCss";
import type { ExportDiagnostic } from "./types";

/** Letters the engine breaks a line beside only when it draws them (`text.cjk.1`); before that a browser alone does. */
const CJK_LETTER = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u;
/** A sign inside a word after which some browser ends a line, and the letter that then begins the next one. */
const AFTER_SIGN = /\S(?=[-\u2010\u2013\u2014/?!\u2026\u2025}|\u201d\u200b]([^\s.,:;!?)\]}%'"\u201d\u00bb\u2026\u2025\-\u2010\u2013\u2014/|]))/gu;
/** Small kana and the length mark: in a Korean text Chromium begins a line with them, the engine and the others do not. */
const SMALL_KANA = /\S[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ\u31f0-\u31ff\uff67-\uff70ー]/u;

/** Whether a browser can end a line where the engine does not; `language` is that of the drawn Japanese or Korean letters. */
function breaksOtherwise(characters: string, language: TextLanguage | undefined): boolean {
  if (!language && CJK_LETTER.test(characters)) return true;
  // The engine ends a line after a sign only before a letter it draws from a Japanese or Korean font (`breaks.rs`).
  for (const [, next] of characters.matchAll(AFTER_SIGN)) if (!language || !needsCjkFont(next!)) return true;
  return language === "ko" && SMALL_KANA.test(characters);
}

interface Ancestors {
  /** The nearest ancestor whose rotation makes CSS, but not the engine, blend a child inside it only. */
  isolating: Node | null;
}

/**
 * @param brought the faces whose files travel with the export.
 * @param emojiFont whether the emoji font travels with it.
 */
export function editorDifferences({ document, templateLayers }: ExpandedDocument, brought: readonly { family: string }[] = [], emojiFont = false, cjkFonts: readonly CjkFont[] = []): ExportDiagnostic[] {
  const out: ExportDiagnostic[] = [];
  const theme = effectiveArtworkTheme(document);
  const fonts = new Map<string, Node>();

  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const visit = (node: Node, ancestors: Ancestors): void => {
      const inComponent = templateLayers.get(node.id.value);
      const report = (ruleId: string, message: string, suggestion?: string, severity: "info" | "warning" = "info") =>
        out.push({ ruleId, severity, nodeId: inComponent ?? node.id, message, ...(suggestion ? { suggestion } : {}) });
      const id = node.id.value;
      const children = node.children.flatMap((child) => byId.get(child.value) ?? []);

      if (!node.visible) return; // hides everything in it, in the engine too

      const surface = node.surface;
      const path = isNetworkNode(node);
      const text = node.kind === "text";
      const { rotation } = node.geometry;

      if (path && node.kind === "frame" && children.length > 0) {
        report("EDITOR_CLIP", `Frame ${id} is drawn as a path, so the export does not cut off the layers inside it; the editor cuts them off at the box.`);
      }

      if (surface?.blend && surface.blend.mode !== "normal" && !text && ancestors.isolating) {
        report(
          "SURFACE_BLEND_ISOLATED",
          `Layer ${id} blends only with what is inside ${ancestors.isolating.id.value} in the export, because CSS isolates a rotated layer; the editor blends it with everything below.`,
          undefined,
          "warning",
        );
      }

      if (text && node.text) {
        const typography = resolveNodeTypography(document, node, theme);
        const font = textFont(node, typography, document.fonts);
        const drawn = drawnFace(node.text, typography, document.fonts)?.weight ?? 400;
        if (typography && typography.font_weight !== drawn) {
          report("TYPOGRAPHY_NOT_EXPORTED", `The weight ${typography.font_weight} of the text style on ${id} is drawn as ${drawn}, the nearest there is, in the export as in the editor.`);
        }
        if (font && !fonts.has(font.family)) fonts.set(font.family, node);
        if (node.size_mode[0] !== "hug" && breaksOtherwise(node.text.characters, cjkLanguageOfNode(node, document))) {
          report("EDITOR_TEXT_BREAK", `Text ${id} can break in the browser after a sign such as a hyphen or between characters where the editor does not, so its lines can differ.`);
        }
      }

      // A blurred layer is painted together with the layers inside it, here and in the engine.
      const blurred = !text && [surface?.blur, ...(surface?.more_blur ?? [])].some((blur) => blur?.kind === "layer" && blurDraws(blur));
      const isolating = rotation !== 0 ? node : blurred ? null : ancestors.isolating;
      for (const child of children) visit(child, { isolating });
    };

    for (const rootId of page.ordered_root_ids) {
      const root = byId.get(rootId.value);
      if (root) visit(root, { isolating: null });
    }
  }

  if (!emojiFont && emojiTextIn(document) !== "") {
    out.push({
      ruleId: "EMOJI_FONT_NOT_EMBEDDED",
      severity: "warning",
      message: "The export does not contain the emoji font, so the browser draws the emoji with the viewer's own font and they look different from the editor.",
    });
  }

  if (cjkFontsOf(document).some(({ font }) => !cjkFonts.includes(font))) {
    out.push({
      ruleId: "CJK_FONT_NOT_EMBEDDED",
      severity: "warning",
      message: "The export does not contain the Chinese, Japanese or Korean font, so the browser draws these letters with the viewer's own font and lines can break in other places than in the editor.",
    });
  }

  const families = new Set<string>(brought.map((face) => face.family));
  const inside = [...fonts.keys()].filter((family) => families.has(family));
  if (emojiFont && emojiTextIn(document) !== "") inside.push(EMOJI_FONT_FAMILY);
  for (const { source } of cjkFontsBrought(document, cjkFonts)) {
    // "NotoSansJP-Bold.otf" is Noto Sans JP; both weights are one font here.
    const name = `Noto Sans ${/NotoSans([A-Z]+)-/.exec(source)![1]}`;
    if (!inside.includes(name)) inside.push(name);
  }
  if (inside.length > 0) {
    out.push({
      ruleId: "FONT_EMBEDDED",
      severity: "info",
      message: `The packages contain the font ${inside.join(", ")}. Browsers put text lines on whole pixels, so text can sit up to 2 px higher than in the editor.`,
    });
  }
  for (const [family, node] of fonts) {
    if (families.has(family)) continue;
    out.push({
      ruleId: "FONT_NOT_EMBEDDED",
      severity: "info",
      nodeId: templateLayers.get(node.id.value) ?? node.id,
      message: `The export names the font ${family} but does not contain it; without it the browser uses another font and the text looks different. Browsers also put text lines on whole pixels, so text can sit up to 2 px higher than in the editor.`,
      suggestion: `Provide ${family} in the target project.`,
    });
  }
  return out;
}
