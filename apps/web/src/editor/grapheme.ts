// ED34 — grapheme-cluster aware deletion for text editing fields.
// Intl.Segmenter handles extended clusters (emoji ZWJ families, combining marks,
// flags, skin tones); the fallback covers environments without Intl.Segmenter.

export interface GraphemeSegment {
  segment: string;
  index: number;
}

export interface GraphemeDeletion {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  changed: boolean;
}

const segmenter: { segment(input: string): Iterable<{ segment: string; index: number }> } | null =
  typeof Intl !== "undefined" && typeof (Intl as { Segmenter?: unknown }).Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) as {
        segment(input: string): Iterable<{ segment: string; index: number }>;
      }
    : null;

function isCombiningOrExtend(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef) ||
    (cp >= 0x1f3fb && cp <= 0x1f3ff) ||
    (cp >= 0xe0020 && cp <= 0xe007f) ||
    cp === 0x20e3 ||
    cp === 0x200d
  );
}

function isRegionalIndicator(cp: number): boolean {
  return cp >= 0x1f1e6 && cp <= 0x1f1ff;
}

/** Fallback cluster splitter used when Intl.Segmenter is unavailable (also unit-tested). */
export function segmentGraphemesFallback(value: string): GraphemeSegment[] {
  const result: GraphemeSegment[] = [];
  let cluster = "";
  let clusterStart = 0;
  let joinNext = false;
  let riCount = 0;
  let index = 0;
  while (index < value.length) {
    const cp = value.codePointAt(index)!;
    const size = cp > 0xffff ? 2 : 1;
    const char = value.slice(index, index + size);
    let startsNew: boolean;
    if (cluster === "") {
      startsNew = true;
    } else if (joinNext) {
      startsNew = false;
    } else if (isCombiningOrExtend(cp)) {
      startsNew = false;
    } else if (isRegionalIndicator(cp)) {
      startsNew = riCount % 2 === 0;
    } else {
      startsNew = true;
    }
    if (startsNew) {
      if (cluster !== "") result.push({ segment: cluster, index: clusterStart });
      cluster = char;
      clusterStart = index;
      riCount = isRegionalIndicator(cp) ? 1 : 0;
    } else {
      cluster += char;
      if (isRegionalIndicator(cp)) riCount += 1;
    }
    joinNext = cp === 0x200d;
    index += size;
  }
  if (cluster !== "") result.push({ segment: cluster, index: clusterStart });
  return result;
}

export function segmentGraphemes(value: string, forceFallback = false): GraphemeSegment[] {
  if (value === "") return [];
  if (!forceFallback && segmenter) {
    const list: GraphemeSegment[] = [];
    for (const item of segmenter.segment(value)) {
      list.push({ segment: item.segment, index: item.index });
    }
    return list;
  }
  return segmentGraphemesFallback(value);
}

function clampSelection(value: string, selectionStart: number, selectionEnd: number) {
  const start = Math.min(Math.max(0, Math.min(selectionStart, selectionEnd)), value.length);
  const end = Math.min(Math.max(0, Math.max(selectionStart, selectionEnd)), value.length);
  return { start, end };
}

/** Delete the selected range or one whole grapheme cluster before the caret. */
export function deleteGraphemeBefore(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  forceFallback = false,
): GraphemeDeletion {
  const { start, end } = clampSelection(value, selectionStart, selectionEnd);
  if (start !== end) {
    return {
      value: value.slice(0, start) + value.slice(end),
      selectionStart: start,
      selectionEnd: start,
      changed: true,
    };
  }
  if (start === 0) {
    return { value, selectionStart: 0, selectionEnd: 0, changed: false };
  }
  const segments = segmentGraphemes(value, forceFallback);
  let targetStart = 0;
  for (const item of segments) {
    if (item.index < start && item.index + item.segment.length >= start) {
      targetStart = item.index;
      break;
    }
  }
  return {
    value: value.slice(0, targetStart) + value.slice(start),
    selectionStart: targetStart,
    selectionEnd: targetStart,
    changed: true,
  };
}

/** Delete the selected range or one whole grapheme cluster after the caret. */
export function deleteGraphemeAfter(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  forceFallback = false,
): GraphemeDeletion {
  const { start, end } = clampSelection(value, selectionStart, selectionEnd);
  if (start !== end) {
    return {
      value: value.slice(0, start) + value.slice(end),
      selectionStart: start,
      selectionEnd: start,
      changed: true,
    };
  }
  if (start >= value.length) {
    return { value, selectionStart: value.length, selectionEnd: value.length, changed: false };
  }
  const segments = segmentGraphemes(value, forceFallback);
  let targetEnd = value.length;
  for (const item of segments) {
    if (item.index <= start && item.index + item.segment.length > start) {
      targetEnd = item.index + item.segment.length;
      break;
    }
  }
  return {
    value: value.slice(0, start) + value.slice(targetEnd),
    selectionStart: start,
    selectionEnd: start,
    changed: true,
  };
}

/** Returns a deletion result for Backspace/Delete keys, or null for other keys. */
export function graphemeDeletionForKey(
  key: string,
  value: string,
  selectionStart: number | null,
  selectionEnd: number | null,
): GraphemeDeletion | null {
  if (key !== "Backspace" && key !== "Delete") return null;
  const start = selectionStart ?? value.length;
  const end = selectionEnd ?? start;
  return key === "Backspace"
    ? deleteGraphemeBefore(value, start, end)
    : deleteGraphemeAfter(value, start, end);
}
