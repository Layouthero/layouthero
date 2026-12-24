// The font files that travel with an export. The texts are drawn with the faces of the engine, and a page that only
// names them looks different on every computer that does not have them. The caller has the files (see `exportFaces`)
// and says so in `ExportOptions.fonts`; the exporters then write the rules that load them.
import { BUNDLED_FACES, drawnFace, effectiveArtworkTheme, resolveNodeTypography, type BundledFace, type Document } from "@layouthero/core";
import { expandInstances, type ExpandedDocument } from "./expandInstances";
import type { ExportOptions } from "./types";

/** Letters the main family does not have; the engine takes them from the face that does. */
const LETTERS: Partial<Record<BundledFace["family"], RegExp>> = {
  "Noto Sans Hebrew": /\p{Script=Hebrew}/u,
  Amiri: /\p{Script=Arabic}/u,
};

/** Where a face lies, as seen from the style sheet or the page that loads it. */
export function fontFilePath(face: BundledFace): string {
  return `fonts/${face.file}`;
}

/** The licence of every face; the full notice is inside each file, and `fontNotice` goes beside them. */
export const FONT_LICENSE = "OFL-1.1";

export function fontNotice(faces: readonly BundledFace[]): string {
  return [
    "Fonts used by this design:",
    ...faces.map((face) => `- ${face.file} (${face.family} ${face.style})`),
    "",
    "They are licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org",
    "The names of the authors and the notice are inside each file. You may use and pass on the files with this page;",
    "they may not be sold on their own.",
    "",
  ].join("\n");
}

function facesIn({ document }: Pick<ExpandedDocument, "document">): BundledFace[] {
  const theme = effectiveArtworkTheme(document);
  const used = new Set<BundledFace>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "text" || !node.text) continue;
      const own = drawnFace(node.text, resolveNodeTypography(document, node, theme));
      if (own) used.add(own);
      for (const face of BUNDLED_FACES) if (LETTERS[face.family]?.test(node.text.characters)) used.add(face);
    }
  }
  return BUNDLED_FACES.filter((face) => used.has(face));
}

/** The faces the texts of a document are drawn with, instances of components included. */
export function exportFaces(source: Document): BundledFace[] {
  return facesIn(expandInstances(source));
}

/** The rules that load the files a document needs and the caller has; empty when there are none. */
export function fontFaceCss(expanded: Pick<ExpandedDocument, "document">, options: Pick<ExportOptions, "fonts">): string {
  if (!options.fonts?.length) return "";
  const had = new Set(options.fonts.map((face) => face.id));
  return facesIn(expanded)
    .filter((face) => had.has(face.id))
    .map((face) => `@font-face { font-family: "${face.family}"; font-weight: ${face.weight}; font-display: swap; src: url("${fontFilePath(face)}") format("truetype"); }\n`)
    .join("");
}
