/**
 * A name or a number with its unit is one piece with a direction of its own. Set loose in a page that runs from right
 * to left, "01 · Landing page" reads "Landing page · 01" and "1 MB" reads "MB 1". The marks are the isolates of Unicode,
 * so they work the same in a text, a heading, a list of choices and a label.
 */
const FIRST_STRONG = "\u2068";
const LEFT_TO_RIGHT = "\u2066";
const END = "\u2069";

/** One piece in the direction of its own first letter. */
export function isolate(text: string): string {
  return text === "" ? text : `${FIRST_STRONG}${text}${END}`;
}

const NUMBER = String.raw`\u2068?[-−+]?\d+(?:[.,:]\d+)*\u2069?`;
const UNIT = String.raw`(?:px|KB|MB|GB|TB|B|rem|em|ms|s|min|%|×)(?![\p{L}\p{N}])`;
const QUANTITY = new RegExp(String.raw`${NUMBER}(?:\s?×\s?${NUMBER})+(?:\s?${UNIT})?|${NUMBER}\s?${UNIT}(?:\s?–\s?${NUMBER}\s?${UNIT})?`, "gu");

/** Every size ("1440 × 960") and number with a unit ("12 px", "1×–3×") in a sentence as one piece, left to right. */
export function isolateQuantities(text: string): string {
  return text.replace(QUANTITY, (quantity) => `${LEFT_TO_RIGHT}${quantity}${END}`);
}
