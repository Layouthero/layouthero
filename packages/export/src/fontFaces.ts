// The font files that travel with an export. The texts are drawn with the faces of the engine, and a page that only
// names them looks different on every computer that does not have them. The caller has the files (see `exportFaces`
// and `exportProjectFonts`) and says so in `ExportOptions`; the exporters then write the rules that load them.
import {
  BUNDLED_FACES,
  baseFace,
  bundledFace,
  drawnFace,
  effectiveArtworkTheme,
  EMOJI_FONT,
  EMOJI_FONT_FAMILY,
  EMOJI_FONT_FILE,
  interFace,
  parseProjectFace,
  resolveNodeTypography,
  runFace,
  runsOf,
  type BundledFace,
  type Document,
  type ProjectFont,
  CJK_FONT_NOTICE,
  cjkFontFile,
  type CjkFont,
} from "@layouthero/core";
import { expandWithLooks } from "./controlStates";
import { emojiExported, emojiTextIn } from "./emojiCss";
import { cjkFontFamily, cjkFontPath, cjkFontsBrought } from "./cjkCss";
import type { ExpandedDocument } from "./expandInstances";
import type { ExportOptions } from "./types";

/** Letters the main family does not have; the engine takes them from the face that does. */
const LETTERS: Partial<Record<BundledFace["family"], RegExp>> = {
  "Noto Sans Hebrew": /\p{Script=Hebrew}/u,
  Amiri: /\p{Script=Arabic}/u,
};

/** Where a face lies, as seen from the style sheet or the page that loads it. */
export function fontFilePath(face: BundledFace | ProjectFont): string {
  if ("file" in face) return `fonts/${face.file}`;
  const kind = face.name.toLowerCase().endsWith(".otf") ? "otf" : "ttf";
  return `fonts/project-${face.sha256.slice(0, 16)}.${kind}`;
}

/** The licence of every bundled face; the full notice is inside each file, and `fontNotice` goes beside them. */
export const FONT_LICENSE = "OFL-1.1";

const CJK_NAMES = { "zh-Hans": "Simplified Chinese", "zh-Hant": "Traditional Chinese", ja: "Japanese", ko: "Korean" } as const;
/** "Japanese and Korean": the languages of the files, each once, as an English sentence lists them. */
const cjkNames = (fonts: readonly CjkFont[]): string => [...new Set(fonts.map((font) => CJK_NAMES[font.language]))].join(", ").replace(/, ([^,]*)$/, " and $1");

export function fontNotice(faces: readonly BundledFace[], project: readonly ProjectFont[] = [], emoji = false, cjk: readonly CjkFont[] = []): string {
  const bundled = faces.length === 0 ? [] : [
    "Fonts used by this design:",
    ...faces.map((face) => `- ${face.file} (${face.family} ${face.style})`),
    "",
    "They are licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org",
    "The names of the authors and the notice are inside each file. You may use and pass on the files with this page;",
    "they may not be sold on their own.",
    "",
  ];
  const added = project.length === 0 ? [] : [
    "Fonts added to the project. The license is what was stated in the project; LayoutHero did not check it.",
    ...project.map((font) => {
      const source = font.source.kind === "google_fonts" ? `; from github.com/google/fonts at ${font.source.commit}, ${font.source.path}` : "";
      return `- ${fontFilePath(font).slice("fonts/".length)} (${font.family}, file ${font.name}): license ${font.license}${source}`;
    }),
    "",
  ];
  const colored = emoji
    ? [
        `${EMOJI_FONT_FILE} holds the color emoji of this design and no others: an emoji added to the page later`,
        "takes the viewer's own font. It is cut from a font under this license:",
        "",
        EMOJI_FONT.notice,
        "",
      ]
    : [];
  const asian = cjk.length === 0
    ? []
    : [
        `${cjk.map(cjkFontFile).join(", ")}: the ${cjkNames(cjk)} letters of this design and no others. Letters added to`,
        "the page later take the viewer's own font. They are cut from Noto Sans CJK 2.004, under this license:",
        "",
        CJK_FONT_NOTICE,
        "",
      ];
  return [...bundled, ...added, ...colored, ...asian].join("\n");
}

function facesIn({ document }: Pick<ExpandedDocument, "document">): { bundled: BundledFace[]; project: ProjectFont[] } {
  const theme = effectiveArtworkTheme(document);
  const used = new Set<BundledFace>();
  const files = new Set<string>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "text" || !node.text) continue;
      const typography = resolveNodeTypography(document, node, theme);
      const own = drawnFace(node.text, typography, document.fonts);
      const base = baseFace(node.text, typography, document.fonts);
      // The face of the text, and the faces its parts ask for.
      for (const face of [own, ...runsOf(node.text).map((run) => runFace(run, base, document.fonts).face)]) {
        const bundled = bundledFace(face?.id);
        if (bundled) used.add(bundled);
        else if (face) {
          files.add(parseProjectFace(face.id)!.sha256);
          // What the file lacks is drawn with Inter of the nearest weight.
          used.add(interFace(face.weight));
        }
      }
      for (const face of BUNDLED_FACES) if (LETTERS[face.family]?.test(node.text.characters)) used.add(face);
    }
  }
  return {
    bundled: BUNDLED_FACES.filter((face) => used.has(face)),
    project: (document.fonts ?? []).filter((font) => files.has(font.sha256)),
  };
}

/** The bundled faces the texts of a document are drawn with, instances of components and looks of controls included. */
export function exportFaces(source: Document): BundledFace[] {
  return facesIn(expandWithLooks(source)).bundled;
}

/** The project fonts the texts of a document are drawn with. */
export function exportProjectFonts(source: Document): ProjectFont[] {
  return facesIn(expandWithLooks(source)).project;
}

const rule = (family: string, weight: string, path: string): string =>
  `@font-face { font-family: ${JSON.stringify(family)}; font-weight: ${weight}; font-display: swap; src: url("${path}") format("${path.endsWith(".otf") ? "opentype" : "truetype"}"); }\n`;

/** The rules that load the files a document needs and the caller has; empty when there are none. */
export function fontFaceCss(
  expanded: Pick<ExpandedDocument, "document">,
  options: Pick<ExportOptions, "fonts" | "projectFonts" | "emojiFont" | "cjkFonts">,
): string {
  const emoji = emojiExported(expanded.document, options) && emojiTextIn(expanded.document) !== "" ? rule(EMOJI_FONT_FAMILY, "400", `fonts/${EMOJI_FONT_FILE}`) : "";
  // As the engine: weights above 500 take the Bold file.
  const asian = cjkFontsBrought(expanded.document, options.cjkFonts).map((font) => rule(cjkFontFamily(font.language), font.weight === 400 ? "1 500" : "501 1000", cjkFontPath(font)));
  if (!options.fonts?.length && !options.projectFonts?.length) return [emoji, ...asian].join("");
  const had = new Set((options.fonts ?? []).map((face) => face.id));
  const kept = new Set((options.projectFonts ?? []).map((font) => font.sha256));
  const { bundled, project } = facesIn(expanded);
  return [
    ...bundled.filter((face) => had.has(face.id)).map((face) => rule(face.family, String(face.weight), fontFilePath(face))),
    ...project
      .filter((font) => kept.has(font.sha256))
      .map((font) => rule(font.family, font.weight_range ? font.weight_range.join(" ") : String(font.weight), fontFilePath(font))),
    emoji,
    ...asian,
  ].join("");
}
