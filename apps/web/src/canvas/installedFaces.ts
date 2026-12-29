// What the style name of an installed font says, and where such a style goes in a project. A project family
// holds one file for each weight, so a style that differs by more than weight and slant ("Condensed Bold")
// gets a family of its own.
import { familyForNewFont, type ProjectFont } from "@layouthero/core";

export interface InstalledFace {
  style: string;
  fullName: string;
  postscriptName: string;
}

export interface InstalledFamily {
  name: string;
  faces: readonly InstalledFace[];
}

const WEIGHTS: readonly [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/(extra|ultra)[- ]?light/i, 200],
  [/(semi|demi)[- ]?light/i, 350],
  [/light/i, 300],
  [/(semi|demi)[- ]?bold|demi/i, 600],
  [/(extra|ultra)[- ]?bold/i, 800],
  [/(extra|ultra)[- ]?(black|heavy)/i, 950],
  [/black|heavy/i, 900],
  [/bold/i, 700],
  [/medium/i, 500],
  [/regular|normal|book|roman|plain/i, 400],
];
const SLANT = /italic|oblique/gi;
const tidy = (text: string): string => text.replace(/[\s_-]+/g, " ").trim();

export const isSlanted = (style: string): boolean => /italic|oblique/i.test(style);

/** The words of a style name that are neither its weight nor its slant, such as "Condensed". */
function otherWords(style: string): string {
  const upright = style.replace(SLANT, " ");
  const weight = WEIGHTS.find(([pattern]) => pattern.test(upright));
  const rest = tidy(weight ? upright.replace(weight[0], " ") : upright);
  // "W6" and "55" are weights by number.
  return /^w?\d+$/i.test(rest) ? "" : rest;
}

/** The weight a style name states; null when it is only a number of the maker's own ("W6"). */
export function styleWeight(style: string): number | null {
  const upright = tidy(style.replace(SLANT, " "));
  const weight = WEIGHTS.find(([pattern]) => pattern.test(upright));
  if (weight) return weight[1];
  return /^w?\d+$/i.test(upright) ? null : 400;
}

/** The family a style is added under. */
export function familyOfFace(family: string, style: string): string {
  const rest = otherWords(style);
  return !rest || family.toLowerCase().includes(rest.toLowerCase()) ? family : `${family} ${rest}`;
}

/** The family for a style whose weight another file has already, such as "Book" next to "Regular". */
export const ownFamilyOfFace = (family: string, style: string): string => `${family} ${tidy(style.replace(SLANT, " ")) || "Regular"}`;

/** "Regular", "Roman" or only a slant: the style that has the first right to its weight, before "Book". */
export const isPlainStyle = (style: string): boolean => /^(regular|normal|roman|plain)?$/i.test(tidy(style.replace(SLANT, " ")));

const sharedBy = (family: InstalledFamily, face: InstalledFace, key: "style" | "fullName"): boolean =>
  family.faces.some((other) => other.postscriptName !== face.postscriptName && tidy(other[key]).toLowerCase() === tidy(face[key]).toLowerCase());

/** The style as a person reads it. Fonts of two makers can carry one family name: the PostScript name tells their "Bold" apart. */
export const styleName = (family: InstalledFamily, face: InstalledFace): string =>
  sharedBy(family, face, "style") ? `${face.style} (${face.postscriptName})`.trim() : face.style;

/** The name an added style has in the list of the project. */
export const faceFileName = (family: InstalledFamily, face: InstalledFace): string =>
  `${sharedBy(family, face, "fullName") ? face.postscriptName : face.fullName}.ttf`;

/** Whether the project has this very style: by the name of its file, or a file for its weight that is not another style of the family. */
export function faceInProject(fonts: readonly ProjectFont[], family: InstalledFamily, face: InstalledFace): boolean {
  if (fonts.some((font) => font.name === faceFileName(family, face))) return true;
  const weight = styleWeight(face.style);
  if (weight === null) return false;
  const wanted = familyForNewFont(familyOfFace(family.name, face.style), face.fullName, isSlanted(face.style)).toLowerCase();
  return fonts.some((font) => {
    if (font.family.toLowerCase() !== wanted) return false;
    if (font.weight_range) return weight >= font.weight_range[0] && weight <= font.weight_range[1];
    return font.weight === weight && !family.faces.some((other) => faceFileName(family, other) === font.name);
  });
}
