// Weights of the bundled Inter face (`text.weight.1`).
//
// A weight is a face of its own: the layer names it in `text.font_id`, so the format has no new key and
// `format_version` stays 1. A build without the faces would leave the text out of the picture, so a
// document that names one declares the feature (see migrations.ts). Mirrors `text_weight.rs`.

import { projectFace, projectFaceOfId, projectFamilies, type ProjectFont } from "./projectFonts";

export const TEXT_WEIGHT_FEATURE = "text.weight.1";

/**
 * Every face the engine ships, in the order it hands their files out (`lh_font_bytes`): the chain of the
 * primary face, then the heavier faces of Inter. `file` is its name in benchmarks/native/text/fonts.
 */
export const BUNDLED_FACES = [
  { id: "inter-regular-4.0", family: "Inter", weight: 400, style: "Regular", file: "Inter-Regular.ttf" },
  { id: "noto-sans-hebrew-3.001", family: "Noto Sans Hebrew", weight: 400, style: "Regular", file: "NotoSansHebrew-Regular.ttf" },
  { id: "amiri-regular-1.001", family: "Amiri", weight: 400, style: "Regular", file: "Amiri-Regular.ttf" },
  { id: "inter-medium-4.0", family: "Inter", weight: 500, style: "Medium", file: "Inter-Medium.ttf" },
  { id: "inter-semibold-4.0", family: "Inter", weight: 600, style: "SemiBold", file: "Inter-SemiBold.ttf" },
  { id: "inter-bold-4.0", family: "Inter", weight: 700, style: "Bold", file: "Inter-Bold.ttf" },
] as const;

export type BundledFace = (typeof BUNDLED_FACES)[number];

export function bundledFace(fontId: string | null | undefined): BundledFace | undefined {
  return BUNDLED_FACES.find((face) => face.id === fontId);
}

/** The faces of one family, from the lightest. */
export function facesOf(family: string): BundledFace[] {
  return BUNDLED_FACES.filter((face) => face.family === family);
}

/** Whether `font` names Inter: the family, or one of its bundled faces. */
export function isInter(font: string): boolean {
  const name = font.trim().toLowerCase();
  return name === "inter" || bundledFace(name)?.family === "Inter";
}

/** The bundled face of Inter nearest to `weight`; halfway takes the heavier one. */
export function interFace(weight: number): BundledFace {
  const [regular, medium, semibold, bold] = facesOf("Inter") as [BundledFace, BundledFace, BundledFace, BundledFace];
  return weight < 450 ? regular : weight < 550 ? medium : weight < 650 ? semibold : bold;
}

/** A face the engine draws: a bundled one, or one of a project font (its `font_id` names the file and weight). */
export interface DrawnFace {
  id: string;
  family: string;
  weight: number;
}

/** What a text style is drawn with; undefined: a family neither the engine nor the project has. */
export function styleFace(
  style: { font_family: string; font_weight: number },
  fonts?: readonly ProjectFont[],
): DrawnFace | undefined {
  if (isInter(style.font_family)) return interFace(style.font_weight);
  return bundledFace(style.font_family.trim()) ?? projectFace(fonts, style.font_family, style.font_weight);
}

/**
 * What a text style keeps for a typeface chosen by its name. Amiri and Noto Sans Hebrew are drawn from a style
 * only by the id of their face; every other family by its name.
 */
export function styleFamilyValue(family: string, fonts?: readonly ProjectFont[]): string {
  const name = family.trim().toLowerCase();
  if (styleFace({ font_family: family, font_weight: 400 }, fonts)) return family;
  return BUNDLED_FACES.find((face) => face.family.toLowerCase() === name)?.id ?? family;
}

/** The name of the typeface that the value of a text style stands for. */
export function styleFamilyName(value: string, fonts?: readonly ProjectFont[]): string {
  return bundledFace(value.trim())?.family ?? projectFaceOfId(fonts, value)?.family ?? value;
}

/**
 * The face a text is drawn with: the one of its text style, else its own. A style with a family that is not
 * there keeps the layer's own face. Undefined: no such face, nothing is drawn.
 */
export function drawnFace(
  text: { font_id?: string } | null | undefined,
  style: { font_family: string; font_weight: number } | null | undefined,
  fonts?: readonly ProjectFont[],
): DrawnFace | undefined {
  const own = text?.font_id || BUNDLED_FACES[0].id;
  return (style ? styleFace(style, fonts) : undefined) ?? bundledFace(own) ?? projectFaceOfId(fonts, own);
}

const WEIGHT_NAMES: Record<number, string> = {
  100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium",
  600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black",
};

/** The name of a weight as the inspector's choice shows it: 400 is Regular, 700 is Bold. */
export function weightStyleName(weight: number): string {
  return WEIGHT_NAMES[weight] ?? String(weight);
}

/** Every family a text can be set in: the bundled ones, then those of the project. */
export function allFamilies(fonts?: readonly ProjectFont[]): string[] {
  return [...new Set([...BUNDLED_FACES.map((face) => face.family), ...projectFamilies(fonts).map((entry) => entry.family)])];
}

/** The faces a family offers, from the lightest, with the weights it really has. */
export function familyFaces(family: string, fonts?: readonly ProjectFont[]): (DrawnFace & { style: string })[] {
  const bundled = facesOf(family);
  if (bundled.length > 0) return bundled;
  const weights = new Set<number>();
  for (const font of fonts ?? []) {
    if (font.family.toLowerCase() !== family.trim().toLowerCase()) continue;
    const range = font.weight_range;
    if (!range) weights.add(font.weight);
    else {
      // A variable file: its ends, its default and every hundred between them.
      for (const weight of [range[0], font.weight, range[1]]) weights.add(weight);
      for (let weight = Math.ceil(range[0] / 100) * 100; weight <= range[1]; weight += 100) weights.add(weight);
    }
  }
  return [...weights]
    .sort((a, b) => a - b)
    .map((weight) => ({ ...projectFace(fonts, family, weight)!, style: WEIGHT_NAMES[weight] ?? String(weight) }));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A property value that names a weight: the font itself or a whole text body. */
function namesWeight(value: unknown): boolean {
  const face = bundledFace((isRecord(value) ? value.font_id : value) as string);
  return face !== undefined && face.weight !== 400;
}

const usedInProperties = (properties: unknown): boolean => isRecord(properties) && Object.values(properties).some(namesWeight);

/** Whether a raw layer needs the feature: its own text or an override on it names a weight. */
export function nodeUsesTextWeight(node: Record<string, unknown>): boolean {
  return namesWeight(node.text) || usedInProperties(node.overrides);
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesTextWeight(component: Record<string, unknown>): boolean {
  return (
    list(component.variants).some((variant) => isRecord(variant) && usedInProperties(variant.properties)) ||
    list(component.properties).some((property) => isRecord(property) && namesWeight(property.default))
  );
}
