// Tailwind CSS v4 export (X.07). The page, the declarations of every layer and the findings are those of
// the HTML export (`htmlParts`); only the way a declaration is written differs: a utility class, an
// arbitrary property, or - when a class cannot hold the value - a plain rule in the style sheet.
//
// Tailwind orders its utilities itself, not by their order in the class attribute, so the declarations of
// one layer must not overlap. `withoutOverlaps` removes what a later declaration replaces.
import { effectiveArtworkTheme, resolveToken, type Document } from "@layouthero/core";
import { iconNoticeFiles } from "./iconNotice";
import { cssClassName, htmlPage, htmlParts, resolveTokenValue, type NodeCssLine, type NodeRuleWriter } from "./html";
import { exportPages } from "./pages";
import { EMPTY_PREPARED_SITE, pageHead, siteDocumentFiles, unpreparedSiteNotes } from "./siteSharing";
import { rulesCss } from "./stateRules";
import { stateUtilities } from "./stateUtilities";
import type { ExportDiagnostic, ExportOptions, ExportResult } from "./types";

/** The Tailwind release the generated project asks for. LayoutHero itself does not contain Tailwind. */
export const TAILWIND_VERSION = "4.1.13";

const SIDES = ["top", "right", "bottom", "left"] as const;
/** Shorthands the exporter writes together with their longhands. */
const LONGHANDS: Record<string, readonly string[]> = {
  margin: SIDES.map((side) => `margin-${side}`),
  padding: SIDES.map((side) => `padding-${side}`),
  gap: ["row-gap", "column-gap"],
};

const KEYWORDS: Record<string, string> = {
  "box-sizing:border-box": "box-border",
  "position:absolute": "absolute",
  "position:relative": "relative",
  "display:block": "block",
  "display:flex": "flex",
  "display:grid": "grid",
  "display:none": "hidden",
  "visibility:hidden": "invisible",
  "flex-direction:row": "flex-row",
  "flex-direction:column": "flex-col",
  "flex-wrap:wrap": "flex-wrap",
  "overflow:hidden": "overflow-hidden",
  "white-space:pre-wrap": "whitespace-pre-wrap",
  "white-space:pre-line": "whitespace-pre-line",
  "text-align:start": "text-start",
  "text-align:left": "text-left",
  "text-align:center": "text-center",
  "text-align:right": "text-right",
  "align-items:flex-start": "items-start",
  "justify-content:flex-start": "justify-start",
  "justify-content:space-between": "justify-between",
  "align-self:stretch": "self-stretch",
  "background-color:transparent": "bg-transparent",
  "color:transparent": "text-transparent",
  "margin:0": "m-0",
  "padding:0": "p-0",
};

/** Properties with a utility that takes any value in brackets. */
const BRACKETS: Record<string, string> = {
  width: "w",
  height: "h",
  "min-width": "min-w",
  "min-height": "min-h",
  "max-width": "max-w",
  "max-height": "max-h",
  left: "left",
  right: "right",
  top: "top",
  bottom: "bottom",
  gap: "gap",
  "column-gap": "gap-x",
  "row-gap": "gap-y",
  "margin-top": "mt",
  "margin-right": "mr",
  "margin-bottom": "mb",
  "margin-left": "ml",
  "padding-top": "pt",
  "padding-right": "pr",
  "padding-bottom": "pb",
  "padding-left": "pl",
  padding: "p",
  "background-color": "bg",
  color: "text",
  "font-size": "text",
  "line-height": "leading",
  "letter-spacing": "tracking",
  "border-radius": "rounded",
  "grid-template-columns": "grid-cols",
  "grid-template-rows": "grid-rows",
  "grid-auto-rows": "auto-rows",
  flex: "flex",
};

