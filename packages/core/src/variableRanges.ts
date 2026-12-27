// V5-F05: what each value of a layer takes of the number or the name a variable holds. Mirrors `variables.rs`.

import { MAX_COORDINATE } from "./index";
import { projectFace, type ProjectFont } from "./projectFonts";
import { BUNDLED_FACES, bundledFace, interFace, isInter, type DrawnFace } from "./textWeight";
import { MIN_LINE_HEIGHT } from "./textParagraph";
import { MAX_PARAGRAPH_PX } from "./textLayout";

const within = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Sizes, limits: not below zero. */
export const sizeInRange = (value: number): number => within(value, 0, MAX_COORDINATE);
/** Letter spacing may be negative. */
export const lengthInRange = (value: number): number => within(value, -MAX_COORDINATE, MAX_COORDINATE);
export const fontSizeInRange = (value: number): number => within(value, 1, MAX_COORDINATE);
export const lineHeightInRange = (value: number): number => within(value, MIN_LINE_HEIGHT, MAX_COORDINATE);
/** Space between paragraphs and first-line indent. */
export const paragraphInRange = (value: number): number => within(value, 0, MAX_PARAGRAPH_PX);
/** A whole weight from 1 to 1000; halves go up. */
export const weightInRange = (value: number): number => within(Math.floor(value + 0.5), 1, 1000);

/** The face a family name and a weight give; undefined: neither the engine nor the project has the family. */
export function familyFace(family: string, weight: number, fonts?: readonly ProjectFont[]): DrawnFace | undefined {
  if (isInter(family)) return interFace(weight);
  const name = family.trim().toLowerCase();
  return (
    BUNDLED_FACES.find((face) => face.family.toLowerCase() === name) ??
    bundledFace(name) ??
    projectFace(fonts, family.trim(), weight)
  );
}
