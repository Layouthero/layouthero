import * as React from "react";
import { segmentGraphemes } from "../editor/grapheme";

const END_LENGTH = 14;
const ELLIPSIS = "\u2026";

/** The last words of a name, at most `END_LENGTH` characters; a longer last word gives its own last characters. */
export function nameEnd(name: string): string {
  const letters = segmentGraphemes(name.trimEnd()).map((part) => part.segment);
  if (letters.length <= END_LENGTH) return letters.join("");
  const end = letters.slice(-END_LENGTH);
  const wordStarts = /\s/u.test(letters[letters.length - END_LENGTH - 1] ?? "");
  const space = wordStarts ? -1 : end.findIndex((letter) => /\s/u.test(letter));
  return end.slice(space + 1).join("");
}

/** A name of at most `most` letters for a place in one line: its beginning and its end stay, so files of one kind can be told apart. */
export function middleCut(name: string, most: number): string {
  const letters = segmentGraphemes(name).map((part) => part.segment);
  if (letters.length <= most) return name;
  const end = Math.floor((most - 1) / 2);
  return `${letters.slice(0, most - 1 - end).join("").trimEnd()}${ELLIPSIS}${letters.slice(-end).join("").trimStart()}`;
}

/** The longest beginning of the name that still fits together with its end; `fits` lays a text out and measures it. */
export function shortenMiddle(name: string, fits: (text: string) => boolean): string {
  const letters = segmentGraphemes(name).map((part) => part.segment);
  const end = nameEnd(name);
  const text = (count: number) => `${letters.slice(0, count).join("").trimEnd()}${ELLIPSIS}${end}`;
  let [low, high] = [0, Math.max(0, letters.length - segmentGraphemes(end).length)];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(text(middle))) low = middle;
    else high = middle - 1;
  }
  return text(low);
}

/**
 * A name in at most two lines. A name that needs more shows its beginning and its end:
 * long names made from one pattern differ at the end, and a cut end makes them look the same.
 * What is left out is counted after the lines are broken, so the beginning runs right up to the ellipsis.
 * The whole name stays in the document for screen readers and for search on the page.
 */
export function TwoLineName({ name, testId }: { name: string; testId?: string }) {
  const boxRef = React.useRef<HTMLSpanElement>(null);
  const shortRef = React.useRef<HTMLSpanElement>(null);

  React.useLayoutEffect(() => {
    const box = boxRef.current;
    const short = shortRef.current;
    if (!box || !short) return undefined;
    const over = () => box.scrollHeight > box.clientHeight + 1;
    const measure = () => {
      box.removeAttribute("data-cut");
      if (!over()) return;
      box.setAttribute("data-cut", "");
      short.dataset.short = shortenMiddle(name, (text) => {
        short.dataset.short = text;
        return !over();
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    let width = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      measure();
    });
    observer.observe(box);
    // The app's own font can arrive after the first measure.
    let gone = false;
    void document.fonts?.ready.then(() => {
      if (!gone) measure();
    });
    return () => {
      gone = true;
      observer.disconnect();
    };
  }, [name]);

  return (
    <span ref={boxRef} className="lh-two-lines" dir="auto">
      <span className="lh-two-lines-whole" data-testid={testId}>{name}</span>
      <span ref={shortRef} className="lh-two-lines-short" aria-hidden="true" />
    </span>
  );
}
