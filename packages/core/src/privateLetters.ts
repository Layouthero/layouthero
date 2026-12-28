// Letters of the private use areas: an icon font draws them, and no one can read them (V5-E03).

/** The three areas, first and last code point. */
export const PRIVATE_AREAS: readonly (readonly [number, number])[] = [
  [0xe000, 0xf8ff],
  [0xf0000, 0xffffd],
  [0x100000, 0x10fffd],
];

export const isPrivateLetter = (codePoint: number): boolean => PRIVATE_AREAS.some(([first, last]) => codePoint >= first && codePoint <= last);

/** `U+E123`, with at least four digits. */
export const codePointLabel = (codePoint: number): string => `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

/** The private letters of a text in words a person can read, each once, in order. */
export function privateLetterLabels(text: string): string[] {
  const found = new Set([...text].map((letter) => letter.codePointAt(0)!).filter(isPrivateLetter));
  return [...found].sort((a, b) => a - b).map(codePointLabel);
}

/** A text of only private letters and spaces: it draws, but a screen reader reads garbage or nothing. */
export function onlyPrivateLetters(text: string): boolean {
  const letters = [...text].filter((letter) => !/\s/u.test(letter));
  return letters.length > 0 && letters.every((letter) => isPrivateLetter(letter.codePointAt(0)!));
}
