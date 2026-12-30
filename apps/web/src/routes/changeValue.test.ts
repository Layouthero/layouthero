import { expect, it } from "vitest";
import { AXIS_ANCHOR_KINDS, KNOWN_BLEND_MODES, TEXT_ALIGNS, TEXT_LANGUAGES, TOKEN_TEXT_CASES, type Document } from "@layouthero/core";
import { translate } from "../i18n/index.ts";
import { valueOf } from "./ChangeValue.tsx";

// String and boolean choices stored in the core records that can appear in a change value.
const enums = {
  align_self: ["start", "center", "end", "baseline"],
  align: ["start", "center", "end", "justify"],
  text_align: [...TEXT_ALIGNS, "justify"],
  vertical_align: ["top", "middle", "bottom"],
  language: TEXT_LANGUAGES,
  wrap: ["normal", "balance", "pretty"],
  direction: ["auto", "ltr", "rtl"],
  layout_kind: ["none", "row", "column", "wrap", "grid"],
  distribute: ["start", "center", "end", "between", "around", "evenly"],
  align_content: ["start", "center", "end", "between", "around", "evenly"],
  stacking: ["first_on_top"],
  size_mode: ["fixed", "fill", "hug"],
  anchor: AXIS_ANCHOR_KINDS,
  size_rel_of: ["parent", "main_frame"],
  blend: KNOWN_BLEND_MODES,
  scale_mode: ["fill", "fit", "crop", "tile"],
  stroke_align: ["inner", "center", "outer"],
  cap: ["butt", "round", "square"],
  join: ["miter", "round", "bevel"],
  text_case: TOKEN_TEXT_CASES,
  trim: ["cap"],
  visible: [true, false],
  locked: [true, false],
  keeps_space: [true, false],
  clip_content: [true, false],
  strokes_take_space: [true, false],
} as const;

it.each(Object.entries(enums))("shows every %s choice in the inspector's words", (field, values) => {
  for (const locale of ["en", "pl"] as const) {
    for (const value of values) {
      const stored = field === "size_mode" ? [value, value] : value;
      const document = {
        manifest: { pages: [{ nodes: [{ id: { value: "layer" }, [field]: stored, ...(field === "strokes_take_space" ? { layout: { kind: "row", strokes_take_space: value } } : {}) }] }] },
        components: [],
        tokens: [],
      } as unknown as Document;
      const result = valueOf((key, params) => translate(locale, key, params), document, "layer", field);
      expect(result?.text, `${locale}: ${field} = ${value}`).toBeTruthy();
      expect(result?.text).not.toBe(String(value));
      expect(result?.text).not.toMatch(/^(?:inspector|surface|explore|layoutItem|sizeRel|tokens)\./);
    }
  }
});
