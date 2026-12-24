// Weights of the bundled Inter face (`text.weight.1`).
//
// A weight is a face of its own: the layer names it in `text.font_id`, so the format has no new key and
// `format_version` stays 1. A build without the faces would leave the text out of the picture, so a
// document that names one declares the feature (see migrations.ts). Mirrors `text_weight.rs`.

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

/** What a text style is drawn with; undefined: a family the engine does not have. */
export function styleFace(style: { font_family: string; font_weight: number }): BundledFace | undefined {
  return isInter(style.font_family) ? interFace(style.font_weight) : bundledFace(style.font_family.trim());
}

/**
 * The face a text is drawn with: the one of its text style, else its own. A style with a family the engine
 * does not have keeps the layer's own face. Undefined: no face of the engine, nothing is drawn.
 */
export function drawnFace(
  text: { font_id?: string } | null | undefined,
  style: { font_family: string; font_weight: number } | null | undefined,
): BundledFace | undefined {
  return (style ? styleFace(style) : undefined) ?? bundledFace(text?.font_id || BUNDLED_FACES[0].id);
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
