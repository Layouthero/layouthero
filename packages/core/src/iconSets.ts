// V5-F09: the icon sets as they are searched and inserted. The data comes from packages/core/data/icons,
// written by scripts/v5-f09/build-icon-data.mts; a host reads the files it needs and hands them in. Nothing
// here fetches anything, and nothing in the data is run.
import type { CubicCurve } from "./surface";
import { sanitizeSvg, svgImportRejection } from "./svg";
import { svgPathCurves } from "./svgLayers";
import { iconDrawingError, type IconDrawing, type IconRef } from "./icons";

/** A set is offered only when its license is one of these. */
export const ICON_SET_LICENSES: ReadonlySet<string> = new Set(["ISC", "MIT"]);
export const ICON_SET_IDS = ["lucide", "phosphor"] as const;
export const ICON_SET_TITLES: Readonly<Record<string, string>> = { lucide: "Lucide", phosphor: "Phosphor" };

export interface IconSet {
  id: string;
  title: string;
  version: string;
  license: string;
  grid: number;
  /** Line width of a line set, in grid units. */
  line?: number;
  /** Variants, for a set with several drawings of an icon. */
  weights?: readonly string[];
  names: readonly string[];
  has(name: string): boolean;
  tags(name: string): string[];
  categories(name: string): string[];
  /** The license of one drawing. */
  licenseOf(name: string): string;
  /** Path data of a drawing; undefined when it is not there or its weight was not read. */
  path(name: string, weight?: string): string | undefined;
}

const PATH_DATA = /^M[MmLlHhVvCcSsQqTtAaZz0-9 ,.+\-eE]*$/;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
const own = <T>(record: Record<string, T>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined);

interface Header {
  id: string;
  version: string;
  license: string;
  grid: number;
  words: string[];
  icons: Record<string, unknown>;
}

function header(data: unknown, id: string): Header {
  if (!isRecord(data) || data.set !== id || !isRecord(data.icons)) throw new Error(`not the data of the icon set ${id}`);
  const grid = Number(data.grid);
  if (typeof data.version !== "string" || !(grid > 0 && grid <= 4096)) throw new Error(`the data of the icon set ${id} is incomplete`);
  // A set that does not say its license has none here, and is not offered.
  return { id, version: data.version, license: typeof data.license === "string" ? data.license : "", grid, words: texts(data.tags), icons: data.icons };
}

const wordsAt = (words: readonly string[], places: unknown): string[] =>
  Array.isArray(places) ? places.flatMap((place) => (typeof place === "number" && words[place] !== undefined ? [words[place]!] : [])) : [];

const namesOf = (icons: Record<string, unknown>): string[] => Object.keys(icons).filter((name) => NAME.test(name)).sort();

/** The line set: its file holds the names, the words and the drawings. */
export function lucideSet(data: unknown): IconSet {
  const head = header(data, "lucide");
  const raw = data as Record<string, unknown>;
  const derived = isRecord(raw.derived) ? raw.derived : {};
  const older = new Set(texts(derived.names));
  const entry = (name: string): unknown[] => {
    const found = own(head.icons, name);
    return Array.isArray(found) ? found : [];
  };
  const names = namesOf(head.icons);
  return {
    id: head.id, title: "Lucide", version: head.version, license: head.license, grid: head.grid, line: Number(raw.line) || 2, names,
    has: (name) => own(head.icons, name) !== undefined,
    tags: (name) => wordsAt(head.words, entry(name)[1]),
    categories: () => [],
    licenseOf: (name) => (older.has(name) && typeof derived.license === "string" ? derived.license : head.license),
    path: (name) => (typeof entry(name)[0] === "string" ? (entry(name)[0] as string) : undefined),
  };
}

/** The set with weights: one file of names and words, and one of drawings per weight. */
export function phosphorSet(index: unknown, weights: Readonly<Record<string, unknown>>): IconSet {
  const head = header(index, "phosphor");
  const raw = index as Record<string, unknown>;
  const categories = texts(raw.categories);
  const listed = texts(raw.weights);
  const drawings = new Map<string, Record<string, unknown>>();
  for (const [weight, data] of Object.entries(weights)) {
    if (!isRecord(data) || data.set !== "phosphor" || data.version !== head.version || data.weight !== weight || !isRecord(data.icons)) {
      throw new Error(`not the ${weight} drawings of the icon set phosphor ${head.version}`);
    }
    drawings.set(weight, data.icons);
  }
  const entry = (name: string): unknown[] => {
    const found = own(head.icons, name);
    return Array.isArray(found) ? found : [];
  };
  return {
    id: head.id, title: "Phosphor", version: head.version, license: head.license, grid: head.grid, weights: listed, names: namesOf(head.icons),
    has: (name) => own(head.icons, name) !== undefined,
    tags: (name) => wordsAt(head.words, entry(name)[0]),
    categories: (name) => wordsAt(categories, entry(name)[1]),
    licenseOf: () => head.license,
    path: (name, weight = "regular") => {
      const icons = drawings.get(weight);
      const found = icons ? own(icons, name) : undefined;
      return typeof found === "string" ? found : undefined;
    },
  };
}

export const listableSets = (sets: readonly IconSet[]): IconSet[] => sets.filter((set) => ICON_SET_LICENSES.has(set.license));

// ---- search ----

