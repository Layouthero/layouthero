// V5-F05 (0.3.2): reads a Tokens Studio file. A theme group becomes a collection whose modes are its themes, a set
// that no theme switches on becomes a collection, and the sets or themes a person names as light and dark become the
// theme values of a token. Nothing is computed: math, unknown types, color changes and broken references are left
// out and listed. The result goes to `planTokenMerge`, which shows the changes before anything is written.
import type { DtcgDiagnostic, DtcgImportResult } from "./dtcg";
import { validateModes } from "./modes";
import { TOKEN_TEXT_CASES, parseColorValue, parseTypedTokenValue, validateTokensAndBindings } from "./tokens";
import { tokenDescriptionError, validateTokenLibrary, type TokenCollection } from "./tokenLibrary";
import type { Document, ModeValue, Token, TokenKind, TokenModes } from "./index";

export const TOKEN_IMPORT_LIMITS = { bytes: 5 * 1024 * 1024, depth: 16, values: 10_000, sets: 128 } as const;

export interface TokensStudioOptions {
  /** The set or theme whose values are the light theme. */
  light?: string;
  /** The set or theme whose values are the dark theme. */
  dark?: string;
}

interface Entry {
  type: string | null;
  value: unknown;
  extensions?: unknown;
  description?: string;
  set: string;
}

/** The entries a path reads, in one choice of sets. */
type View = ReadonlyMap<string, Entry>;

interface Theme {
  name: string;
  group: string;
  /** Sets switched on, and sets read for references only. */
  enabled: string[];
  source: string[];
}

interface Note {
  code: string;
  message: string;
}

type Kind = TokenKind["kind"];

/** A value of a token: stored as it is, or the path of the token it refers to. */
type Read = { ok: true; kind: Kind; value: unknown; alias: string | null; notes: Note[] } | { ok: false; note: Note };

const KINDS: Record<string, Kind> = {
  color: "color",
  spacing: "spacing",
  dimension: "spacing",
  borderRadius: "radius",
  sizing: "number",
  number: "number",
  borderWidth: "number",
  fontSizes: "number",
  lineHeights: "number",
  letterSpacing: "number",
  paragraphSpacing: "number",
  opacity: "number",
  fontFamilies: "font_family",
  fontFamily: "font_family",
  fontWeights: "font_weight",
  fontWeight: "font_weight",
  textCase: "text_case",
  typography: "typography",
  boxShadow: "shadow",
  shadow: "shadow",
  text: "text",
  string: "text",
  boolean: "boolean",
};

const WEIGHTS: Record<string, number> = {
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, medium: 500,
  semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900,
};

const CASES: Record<string, string> = { uppercase: "upper", lowercase: "lower", capitalize: "title" };

const REFERENCE = /^\{([^{}]+)\}$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const referenceIn = (value: unknown): string | null => (typeof value === "string" ? (REFERENCE.exec(value.trim())?.[1]?.trim() ?? null) : null);

const fail = (code: string, message: string): { ok: false; note: Note } => ({ ok: false, note: { code, message } });

/** The value at the end of a chain of references; undefined: the chain is broken or goes in a circle. */
function concrete(view: View, value: unknown): unknown {
  const seen = new Set<string>();
  let at = value;
  for (let path = referenceIn(at); path !== null; path = referenceIn(at)) {
    const entry = view.get(path);
    if (!entry || seen.has(path)) return undefined;
    seen.add(path);
    at = entry.value;
  }
  return at;
}

function color(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  const text = raw.trim();
  if (text === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/i.exec(text);
  if (short) return `#${short.slice(1).filter(Boolean).map((digit) => `${digit}${digit}`).join("")}`;
  const channels = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+)(%?))?\s*\)$/i.exec(text);
  if (channels) {
    const [, r, g, b, alpha, percent] = channels;
    const a = alpha === undefined ? 1 : Number(alpha) / (percent ? 100 : 1);
    return { r: Number(r), g: Number(g), b: Number(b), a: Math.round(Math.min(1, a) * 255) };
  }
  return text;
}

/** A number of pixels or a plain number. `percentOf` is what a percentage is a part of, where it is one. */
function length(raw: unknown, percentOf: number | null, notes: Note[]): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const found = typeof raw === "string" ? /^\s*(-?(?:\d+(?:\.\d+)?|\.\d+))\s*(px|rem|%)?\s*$/.exec(raw) : null;
  if (!found) return null;
  const amount = Number(found[1]);
  if (found[2] === "rem") {
    notes.push({ code: "UNIT_MAPPED", message: `'${String(raw)}' is read as ${amount * 16} px` });
    return amount * 16;
  }
  if (found[2] === "%") {
    if (percentOf === null) return null;
    const part = Math.round(amount * percentOf) / 100;
    notes.push({ code: "UNIT_MAPPED", message: `'${String(raw)}' is read as ${part}` });
    return part;
  }
  return amount;
}

