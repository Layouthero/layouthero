// V5-F14: the words for what an SVG does not hold as shapes, the same in the export window and in the lists of a ZIP.
import type { PictureLoss } from "@layouthero/export";
import type { MessageKey } from "../i18n/pl.ts";
import type { useI18n } from "../i18n/index.ts";

const LOSSES: Readonly<Record<string, MessageKey>> = {
  blur: "picture.loss.blur",
  "background blur": "picture.loss.backgroundBlur",
  "angular gradient": "picture.loss.angularGradient",
  path: "picture.loss.path",
  "soft shadow": "picture.loss.softShadow",
  "missing picture": "picture.loss.missingImage",
  "boolean shape": "picture.loss.booleanShape",
  "picture made smaller": "picture.loss.smaller",
  "place not measured": "picture.loss.place",
  text: "picture.loss.text",
  link: "picture.loss.link",
  "too much picture data for some programs": "picture.loss.tooMuch",
};

export function pictureLossLine(t: ReturnType<typeof useI18n>["t"], { name, what, picture, shapes }: PictureLoss): string {
  return t(shapes ? "picture.loss.asShapes" : picture ? "picture.loss.asPicture" : "picture.loss.leftOut", { name, what: LOSSES[what] ? t(LOSSES[what]) : what });
}
