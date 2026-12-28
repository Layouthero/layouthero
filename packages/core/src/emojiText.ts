// V5-E03: which parts of a text show as emoji, by the same rules as the engine
// (benchmarks/native/text/src/emoji.rs). The editor asks before it offers to draw them, and the HTML
// export to know which letters take the emoji font.

const PRESENTED = /^\p{Emoji_Presentation}/u;
const PICTOGRAPH = /^\p{Extended_Pictographic}/u;
/** A variation selector for the emoji form, a joiner or a skin tone, which make a pictograph an emoji. */
const ASKED = /[\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/u;
/** Without one of these no cluster shows as an emoji, so the text is not cut into clusters. */
const POSSIBLE = /[\p{Emoji_Presentation}\p{Extended_Pictographic}\u{20E3}]/u;

/** Whether one grapheme cluster shows as an emoji; a sign that is text unless asked otherwise, like "©", does not. */
export function showsAsEmoji(cluster: string): boolean {
  if (cluster.includes("\u{FE0E}")) return false;
  if (/^[#*0-9]/.test(cluster)) return cluster.includes("\u{20E3}");
  return PRESENTED.test(cluster) || (PICTOGRAPH.test(cluster) && ASKED.test(cluster.slice(String.fromCodePoint(cluster.codePointAt(0)!).length)));
}

/** The stretches of `text` that show as emoji, in UTF-16 units, neighbours joined. */
export function emojiRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  if (!POSSIBLE.test(text)) return ranges;
  for (const { segment, index } of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    if (!showsAsEmoji(segment)) continue;
    const last = ranges.at(-1);
    if (last?.end === index) last.end = index + segment.length;
    else ranges.push({ start: index, end: index + segment.length });
  }
  return ranges;
}

export const hasEmoji = (text: string): boolean => emojiRanges(text).length > 0;
