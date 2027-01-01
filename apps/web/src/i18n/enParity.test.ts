import { describe, expect, it } from "vitest";
import { addOnTexts, en, pl } from "./index";

/**
 * Regression guard for the English UI catalog (audit defect N1): `en.ts` must
 * not silently carry Polish text. A value identical to `pl.ts` is either an
 * untranslated leftover or a legitimately shared term; the latter must be
 * listed below with a reason. Do not add an entry just to get green.
 */

/** Values that read identically in Polish and English (product/stage names, units, proper nouns, locale endonyms). */
const SHARED_VALUES = new Set<string>([
  // Workflow stage names and the proper nouns of product sections — same word in both locales.
  "Plan",
  "Explore",
  "Design",
  "Review",
  "Deliver",
  "Auto layout",
  // The Polish interface has always used the English word ("Padding góra").
  "Padding",
  "Auto",
  // Inspector field labels: single letters / established abbreviations.
  "X",
  "Y",
  "Min W",
  "Max W",
  "Min H",
  "Max H",
  "SVG",
  "Status:",
  "Model",
  "Folder",
  "Link",
  // Sizes: the name of a device and dimensions.
  "Tablet",
  "390 × 844",
  "1440 × 960",
  // Locale endonyms (a language is always named in its own language) and the product's own profile name.
  "Polski",
  "English",
  // Example/placeholder endpoint and model names (literal technical strings, not prose).
  "http://127.0.0.1:11434/v1",
  "127.0.0.1:11434",
  "qwen2.5-coder",
]);

/**
 * Keys whose value is only a format template: placeholders, separators and
 * technical tokens (alias, row_gap, padding, token, px, ms), with no
 * translatable prose of their own.
 */
const SHARED_KEYS = new Set<string>([
  "explore.value.padding",
  "ai.field.slot", // the same word in both
  "ai.field.link",
  // A name and a field.
  "ai.stale.overlap",
  "ai.stale.field",
  "paste.links.one", // "1 link" in both
  // A place that is just a component's name.
  "delete.placeItem.inside",
  "delete.placeItem.variant",
  "delete.placeItem.set",
  // "Padding" as above, and two numbers.
  "arrangeWidth.item.padding",
  // Two numbers and a unit.
  "ranges.widths",
  // The word is the same in both languages.
  "sets.itIs.link",
  "siteChecks.tag.a",
  "play.controls.link",
  // A control with no role is listed by its name alone.
  "play.controls.plain",
  // The short sign of the assistant.
  "ai.short",
  // Names of products.
  "fonts.google.title",
  "productContent.system.firefox.label",
  "productContent.system.safari.label",
  "tokens.graph.tierCount",
  "surface.gradient.param",
  "surface.shadow.xShort",
  "surface.shadow.yShort",
  "projects.library.inFolder",
  "review.finding.token",
  "library.aliasSuffix",
  "matrix.kindStandard",
  "impact.chain",
  "impact.instancesList",
  "slots.limit",
  "thumb.unavailableAria",
  "proto.linkRow",
  "proto.triggerDelay",
  "play.hotspot.item",
  "history.cmp.token",
  "layout.resizeValue",
  "play.transition",
  // The word of a designer in both languages.
  "plan.productBrief.short",
  // The closing quote glyph is the same in both languages; only the opening one differs.
  "reset.quoteClose",
  ...addOnTexts.flatMap((part) => part.sameInBoth),
]);

const POLISH_DIACRITICS = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

const keys = Object.keys(pl) as (keyof typeof pl)[];
const enMap = en as Record<string, string>;
const plMap = pl as Record<string, string>;

describe("en/pl catalog parity", () => {
  it("en defines every pl key", () => {
    expect(keys.filter((k) => !(k in enMap))).toEqual([]);
  });

  it("no en value equals its pl value, except the documented shared terms", () => {
    const untranslated = keys.filter(
      (k) => enMap[k] === plMap[k] && !SHARED_KEYS.has(k) && !SHARED_VALUES.has(enMap[k]!),
    );
    expect(untranslated).toEqual([]);
  });

  it("no en value contains Polish diacritics", () => {
    const polish = keys.filter((k) => POLISH_DIACRITICS.test(enMap[k] ?? ""));
    expect(polish).toEqual([]);
  });

  it("allowlist entries are still needed (no stale exemptions)", () => {
    const sameKeys = new Set(keys.filter((k) => enMap[k] === plMap[k]));
    const sameValues = new Set([...sameKeys].map((k) => enMap[k]));
    expect([...SHARED_KEYS].filter((k) => !sameKeys.has(k as keyof typeof pl))).toEqual([]);
    expect([...SHARED_VALUES].filter((v) => !sameValues.has(v))).toEqual([]);
  });
});
