// V5-F10: the words a person gives a component to find it by (`components.description.1`), and the search over them.
import type { Component } from "./index";

export const COMPONENT_DESCRIPTION_FEATURE = "components.description.1";
export const MAX_DESCRIPTION = 2_000;
export const MAX_KEYWORDS = 20;
export const MAX_KEYWORD = 40;

/** Characters as a person counts them in both cores: code points, not UTF-16 units. */
const length = (text: string): number => [...text].length;
/** White space to either core: `\s` holds the byte order mark, and Rust also counts the next line mark (U+0085). */
const isBlank = (text: string): boolean => /^[\s\u0085]*$/.test(text);
const isWords = (value: unknown, max: number): value is string => typeof value === "string" && !isBlank(value) && length(value) <= max;

/** What is wrong with the description or the words of a component, or null. */
export function componentWordsIssue(component: { description?: unknown; keywords?: unknown }): string | null {
  const { description, keywords } = component;
  if (description !== undefined && description !== null) {
    if (typeof description !== "string" || isBlank(description)) return "description must be a text that is not empty";
    if (length(description) > MAX_DESCRIPTION) return "description has more than 2000 characters";
  }
  if (keywords !== undefined && keywords !== null) {
    if (!Array.isArray(keywords) || keywords.length === 0) return "keywords must be a list that is not empty";
    if (keywords.length > MAX_KEYWORDS) return "has more than 20 keywords";
    if (!keywords.every((word) => isWords(word, MAX_KEYWORD))) return "has a keyword that is empty or longer than 40 characters";
  }
  return null;
}

/** A word given twice, also in other letter case, is kept once, as it was first given. */
export function uniqueWords(words: readonly string[]): string[] {
  const seen = new Set<string>();
  return words.filter((word) => {
    const known = word.toLowerCase();
    if (seen.has(known)) return false;
    seen.add(known);
    return true;
  });
}

/**
 * The words of a component as a file holds them. What no command writes is left out: a file made elsewhere loses the
 * word that is none, the words past the twentieth and a second copy, not the others. An older version did not read
 * these keys at all, so the file opens here as it did there.
 */
export function readComponentWords(raw: { description?: unknown; keywords?: unknown }): { description?: string; keywords?: string[] } {
  const words = Array.isArray(raw.keywords) ? uniqueWords(raw.keywords.filter((word) => isWords(word, MAX_KEYWORD))).slice(0, MAX_KEYWORDS) : [];
  return {
    ...(raw.description != null && componentWordsIssue({ description: raw.description }) === null ? { description: raw.description as string } : {}),
    ...(words.length > 0 ? { keywords: words } : {}),
  };
}

/**
 * The words as a command keeps them. An empty text and an empty list are how a person takes them away: the keys go
 * with them. A word given twice stays once; a list that holds another thing than words stays, to be refused.
 */
export function tidyWords(component: Component): void {
  if (component.description == null || (typeof component.description === "string" && isBlank(component.description))) delete component.description;
  const words: unknown = component.keywords;
  if (words == null || (Array.isArray(words) && words.length === 0)) delete component.keywords;
  else if (Array.isArray(words) && words.every((word) => typeof word === "string")) component.keywords = uniqueWords(words as string[]);
}

export function componentUsesDescription(component: { description?: unknown; keywords?: unknown }): boolean {
  return Object.keys(readComponentWords(component)).length > 0;
}

/** Without case and without marks. NFD does not take `ł`, `đ` and `ø` apart, so they are replaced by hand. */
export function foldForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/g, "l").replace(/đ/g, "d").replace(/ø/g, "o");
}

export type ComponentMatch = "name" | "group" | "keyword" | "description" | "id";

export interface FoundComponent {
  component: Component;
  /** The furthest field a word of the query had to be looked for in. */
  match: ComponentMatch;
}

const FIELDS: ReadonlyArray<readonly [ComponentMatch, (component: Component) => readonly string[]]> = [
  ["name", (component) => [component.name]],
  ["group", (component) => (component.group ? [component.group] : [])],
  ["keyword", (component) => component.keywords ?? []],
  ["description", (component) => (component.description ? [component.description] : [])],
  ["id", (component) => [component.id.value]],
];

/**
 * The components that have every word of the query: by name first, then by group, own words and description, and at
 * last by id. Equal ones keep the order of the list, and deprecated ones come after all others.
 */
export function findComponents(components: readonly Component[], query: string): FoundComponent[] {
  const words = foldForSearch(query).split(/\s+/).filter(Boolean);
  const found: Array<{ component: Component; rank: number }> = [];
  for (const component of components) {
    const fields = words.length ? FIELDS.map(([, read]) => read(component).map(foldForSearch)) : [];
    const ranks = words.map((word) => fields.findIndex((texts) => texts.some((text) => text.includes(word))));
    if (!ranks.includes(-1)) found.push({ component, rank: Math.max(0, ...ranks) });
  }
  return found
    .sort((a, b) => Number(Boolean(a.component.deprecation)) - Number(Boolean(b.component.deprecation)) || a.rank - b.rank)
    .map(({ component, rank }) => ({ component, match: FIELDS[rank]![0] }));
}
