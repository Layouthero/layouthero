// V5-F05 (0.3.2): the variables of a project as files for code: CSS custom properties, the same values typed, and
// the design-token JSON. The CSS uses the names of the exported pages and a readable name for each.
//
// `:root` holds light and the default modes. An element takes another mode with `data-lh-<collection>`; dark is
// chosen on the page with `data-lh-theme="dark"`. A rule declares again every variable that refers to one it
// changes, because `var()` is resolved where a property is declared.
import { exportTokensToDtcg, tokenResolver, type ArtworkTheme, type Document, type ModeMap, type TypedTokenValue } from "@layouthero/core";
import { codeName } from "./codeNames";
import { cssTokenValue } from "./html";
import { modeAxes, type ModeAxes } from "./modeCss";
import type { ExportDiagnostic } from "./types";
import { variableName } from "./variableCss";

export interface TokenFile {
  path: "tokens.css" | "tokens.ts" | "tokens.json";
  content: string;
}

/** The most combinations of modes written for one set of collections. */
const MOST_COMBINATIONS = 64;

type Value = string | number | boolean;

interface Declared {
  /** In CSS; null for a value CSS has no property for. */
  css: string | null;
  plain: Value;
}

/** One rule: the values of some variables for light or dark and the modes it names. */
interface Block {
  theme: ArtworkTheme;
  modes: ModeMap;
  values: Map<string, Declared>;
}

function declared(typed: TypedTokenValue): Declared | null {
  const css = cssTokenValue(typed);
  switch (typed.kind) {
    case "boolean":
      return { css: null, plain: typed.value };
    case "number":
    case "font_weight":
      return { css, plain: typed.value };
    case "text":
    case "font_family":
      return { css, plain: typed.value.trim() };
    case "shadow":
      return { css: css ?? "none", plain: css ?? "none" };
    case "typography":
      return null;
    default:
      return css === null ? null : { css, plain: css };
  }
}

/**
 * Every choice of modes for a set of collections. A variable of several collections also has a rule for each part
 * of them, in which the others keep their default mode: an element may name one collection only.
 */
function choices(axes: ModeAxes, collections: readonly string[]): ModeMap[] | null {
  let out: ModeMap[] = [{}];
  for (const id of collections) {
    const modes = [...axes.names.get(id)!.modes.keys()];
    const next = modes.flatMap((mode) => out.map((choice) => ({ ...choice, [id]: mode })));
    out = collections.length > 1 ? [...out, ...next] : next;
    if (collections.length > 1 && out.length - 1 > MOST_COMBINATIONS) return null;
  }
  return out.filter((choice) => Object.keys(choice).length > 0);
}

const same = (left: Declared | undefined, right: Declared | undefined): boolean => left?.plain === right?.plain;

export function exportTokenFiles(document: Document): { files: TokenFile[]; diagnostics: ExportDiagnostic[] } {
  const axes = modeAxes(document);
  const resolver = tokenResolver(document.tokens);
  const diagnostics: ExportDiagnostic[] = [];

  const taken = new Set<string>();
  const names = new Map(
    document.tokens.map((token) => {
      // `--lh-token-…` is the name of the pages; a readable name never takes it.
      const name = token.name.replace(/^[^a-zA-Z0-9]*lh[^a-zA-Z0-9]+token/i, "token");
      return [token.id.value, codeName(name, taken, "token")] as const;
    }),
  );

  const value = (tokenId: string, theme: ArtworkTheme, modes: ModeMap): Declared | null => {
    const token = resolver.get(tokenId)!;
    const found = resolver.resolve(token.id, theme, modes);
    return found.ok ? declared(found.value.typed) : null;
  };
  const block = (theme: ArtworkTheme, modes: ModeMap, ids: readonly string[]): Block => ({
    theme,
    modes,
    values: new Map(ids.flatMap((id) => {
      const found = value(id, theme, modes);
      return found ? [[id, found] as const] : [];
    })),
  });

  const ids = document.tokens.map((token) => token.id.value);
  const root = block("light", {}, ids);
  const left = ids.filter((id) => !root.values.has(id));
  if (left.length > 0) {
    diagnostics.push({
      ruleId: "TOKEN_NOT_WRITTEN",
      severity: "warning",
      message: `Left out of tokens.css and tokens.ts: ${left.map((id) => resolver.get(id)!.name).join(", ")}. tokens.json keeps them.`,
    });
  }
  const rootDark = block("dark", {}, ids);
  for (const [id, found] of rootDark.values) if (same(found, root.values.get(id))) rootDark.values.delete(id);

  const groups = new Map<string, { collections: readonly string[]; tokens: string[] }>();
  for (const id of ids) {
    const collections = axes.depends.get(id);
    if (!collections) continue;
    const key = collections.join(" ");
    const group = groups.get(key) ?? { collections, tokens: [] };
    group.tokens.push(id);
    groups.set(key, group);
  }

  // One block for each theme and choice, whichever groups it holds.
  const light = new Map<string, Block>();
  const dark = new Map<string, Block>();
  const add = (into: Map<string, Block>, found: Block) => {
    const key = JSON.stringify(Object.entries(found.modes).sort(([a], [b]) => (a < b ? -1 : 1)));
    const held = into.get(key);
    if (held) for (const [id, entry] of found.values) held.values.set(id, entry);
    else into.set(key, found);
  };
  let cut = false;
  for (const { collections, tokens } of groups.values()) {
    const all = choices(axes, collections);
    if (!all) {
      cut = true;
      continue;
    }
    const inLight = all.map((modes) => block("light", modes, tokens));
    const inDark = all.map((modes) => block("dark", modes, tokens));
    inLight.forEach((found) => add(light, found));
    const differs = inDark.some((found, at) => tokens.some((id) => !same(found.values.get(id), inLight[at]!.values.get(id))));
    if (differs) inDark.forEach((found) => add(dark, found));
  }
  if (cut) {
    diagnostics.push({
      ruleId: "TOKEN_MODE_COMBINATIONS",
      severity: "warning",
      message: `Not every combination of modes is written: a variable depends on collections with more than ${MOST_COMBINATIONS} combinations. It has its default value in tokens.css and tokens.ts.`,
    });
  }

  // A rule that names more collections is written after one that names fewer.
  const bySize = (blocks: Map<string, Block>): Block[] => [...blocks.values()].sort((a, b) => Object.keys(a.modes).length - Object.keys(b.modes).length);
  const variants = [...bySize(light), rootDark, ...bySize(dark)].filter((found) => found.values.size > 0);

  return {
    files: [
      { path: "tokens.css", content: css(axes, names, root, variants, cut) },
      { path: "tokens.ts", content: typescript(axes, names, root, variants) },
      { path: "tokens.json", content: `${JSON.stringify(exportTokensToDtcg(document).dtcg, null, 2)}\n` },
    ],
    diagnostics,
  };
}