export interface IconHit {
  set: string;
  name: string;
}

export interface IconSearchOptions {
  /** Words of another language and the English words they stand for (lower case, without accents). */
  words?: Readonly<Record<string, readonly string[]>>;
  set?: string;
}

/** Lower case without accents, so that "strzalka" finds what "strzałka" does. */
export const searchFold = (text: string): string =>
  text.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "").trim();

/** How well one word of a query fits an icon; smaller is better, null is not at all. */
function rankWord(word: string, name: string, parts: readonly string[], tags: readonly string[], categories: readonly string[]): number | null {
  if (name === word) return 0;
  if (name.startsWith(word)) return 1;
  if (parts.some((part) => part.startsWith(word))) return 2;
  if (tags.some((tag) => tag === word)) return 3;
  if (tags.some((tag) => tag.startsWith(word) || tag.includes(` ${word}`))) return 4;
  if (categories.some((category) => category.includes(word))) return 5;
  if (name.includes(word) || (word.length > 2 && tags.some((tag) => tag.includes(word)))) return 6;
  return null;
}

/**
 * The icons of the sets with a listed license that fit every word of the query, best first. An empty query
 * gives every icon in the order of its name.
 */
export function searchIcons(sets: readonly IconSet[], query: string, options: IconSearchOptions = {}): IconHit[] {
  const whole = searchFold(query).replace(/\s+/g, " ");
  const queryWords = whole.split(" ").filter(Boolean);
  const offered = listableSets(sets).filter((set) => !options.set || set.id === options.set);
  const found: Array<IconHit & { rank: number }> = [];
  for (const set of offered) {
    for (const name of set.names) {
      if (queryWords.length === 0) {
        found.push({ set: set.id, name, rank: 0 });
        continue;
      }
      const parts = name.split("-");
      const tags = set.tags(name).map(searchFold);
      const categories = set.categories(name);
      let rank: number | null = 0;
      // "arrow up" is the name "arrow-up".
      if (queryWords.length > 1 && name !== queryWords.join("-")) rank = 1;
      for (const word of queryWords) {
        // The word itself, then what it stands for in English.
        const meant = [word, ...(options.words?.[word] ?? [])];
        let best: number | null = null;
        for (const [index, candidate] of meant.entries()) {
          const score = rankWord(candidate, name, parts, tags, categories);
          // A translated word counts just behind the word itself.
          if (score !== null) best = Math.min(best ?? Infinity, score + (index > 0 ? 0.5 : 0));
        }
        if (best === null) {
          rank = null;
          break;
        }
        rank = Math.max(rank, best);
      }
      if (rank !== null) found.push({ set: set.id, name, rank });
    }
  }
  return found
    .sort((a, b) => a.rank - b.rank || (queryWords.length > 0 ? a.name.length - b.name.length : 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.set < b.set ? -1 : 1))
    .map(({ set, name }) => ({ set, name }));
}

// ---- drawing ----

const round = (value: number): number => Number(value.toFixed(3)) + 0;

/**
 * The drawing of one icon of a set, checked like an imported SVG file. A string says why there is none.
 */
export function iconDrawingOf(set: IconSet, name: string, weight?: string): IconDrawing | string {
  if (!ICON_SET_LICENSES.has(set.license)) return `the icon set ${set.id} states no license the program accepts`;
  if (!set.has(name)) return `the icon set ${set.id} has no icon "${name}"`;
  const filled = set.line === undefined;
  if (weight !== undefined && !set.weights?.includes(weight)) return `the icon set ${set.id} has no weight "${weight}"`;
  const used = set.weights ? (weight ?? "regular") : undefined;
  const d = set.path(name, used);
  if (d === undefined) return `the ${used ?? ""} drawing of "${name}" was not read`;
  if (!PATH_DATA.test(d)) return `the drawing of "${name}" is not path data`;
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${set.grid} ${set.grid}"><path d="${d}"/></svg>`;
  const rejected = svgImportRejection(sanitizeSvg(markup));
  if (rejected) return rejected;

  const curves: CubicCurve[] = [];
  const point = (p: { x: number; y: number }) => ({ x: round(p.x), y: round(p.y) });
  const add = (curve: Omit<CubicCurve, "id">) => {
    curves.push({ id: `c${curves.length + 1}`, p0: point(curve.p0), c1: point(curve.c1), c2: point(curve.c2), p1: point(curve.p1) });
  };
  try {
    for (const path of svgPathCurves(d)) {
      for (const curve of path.curves) add(curve);
      // A filled outline is closed, as SVG fills it.
      const [from, to] = [path.curves[path.curves.length - 1]!.p1, path.curves[0]!.p0];
      if (filled && !path.closed && (round(from.x) !== round(to.x) || round(from.y) !== round(to.y))) {
        const third = (t: number) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });
        add({ p0: from, c1: third(1 / 3), c2: third(2 / 3), p1: to });
      }
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  const icon: IconRef = { set: set.id, name, version: set.version, license: set.licenseOf(name), ...(used ? { weight: used } : {}) };
  const drawing: IconDrawing = {
    icon,
    drawing_box: { width: set.grid, height: set.grid, ...(set.line !== undefined ? { line_width: set.line } : {}) },
    ...(filled ? { fill_rule: "nonzero" as const } : {}),
    curves,
  };
  return iconDrawingError(drawing) ?? drawing;
}
