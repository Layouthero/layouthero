// Where the editor's own picture is known to differ from this export. The export follows the document;
// the engine (benchmarks/native/adapter/src/projection.rs, benchmarks/native/render) leaves some of it
// out or draws it differently. Each such layer gets a finding, so that no difference
// is silent. `apps/web/src/export/pixelParity.browser.test.ts` compares the pictures and fails when a
// difference has no finding here. When the engine learns one of these, its rule goes.
import {
  blurDraws,
  drawnFace,
  effectiveArtworkTheme,
  resolveNodeTypography,
  type Node,
} from "@layouthero/core";
import { emojiTextIn } from "./emojiCss";
import type { ExpandedDocument } from "./expandInstances";
import { isNetworkNode } from "./networkSvg";
import { textFont } from "./textCss";
import type { ExportDiagnostic } from "./types";

/** Text the browser may break where the engine does not: the engine breaks lines at spaces only. */
const BREAKS_WITHOUT_SPACE = /[^\s][-\u2010\u2013\u2014/?\u200b][^\s]|[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/u;

interface Ancestors {
  /** The nearest ancestor whose rotation makes CSS, but not the engine, blend a child inside it only. */
  isolating: Node | null;
}

/**
 * @param brought the faces whose files travel with the export.
 * @param emojiFont whether the emoji font travels with it.
 */
export function editorDifferences({ document, templateLayers }: ExpandedDocument, brought: readonly { family: string }[] = [], emojiFont = false): ExportDiagnostic[] {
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
        if (node.size_mode[0] !== "hug" && BREAKS_WITHOUT_SPACE.test(node.text.characters)) {
          report("EDITOR_TEXT_BREAK", `Text ${id} can break after a hyphen or between characters in the browser; the editor breaks lines at spaces only, so its lines can differ.`);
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

  const families = new Set<string>(brought.map((face) => face.family));
  const inside = [...fonts.keys()].filter((family) => families.has(family));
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