const attribute = (axes: ModeAxes, id: string, mode: string): string => `[${axes.names.get(id)!.attribute}="${axes.names.get(id)!.modes.get(mode)!}"]`;

function selector(axes: ModeAxes, found: Block): string {
  const said = Object.entries(found.modes).map(([id, mode]) => attribute(axes, id, mode)).join("");
  if (found.theme === "light") return said;
  const darkPage = ':root[data-lh-theme="dark"]';
  return said ? `${darkPage} ${said},\n${darkPage}${said}` : darkPage;
}

function rule(names: ReadonlyMap<string, string>, at: string, values: Map<string, Declared>): string {
  const lines = [...values].flatMap(([id, found]) => {
    if (found.css === null) return [];
    const own = variableName({ value: id });
    return [`  ${own}: ${found.css};\n`, `  --${names.get(id)!}: var(${own});\n`];
  });
  return lines.length > 0 ? `${at} {\n${lines.join("")}}\n` : "";
}

function css(axes: ModeAxes, names: ReadonlyMap<string, string>, root: Block, variants: readonly Block[], cut: boolean): string {
  let out = "/* Variables made by LayoutHero.\n * :root holds light and the default modes.\n";
  if (variants.some((found) => found.theme === "dark")) out += ' * Dark: data-lh-theme="dark" on the html element.\n';
  for (const { attribute: name, modes } of axes.names.values()) out += ` * ${name}="${[...modes.values()].join(" | ")}"\n`;
  if (axes.names.size > 1) out += " * A variable of two collections follows both when both are said on the same element.\n";
  out += " */\n";
  if (cut) out += "/* Not every combination of modes is written: see the export notes. */\n";
  out += rule(names, ":root", root.values);
  for (const found of variants) out += rule(names, selector(axes, found), found.values);
  return out;
}

function typescript(axes: ModeAxes, names: ReadonlyMap<string, string>, root: Block, variants: readonly Block[]): string {
  const values = (found: Block) => Object.fromEntries([...found.values].map(([id, entry]) => [names.get(id)!, entry.plain]));
  const said = (modes: ModeMap) => Object.fromEntries(Object.entries(modes).map(([id, mode]) => [axes.names.get(id)!.attribute.slice("data-lh-".length), axes.names.get(id)!.modes.get(mode)!]));
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return [
    "// Variables made by LayoutHero. `tokens` holds light and the default modes.",
    `export const tokens = ${json(values(root))} as const;`,
    "",
    "export type TokenName = keyof typeof tokens;",
    "",
    "/** What light or dark and the named modes change. */",
    "export interface TokenVariant {",
    '  theme: "light" | "dark";',
    "  modes: Readonly<Record<string, string>>;",
    "  tokens: Partial<Record<TokenName, string | number | boolean>>;",
    "}",
    "",
    `export const variants: readonly TokenVariant[] = ${json(variants.map((found) => ({ theme: found.theme, modes: said(found.modes), tokens: values(found) })))};`,
    "",
  ].join("\n");
}