const firstFamily = (raw: unknown): unknown => {
  const family = Array.isArray(raw) ? raw[0] : typeof raw === "string" ? raw.split(",")[0] : raw;
  return typeof family === "string" ? family.trim().replace(/^(["'])(.*)\1$/, "$2") : family;
};

const weight = (raw: unknown): unknown => {
  if (typeof raw !== "string") return raw;
  const word = raw.toLowerCase().replace(/[\s_-]+/g, "");
  return WEIGHTS[word] ?? (/^\d+$/.test(word) ? Number(word) : raw);
};

const looksLikeMath = (raw: unknown): boolean => typeof raw === "string" && (raw.includes("{") || /[\d)]\s*[*/+]\s*[\d(]|[\d)]\s+-\s+[\d(]/.test(raw));

function typography(view: View, raw: unknown, notes: Note[]): unknown {
  if (!isObject(raw)) return null;
  const part = (name: string) => concrete(view, raw[name]);
  const size = length(part("fontSize"), null, notes);
  if (size === null) return null;
  const spacing = part("letterSpacing");
  const height = length(part("lineHeight"), size, notes);
  const letter = spacing === undefined ? null : length(spacing, size, notes);
  if (height === null || (spacing !== undefined && letter === null)) return null;
  const others = Object.keys(raw).filter((name) => !["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing"].includes(name) && !["none", "0", "0px", ""].includes(String(part(name))));
  if (others.length > 0) notes.push({ code: "PART_NOT_READ", message: `a text style here has no ${others.join(", ")}` });
  return {
    font_family: firstFamily(part("fontFamily")),
    font_size: size,
    line_height: height,
    font_weight: weight(part("fontWeight") ?? 400),
    ...(letter === null ? {} : { letter_spacing: letter }),
  };
}

function shadows(view: View, raw: unknown, notes: Note[]): unknown {
  const list: unknown[] = [];
  for (const item of Array.isArray(raw) ? raw : [raw]) {
    const found = concrete(view, item);
    if (!isObject(found)) return null;
    const part = (name: string, other: string) => concrete(view, found[name] ?? found[other]);
    const x = length(part("x", "offsetX"), null, notes);
    const y = length(part("y", "offsetY"), null, notes);
    const blur = length(part("blur", "blur"), null, notes);
    const spread = length(part("spread", "spread") ?? 0, null, notes);
    const parsed = parseColorValue(color(part("color", "color")));
    if (x === null || y === null || blur === null || spread === null || !parsed.ok) return null;
    list.push({ kind: found.type === "innerShadow" || found.inset === true ? "inner" : "outer", offset_x: x, offset_y: y, blur, spread, color: parsed.value });
  }
  return list;
}

/** The value of a kind from what a file writes, or why it is not read. */
function parse(view: View, entry: Entry, kind: Kind, raw: unknown): Read {
  const notes: Note[] = [];
  if (kind !== "typography" && kind !== "shadow" && looksLikeMath(raw)) return fail("MATH_NOT_READ", `'${String(raw)}' has to be computed`);
  let value: unknown = raw;
  if (kind === "color") value = color(raw);
  else if (kind === "spacing" || kind === "radius" || kind === "number") value = length(raw, entry.type === "opacity" ? 1 : null, notes);
  else if (kind === "font_family") value = firstFamily(raw);
  else if (kind === "font_weight") value = weight(raw);
  else if (kind === "text_case") value = CASES[String(raw)] ?? ((TOKEN_TEXT_CASES as readonly string[]).includes(String(raw)) ? raw : null);
  else if (kind === "boolean") value = raw === "true" ? true : raw === "false" ? false : raw;
  else if (kind === "typography") value = typography(view, raw, notes);
  else if (kind === "shadow") value = shadows(view, raw, notes);
  const parsed = value === null ? null : parseTypedTokenValue(kind, value);
  if (!parsed?.ok) return fail("UNSUPPORTED_DTCG_VALUE", `'${typeof raw === "string" ? raw : JSON.stringify(raw)}' is not a ${kind} value`);
  return { ok: true, kind, value: parsed.value.value, alias: null, notes };
}

function readEntry(view: View, path: string, seen: Set<string> = new Set()): Read {
  const entry = view.get(path);
  if (!entry || seen.has(path)) return fail("UNKNOWN_ALIAS", `'{${path}}' leads to no value`);
  seen.add(path);
  const studio = isObject(entry.extensions) ? entry.extensions["studio.tokens"] : undefined;
  if (isObject(studio) && studio.modify !== undefined) return fail("COLOR_CHANGE_NOT_READ", "the color is changed by a rule that is not read");
  if (entry.type === null) return fail("MISSING_DTCG_TYPE", "the value has no type");
  const kind = KINDS[entry.type];
  if (!kind) return fail("UNSUPPORTED_DTCG_TYPE", `the type '${entry.type}' is not read`);
  const target = referenceIn(entry.value);
  if (target === null) return parse(view, entry, kind, entry.value);
  const found = readEntry(view, target, seen);
  if (!found.ok) return fail("UNKNOWN_ALIAS", `'{${target}}' leads to no value`);
  // A token of another kind cannot be referred to: its value is taken as it is now.
  if (found.kind !== kind) return parse(view, entry, kind, concrete(view, entry.value));
  return { ok: true, kind, value: null, alias: target, notes: [] };
}

const same = (left: Read & { ok: true }, right: Read & { ok: true }): boolean => left.kind === right.kind && left.alias === right.alias && JSON.stringify(left.value) === JSON.stringify(right.value);

/** Ids made from names, so that the same file gives the same ids again. */
export function modeImportIds(prefix: string): (name: string) => string {
  const taken = new Set<string>();
  return (name) => {
    const slug = name.toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") || "x";
    const plain = `${prefix}-${slug}`.slice(0, 120);
    let id = plain;
    for (let next = 2; taken.has(id); next++) id = `${plain}-${next}`;
    taken.add(id);
    return id;
  };
}

const stopped = (code: string, message: string): DtcgImportResult => ({ tokens: [], collections: [], warnings: [], errors: [{ code, message }] });

/** The object a token file holds, within the limit of its size. */
export function readTokenJson(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; code: string; message: string } {
  if (new TextEncoder().encode(text).length > TOKEN_IMPORT_LIMITS.bytes) return { ok: false, code: "TOO_LARGE", message: "the file is larger than 5 MB" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, code: "INVALID_FORMAT", message: "the file is not JSON" };
  }
  return isObject(value) ? { ok: true, value } : { ok: false, code: "INVALID_FORMAT", message: "a token file holds an object" };
}

export function importTokensStudio(text: string, options: TokensStudioOptions = {}): DtcgImportResult {
  const json = readTokenJson(text);
  if (!json.ok) return stopped(json.code, json.message);
  const root = json.value;

  const warnings: DtcgDiagnostic[] = [];
  const note = (path: string, found: Note) => warnings.push({ code: found.code, path, message: found.message });

  // The sets and their values.
  const metadata = isObject(root.$metadata) ? root.$metadata : {};
  const listed = Array.isArray(metadata.tokenSetOrder) ? metadata.tokenSetOrder.filter((name): name is string => typeof name === "string") : [];
  const present = Object.keys(root).filter((name) => !name.startsWith("$") && isObject(root[name]));
  const order = [...new Set([...listed.filter((name) => present.includes(name)), ...present])];
  const rawThemes = Array.isArray(root.$themes) ? root.$themes.filter(isObject) : [];
  if (order.length > TOKEN_IMPORT_LIMITS.sets || rawThemes.length > TOKEN_IMPORT_LIMITS.sets) return stopped("TOO_MANY", `at most ${TOKEN_IMPORT_LIMITS.sets} sets and themes are read`);
  let values = 0;
  let deep = false;
  const sets = new Map<string, Map<string, Entry>>();
  for (const set of order) {
    const found = new Map<string, Entry>();
    const walk = (group: Record<string, unknown>, path: string[], inherited: string | null): void => {
      const type = typeof group.$type === "string" ? group.$type : typeof group.type === "string" ? group.type : inherited;
      const dtcg = Object.prototype.hasOwnProperty.call(group, "$value");
      const plain = Object.prototype.hasOwnProperty.call(group, "value") && (typeof group.type === "string" || !isObject(group.value));
      if (path.length > 0 && (dtcg || plain)) {
        values += 1;
        const description = dtcg ? group.$description : group.description;
        found.set(path.join("."), {
          type,
          value: dtcg ? group.$value : group.value,
          set,
          ...(group.$extensions !== undefined ? { extensions: group.$extensions } : {}),
          ...(typeof description === "string" && tokenDescriptionError(description) === null ? { description } : {}),
        });
        return;
      }
      for (const [key, child] of Object.entries(group)) {
        if (key.startsWith("$") || !isObject(child)) continue;
        if (path.length >= TOKEN_IMPORT_LIMITS.depth) deep = true;
        else if (values <= TOKEN_IMPORT_LIMITS.values) walk(child, [...path, key], type);
      }
    };
    walk(root[set] as Record<string, unknown>, [], null);
    sets.set(set, found);
  }
  if (deep) return stopped("TOO_DEEP", `groups go deeper than ${TOKEN_IMPORT_LIMITS.depth} levels`);
  if (values > TOKEN_IMPORT_LIMITS.values) return stopped("TOO_MANY", `at most ${TOKEN_IMPORT_LIMITS.values} values are read`);

  // The themes, and which of them or of the sets are light and dark.
  const themes: Theme[] = rawThemes.map((theme, index) => {
    const selected = isObject(theme.selectedTokenSets) ? theme.selectedTokenSets : {};
    const sorted = (status: string) => order.filter((set) => selected[set] === status);
    return {
      name: typeof theme.name === "string" && theme.name.trim() ? theme.name.trim() : `Theme ${index + 1}`,
      group: typeof theme.group === "string" && theme.group.trim() ? theme.group.trim() : "Themes",
      enabled: sorted("enabled"),
      source: sorted("source"),
    };
  });
  const named = (name: string | undefined): string[] => {
    if (name === undefined) return [];
    const theme = themes.find((item) => item.name === name);
    if (theme) return theme.enabled;
    if (sets.has(name)) return [name];
    warnings.push({ code: "UNKNOWN_SET", message: `there is no set or theme '${name}'` });
    return [];
  };
  const light = named(options.light);
  const dark = named(options.dark);
  const axes = new Map<string, Theme[]>();
  for (const theme of themes) {
    if (theme.name === options.light || theme.name === options.dark) continue;
    axes.set(theme.group, [...(axes.get(theme.group) ?? []), theme]);
  }
  const switched = new Set([...axes.values()].flat().flatMap((theme) => theme.enabled));
  const appearance = new Set([...light, ...dark]);

  /** `over` laid on `base`, set by set in their order. */
  const laid = (base: View, over: readonly string[]): Map<string, Entry> => {
    const out = new Map(base);
    for (const set of order) if (over.includes(set)) for (const [path, entry] of sets.get(set)!) out.set(path, entry);
    return out;
  };
  const defaults = [...axes.values()].flatMap((group) => [...group[0]!.enabled, ...group[0]!.source]);
  const bySwitch = new Set([...axes.values()].flat().flatMap((theme) => [...theme.enabled, ...theme.source]));
  let base = laid(new Map(), order.filter((set) => (!bySwitch.has(set) || defaults.includes(set)) && !appearance.has(set)));
  if (axes.size === 0) {
    const seen = new Set<string>();
    for (const set of order.filter((name) => !appearance.has(name))) {
      for (const path of sets.get(set)!.keys()) {
        if (seen.has(path)) note(path, { code: "SET_OVERRIDES", message: `the value of the set '${set}' replaces an earlier one` });
        seen.add(path);
      }
    }
  }
  base = laid(base, light);
  // A value that only another theme, or only dark, has is also the value without them.
  const rest = [...[...axes.values()].flat().map((theme) => [...theme.enabled, ...theme.source]), dark];
  for (const over of rest) for (const [path, entry] of laid(new Map(), over)) if (!base.has(path)) base.set(path, entry);
  const darkView = laid(base, dark);

  // What each path becomes.
  interface Planned {
    path: string;
    entry: Entry;
    own: Read & { ok: true };
    axis: string | null;
    modes: Map<string, Read & { ok: true }>;
    dark: (Read & { ok: true }) | null;
  }
  const planned = new Map<string, Planned>();
  for (const [path, entry] of base) {
    const own = readEntry(base, path);
    if (!own.ok) {
      note(path, own.note);
      continue;
    }
    for (const found of own.notes) note(path, found);
    const out: Planned = { path, entry, own, axis: switched.has(entry.set) ? [...axes].find(([, group]) => group.some((theme) => theme.enabled.includes(entry.set)))![0] : null, modes: new Map(), dark: null };
    let differing: string | null = null;
    for (const [group, list] of axes) {
      const found = new Map<string, Read & { ok: true }>();
      for (const theme of list.slice(1)) {
        const read = readEntry(laid(base, [...theme.enabled, ...theme.source]), path);
        if (!read.ok) note(path, { code: read.note.code, message: `in '${theme.name}': ${read.note.message}` });
        else if (!same(own, read)) found.set(theme.name, read);
      }
      if (found.size === 0) continue;
      if (differing !== null) note(path, { code: "TWO_AXES", message: `it differs in '${differing}' and in '${group}'; the values of '${group}' are left out` });
      else {
        differing = group;
        out.axis = group;
        out.modes = found;
      }
    }
    if (dark.length > 0) {
      const read = readEntry(darkView, path);
      if (!read.ok) note(path, { code: read.note.code, message: `in dark: ${read.note.message}` });
      else if (!same(own, read)) out.dark = read;
    }
    planned.set(path, out);
  }

  // A reference to a value that was left out is broken too.
  for (let again = true; again; ) {
    again = false;
    for (const [path, item] of planned) {
      if (item.own.alias === null || planned.get(item.own.alias)?.own.kind === item.own.kind) continue;
      note(path, { code: "UNKNOWN_ALIAS", message: `'{${item.own.alias}}' leads to no value` });
      planned.delete(path);
      again = true;
    }
  }

  // Collections: a set that no theme switches on, then a group of themes.
  const collectionId = modeImportIds("col");
  const modeId = modeImportIds("mode");
  const tokenId = modeImportIds("tok");
  const used = [...planned.values()];
  const collections: TokenCollection[] = [];
  const ofSet = new Map<string, TokenCollection>();
  const ofAxis = new Map<string, { collection: TokenCollection; modes: Map<string, string> }>();
  for (const set of order) {
    if (!used.some((item) => item.axis === null && item.entry.set === set && !appearance.has(set))) continue;
    const collection = { id: { value: collectionId(set) }, name: set };
    ofSet.set(set, collection);
    collections.push(collection);
  }
  for (const [group, list] of axes) {
    if (!used.some((item) => item.axis === group)) continue;
    const modes = new Map<string, string>();
    for (const theme of list) if (!modes.has(theme.name)) modes.set(theme.name, modeId(theme.name));
    const collection: TokenCollection = {
      id: { value: collectionId(group) },
      name: ofSet.size > 0 && [...ofSet.values()].some((item) => item.name === group) ? `${group} modes` : group,
      modes: [...modes].map(([name, id]) => ({ id, name })),
    };
    ofAxis.set(group, { collection, modes });
    collections.push(collection);
  }

  const idOf = new Map(used.map((item) => [item.path, tokenId(item.path)]));
  const stored = (read: Read & { ok: true }): ModeValue => (read.alias === null ? { value: read.value } : { alias: idOf.get(read.alias)! });
  const reachable = (path: string, read: Read & { ok: true }): boolean => {
    if (read.alias === null || planned.get(read.alias)?.own.kind === read.kind) return true;
    note(path, { code: "UNKNOWN_ALIAS", message: `'{${read.alias}}' leads to no value` });
    return false;
  };
  const tokens: Token[] = used.map((item) => {
    const axis = item.axis === null ? undefined : ofAxis.get(item.axis);
    const collection = axis?.collection ?? (appearance.has(item.entry.set) ? undefined : ofSet.get(item.entry.set));
    const modeValues = Object.fromEntries(
      [...item.modes].filter(([, read]) => reachable(item.path, read)).map(([theme, read]) => [axis!.modes.get(theme)!, stored(read)]),
    );
    const themed: TokenModes | undefined = item.dark && reachable(item.path, item.dark) ? ({ dark: item.dark.alias === null ? item.dark.value : { alias: idOf.get(item.dark.alias)! } } as TokenModes) : undefined;
    return {
      id: { value: idOf.get(item.path)! },
      name: item.path,
      kind: { kind: item.own.kind },
      value: item.own.value,
      alias: item.own.alias === null ? null : { value: idOf.get(item.own.alias)! },
      ...(themed ? { modes: themed } : {}),
      ...(collection ? { collection: collection.id } : {}),
      ...(Object.keys(modeValues).length > 0 ? { mode_values: modeValues } : {}),
      ...(item.entry.description !== undefined ? { description: item.entry.description } : {}),
    };
  });

  const wrong =
    validateTokensAndBindings(tokens, [], []) ??
    validateTokenLibrary({ tokens, token_collections: collections }) ??
    validateModes({ tokens, token_collections: collections, manifest: { pages: [] } as unknown as Document["manifest"], components: [] });
  return { tokens, collections, warnings, errors: wrong ? [{ code: wrong.code, message: wrong.message }] : [] };
}
