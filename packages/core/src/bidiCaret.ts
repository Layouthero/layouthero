// Visual caret movement for mixed LTR/RTL text (ED35). The embedding levels come from the Rust
// text engine (`lh_bidi`, one level per UTF-16 unit); this file only turns them into caret stops.

export interface BidiData {
  /** Level of the paragraph itself: 1 for a right-to-left paragraph, 0 otherwise. */
  base_level: number;
  /** One embedding level per UTF-16 code unit. Odd levels are right to left. */
  levels: readonly number[];
}

export type BidiResolver = (paragraph: string) => BidiData | null;

export interface CaretMove {
  /** New caret offset in UTF-16 units. */
  index: number;
  /**
   * Visual stop the caret now sits on, or `null` after a paragraph jump. One logical offset can have
   * two visual places at a run boundary; feed this back as `stop` so the next arrow continues from
   * the place the user sees.
   */
  stop: number | null;
}

function clusterStarts(text: string): number[] {
  const starts: number[] = [];
  const Segmenter = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (Segmenter) {
    for (const part of new Segmenter(undefined, { granularity: "grapheme" }).segment(text)) starts.push(part.index);
  } else {
    let at = 0;
    for (const char of text) {
      starts.push(at);
      at += char.length;
    }
  }
  starts.push(text.length);
  return starts;
}

/** Rule L2: reverse every run at or above each level, from the highest level down to the lowest odd one. */
function visualOrder(levels: readonly number[]): number[] {
  const order = levels.map((_, index) => index);
  const max = Math.max(0, ...levels);
  const lowestOdd = Math.min(...levels.filter((level) => level % 2 === 1), Infinity);
  for (let level = max; level >= lowestOdd; level -= 1) {
    let i = 0;
    while (i < order.length) {
      if (levels[order[i]!]! < level) {
        i += 1;
        continue;
      }
      let j = i;
      while (j < order.length && levels[order[j]!]! >= level) j += 1;
      order.splice(i, j - i, ...order.slice(i, j).reverse());
      i = j;
    }
  }
  return order;
}

/**
 * Caret stops of one paragraph, left to right on screen. Each stop lists the logical offsets that
 * are drawn at that place (two at a direction boundary).
 */
export function visualCaretStops(paragraph: string, bidi: BidiData): number[][] {
  const starts = clusterStarts(paragraph);
  const clusters = starts.length - 1;
  if (clusters === 0) return [[0]];
  const levels = Array.from({ length: clusters }, (_, c) => bidi.levels[starts[c]!] ?? bidi.base_level);
  const order = visualOrder(levels);
  const rightEdge = (c: number) => (levels[c]! % 2 === 0 ? starts[c + 1]! : starts[c]!);
  const leftEdge = (c: number) => (levels[c]! % 2 === 0 ? starts[c]! : starts[c + 1]!);
  const stops: number[][] = [];
  for (let k = 0; k <= clusters; k += 1) {
    const here = new Set<number>();
    if (k > 0) here.add(rightEdge(order[k - 1]!));
    if (k < clusters) here.add(leftEdge(order[k]!));
    stops.push([...here]);
  }
  return stops;
}

/**
 * Move the caret one visual step. `resolve` returns bidi data for a paragraph (text between line
 * breaks); with no data the move is logical. At the visual edge of a paragraph the caret crosses into
 * the neighbouring paragraph.
 */
export function moveVisualCaret(
  text: string,
  index: number,
  arrow: "left" | "right",
  resolve: BidiResolver,
  stop?: number | null,
): CaretMove {
  const at = Math.max(0, Math.min(text.length, index));
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const newline = text.indexOf("\n", at);
  const end = newline === -1 ? text.length : newline;
  const paragraph = text.slice(start, end);
  const bidi = paragraph.length > 0 ? resolve(paragraph) : null;
  const logical = (delta: number): CaretMove => ({ index: Math.max(0, Math.min(text.length, at + delta)), stop: null });
  if (!bidi) return logical(arrow === "right" ? 1 : -1);

  const stops = visualCaretStops(paragraph, bidi);
  const local = at - start;
  let current = stops.findIndex((offsets) => offsets.includes(local));
  if (stop !== undefined && stop !== null && stops[stop]?.includes(local)) current = stop;
  if (current === -1) return logical(arrow === "right" ? 1 : -1);
  const next = current + (arrow === "right" ? 1 : -1);
  if (next >= 0 && next < stops.length) return { index: start + stops[next]![0]!, stop: next };
  // Visual edge. The left edge of a left-to-right paragraph is its logical start, of a
  // right-to-left one its logical end; the right edge is the other way round.
  const leavesBackwards = (arrow === "left") === (bidi.base_level % 2 === 0);
  if (leavesBackwards) return start > 0 ? { index: start - 1, stop: null } : { index: at, stop: current };
  return end < text.length ? { index: end + 1, stop: null } : { index: at, stop: current };
}