/** Tailwind reads classes out of the file as text, so a quote, a bracket or an escape inside one is not safe. */
const CLASS_VALUE = /^[A-Za-z0-9#%(),./:+\- ]+$/;

function balanced(value: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

function sideValues(value: string): string[] {
  const parts = value.split(" ");
  const [top, right = top, bottom = top, left = right] = parts;
  return [top!, right!, bottom!, left!];
}

/** The winning declarations of one rule, written so that no two of them set the same thing. */
export function withoutOverlaps(lines: readonly NodeCssLine[]): NodeCssLine[] {
  const out = new Map<string, NodeCssLine>();
  for (const line of lines) {
    for (const longhand of LONGHANDS[line.property] ?? []) out.delete(longhand);
    for (const [shorthand, longhands] of Object.entries(LONGHANDS)) {
      const whole = out.get(shorthand);
      if (!whole || !longhands.includes(line.property)) continue;
      out.delete(shorthand);
      const values = shorthand === "gap" ? [whole.value, whole.value] : sideValues(whole.value);
      longhands.forEach((property, index) => out.set(property, { ...whole, property, value: values[index]! }));
    }
    out.delete(line.property);
    out.set(line.property, line);
  }
  return [...out.values()];
}

/** The class for one declaration, or null when no class can hold the value. `arbitrary` marks a value without a utility. */
function utility(property: string, value: string): { name: string; arbitrary: boolean } | null {
  const keyword = KEYWORDS[`${property}:${value}`];
  if (keyword) return { name: keyword, arbitrary: false };
  if (!CLASS_VALUE.test(value) || !balanced(value)) return null;
  const text = value.replace(/, /g, ",").replaceAll(" ", "_");
  const prefix = BRACKETS[property];
  return prefix ? { name: `${prefix}-[${text}]`, arbitrary: false } : { name: `[${property}:${text}]`, arbitrary: true };
}

const TOKEN_PREFIX: Record<string, string> = { "background-color": "bg", color: "text", gap: "gap", padding: "p" };
const THEME_NAMESPACE: Record<string, string> = { color: "color", spacing: "spacing", radius: "radius" };

interface Theme {
  css: string;
  /** Token id -> its name in the theme. Every name starts with `lh-`, so it never meets a name of Tailwind's own. */
  names: Map<string, string>;
  diagnostics: ExportDiagnostic[];
}

function themeOf(document: Document): Theme {
  const names = new Map<string, string>();
  const diagnostics: ExportDiagnostic[] = [];
  const taken = new Set<string>();
  const values = new Map<string, string>();
  for (const token of document.tokens) {
    const id = token.id.value;
    const value = THEME_NAMESPACE[token.kind.kind] ? resolveTokenValue(document, token.id) : null;
    if (value === null || !CLASS_VALUE.test(value)) {
      diagnostics.push({
        ruleId: "TAILWIND_TOKEN_NOT_MAPPED",
        severity: "warning",
        message: `Token "${token.name}" (${token.kind.kind}) has no value the Tailwind theme can hold; layers that use it carry the value itself.`,
        suggestion: "Add it to the @theme block in tailwind.css by hand if you need its name.",
      });
      continue;
    }
    const base = `lh-${token.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "token"}`;
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base}-${n}`;
    taken.add(name);
    names.set(id, name);
    values.set(id, value);
  }
  const theme = effectiveArtworkTheme(document);
  const lines = document.tokens.flatMap((token) => {
    const name = names.get(token.id.value);
    if (!name) return [];
    const variable = (tokenName: string) => `--${THEME_NAMESPACE[token.kind.kind]}-${tokenName}`;
    // An alias stays an alias as long as the theme did not give it a value of its own.
    const target = token.alias && document.tokens.find((other) => other.id.value === token.alias!.value);
    const linked =
      target && target.kind.kind === token.kind.kind && names.has(target.id.value) &&
      resolveToken(document.tokens, token.id, theme).ok && values.get(target.id.value) === values.get(token.id.value);
    return [`  ${variable(name)}: ${linked ? `var(${variable(names.get(target.id.value)!)})` : values.get(token.id.value)!};`];
  });
  return { css: lines.length > 0 ? `@theme static {\n${lines.join("\n")}\n}\n` : "", names, diagnostics };
}

export function exportTailwind(source: Document, options: Omit<ExportOptions, "format"> = {}): ExportResult {
  const theme = themeOf(source);
  const fonts = new Map<string, string>();
  const arbitrary = new Map<string, { example: string; layers: Set<string> }>();

  const states = stateUtilities();
  const fontName = (value: string): string => {
    const name = fonts.get(value) ?? `lh-font-${fonts.size + 1}`;
    fonts.set(value, name);
    return name;
  };
  const note = (property: string, found: { name: string; arbitrary: boolean }, layer: string) => {
    if (!found.arbitrary) return;
    const entry = arbitrary.get(property) ?? { example: found.name, layers: new Set<string>() };
    entry.layers.add(layer);
    arbitrary.set(property, entry);
  };

  const writeRule: NodeRuleWriter = (node, lines, diags, context) => {
    const className = cssClassName(node);
    const classes: string[] = [];
    const plain: NodeCssLine[] = [];
    // Only what the theme holds has a class; other variables are written as their values.
    const usable = lines.map((line): NodeCssLine =>
      line.plain !== undefined && line.tokenId !== undefined ? { property: line.property, value: line.plain, source: "layer" } : line);
    for (const line of withoutOverlaps(usable)) {
      const { property, value } = line;
      const token = line.tokenId === undefined ? undefined : theme.names.get(line.tokenId);
      if (token) {
        classes.push(`${TOKEN_PREFIX[property]!}-${token}`);
        continue;
      }
      if (property === "font-family") {
        // Font names need quotes, which a class cannot hold: they live in the theme.
        classes.push(`font-${fontName(value)}`);
        continue;
      }
      const found = line.source === "token" ? null : utility(property, value);
      if (!found) {
        plain.push(line);
        continue;
      }
      classes.push(found.name);
      note(property, found, node.id.value);
    }
    classes.push(
      ...states.classes(node.id.value, new Set(plain.map((line) => line.property)), context, (property, value) => {
        // `revert` takes back what a class of another look set: no utility says it for every property.
        const found = value === "revert" ? { name: `[${property}:revert]`, arbitrary: true } : property === "font-family" ? { name: `font-${fontName(value)}`, arbitrary: false } : utility(property, value);
        if (found) note(property, found, node.id.value);
        return found?.name ?? null;
      }),
    );
    if (plain.length > 0) {
      diags.push({
        ruleId: "TAILWIND_VALUE_IN_CSS",
        severity: "info",
        nodeId: node.id,
        message: `A class cannot hold the value of ${plain.map((line) => line.property).join(", ")}; it is written as the rule .${className} in tailwind.css.`,
      });
    }
    return {
      // The class of the layer stays: its media rules and its plain rule use it.
      classes: [className, ...classes].join(" "),
      css: plain.length === 0 ? "" : [`.${className} {`, ...plain.map((line) => `  ${line.property}: ${line.value};`), "}"].join("\n"),
    };
  };

  const prepared = options.site ?? EMPTY_PREPARED_SITE;
  const parts = htmlParts(source, { ...options, format: "tailwind" }, writeRule);
  const { document } = parts;
  const pages = exportPages(source);
  const siteDocs = siteDocumentFiles(
    source,
    pages.map((page, index) => ({ id: source.manifest.pages[index]?.id.value ?? page.document.manifest.pages[0]!.id.value, slug: page.slug, page: source.manifest.pages[index] ?? page.document.manifest.pages[0]! })),
    pages.map((page, index) => ({ path: `${page.slug}.html`, pageName: (source.manifest.pages[index] ?? page.document.manifest.pages[0]!).name })),
  );
  // The rules of the looks that are no classes come last, as in the HTML export.
  const stateCss = parts.lookCss + rulesCss(states.left(parts.stateRules), parts.stateWords);
  // Tokens a layer uses although the theme cannot hold them keep the variable of the HTML export.
  const unmapped = `${parts.nodeCss}${stateCss}`.includes("var(--lh-token-") ? parts.tokenCss : "";
  const fontTheme = fonts.size > 0 ? `@theme static {\n${[...fonts].map(([value, name]) => `  --font-${name}: ${value};`).join("\n")}\n}\n` : "";
  // The variables of the theme take the values of a mode under the same attributes as those of the other export.
  const themeModes = parts.modeCss((id, choice) => {
    const name = theme.names.get(id);
    const token = document.tokens.find((item) => item.id.value === id);
    const value = name && token ? resolveTokenValue(document, token.id, choice) : null;
    return value && CLASS_VALUE.test(value) ? `  --${THEME_NAMESPACE[token!.kind.kind]}-${name}: ${value};\n` : null;
  });
  const diagnostics: ExportDiagnostic[] = [...parts.diagnostics, ...theme.diagnostics, ...prepared.diagnostics, ...siteDocs.diagnostics, ...(options.site === undefined ? unpreparedSiteNotes(source) : [])];
  for (const [property, { example, layers }] of arbitrary) {
    diagnostics.push({
      ruleId: "TAILWIND_ARBITRARY_PROPERTY",
      severity: "info",
      message: `Tailwind has no utility for this use of ${property}; it is written as an arbitrary property, for example ${example} (${layers.size} ${layers.size === 1 ? "layer" : "layers"}).`,
    });
  }
  if (parts.responsiveCss) {
    diagnostics.push({
      ruleId: "TAILWIND_WIDTH_RANGES_IN_CSS",
      severity: "info",
      message: "Values per width are written as media rules in tailwind.css, not as classes.",
    });
  }

  const styles = [
    // Without Tailwind's reset (preflight): the page brings its own, and the reset would restyle links and buttons.
    "@layer theme, base, components, utilities;",
    '@import "tailwindcss/theme.css" layer(theme);',
    '@import "tailwindcss/utilities.css" layer(utilities);',
    ...pages.map((page) => `@source "./${page.slug}.html";`),
    "",
    parts.fontCss + theme.css + fontTheme + themeModes,
    `@layer base {\n${parts.boxCss.trimEnd()}\n}`,
    "",
    "/* Outside the layers, so these win over the classes. */",
    unmapped + parts.nodeCss + parts.responsiveCss + stateCss,
  ].join("\n");

  const { document_id, revision } = document.manifest;
  const pkg = {
    name: "layouthero-tailwind-export",
    private: true,
    version: "0.0.0",
    scripts: { build: "tailwindcss -i ./tailwind.css -o ./styles.css", dev: "tailwindcss -i ./tailwind.css -o ./styles.css --watch" },
    devDependencies: { "@tailwindcss/cli": TAILWIND_VERSION, tailwindcss: TAILWIND_VERSION },
  };
  return {
    format: "tailwind",
    revision,
    documentId: document_id,
    files: [
      { path: "MAPPING.md", content: mapping(diagnostics) },
      { path: "README.md", content: README(revision, pages, parts.fontCss !== "") },
      ...pages.map((page, index) => {
        const sourcePage = source.manifest.pages[index] ?? page.document.manifest.pages[0]!;
        const head = pageHead(source, sourcePage, page.slug, page.title, prepared);
        return { path: `${page.slug}.html`, content: htmlPage({ title: head.title, lang: page.lang, meta: head.meta }, ['<link rel="stylesheet" href="styles.css">'], parts.bodies[index] ?? "") };
      }),
      ...siteDocs.files,
      { path: "package.json", content: `${JSON.stringify(pkg, null, 2)}\n` },
      { path: "tailwind.css", content: styles },
      ...iconNoticeFiles(source),
    ],
    ...(() => { const siteFiles = [...prepared.files, ...siteDocs.customFiles]; return siteFiles.length > 0 ? { siteFiles } : {}; })(),
    diagnostics,
    provenance: parts.provenance,
    supported: !diagnostics.some((d) => d.severity === "error"),
    generatedAt: new Date().toISOString(),
  };
}

/** What did not become an ordinary class, for the person who takes the project over. */
function mapping(diagnostics: readonly ExportDiagnostic[]): string {
  const own = diagnostics.filter((d) => d.ruleId.startsWith("TAILWIND_"));
  // Layer and token names are document text: on one line, as code.
  const text = (value: string) => value.replace(/\s+/g, " ").replaceAll("`", "'");
  return [
    "# Values without an ordinary Tailwind class",
    "",
    ...(own.length === 0 ? ["None."] : own.map((d) => `- ${d.severity === "warning" ? "**Warning.** " : ""}\`${d.ruleId}\`: ${text(d.message)}`)),
    "",
  ].join("\n");
}

const README = (revision: number, pages: ReadonlyArray<{ slug: string; title: string }>, fonts: boolean): string =>
  [
    "# Tailwind CSS export from LayoutHero",
    "",
    "`index.html` carries utility classes; `tailwind.css` holds the theme with the design tokens and the few",
    "values a class cannot hold. The page has no styles until `styles.css` is built:",
    "",
    "```sh",
    "npm install",
    "npm run build      # writes styles.css next to index.html",
    "```",
    "",
    ...(pages.length === 1 ? [] : ["Each page of the design has its own HTML file; they share `styles.css`:", "", ...pages.map((page) => `- \`${page.slug}.html\`: ${page.title.replace(/\s+/g, " ")}`), ""]),
    "`MAPPING.md` lists every value that did not become an ordinary class.",
    `Made for Tailwind CSS ${TAILWIND_VERSION}. Tailwind is a separate project under its own license and is not part of this export.`,
    "Tailwind's reset (preflight) is left out on purpose; adding it changes links and buttons.",
    `Images are referenced as \`assets/...\`; ${fonts ? "the fonts are in `fonts/`" : "the fonts are named, not included"}.`,
    "",
    `Source: document revision ${revision}.`,
    "",
  ].join("\n");
