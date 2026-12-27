// V5-F05 (0.3.2): names of collections and modes as they stand in code: letters, digits and hyphens only.

const LETTERS: Record<string, string> = { ł: "l", đ: "d", ø: "o", ß: "ss", æ: "ae", œ: "oe" };

/** `name` as a word of code that `taken` does not hold yet; it is added to `taken`. */
export function codeName(name: string, taken: Set<string>, fallback: string): string {
  const plain = name
    .toLowerCase()
    .replace(/[łđøßæœ]/g, (letter) => LETTERS[letter]!)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || fallback;
  let found = plain;
  for (let next = 2; taken.has(found); next++) found = `${plain}-${next}`;
  taken.add(found);
  return found;
}
