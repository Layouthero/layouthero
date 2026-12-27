/**
 * A stand-in for the Tailwind CSS v4 compiler, for the classes the LayoutHero export writes. The real
 * compiler is not a dependency of this repository. This file follows Tailwind's documentation and shares
 * nothing with packages/export/src/tailwind.ts; an unknown class or directive throws, so the export cannot
 * drift away from what is written here. It does not prove how the real compiler behaves.
 */
const STATIC: Record<string, string> = {
  "box-border": "box-sizing: border-box",
  absolute: "position: absolute",
  relative: "position: relative",
  block: "display: block",
  flex: "display: flex",
  grid: "display: grid",
  hidden: "display: none",
  "flex-row": "flex-direction: row",
  "flex-col": "flex-direction: column",
  "flex-wrap": "flex-wrap: wrap",
  "overflow-hidden": "overflow: hidden",
  "whitespace-pre-wrap": "white-space: pre-wrap",
  "text-start": "text-align: start",
  "text-left": "text-align: left",
  "text-center": "text-align: center",
  "text-right": "text-align: right",
  "items-start": "align-items: flex-start",
  "justify-start": "justify-content: flex-start",
  "justify-between": "justify-content: space-between",
  "self-stretch": "align-self: stretch",
  "bg-transparent": "background-color: transparent",
  "text-transparent": "color: transparent",
  "m-0": "margin: calc(var(--spacing) * 0)",
  "p-0": "padding: calc(var(--spacing) * 0)",
};
const FUNCTIONAL: Record<string, string> = {
  w: "width", h: "height", "min-w": "min-width", "min-h": "min-height", "max-w": "max-width", "max-h": "max-height",
  left: "left", right: "right", top: "top", bottom: "bottom",
  gap: "gap", "gap-x": "column-gap", "gap-y": "row-gap",
  m: "margin", mt: "margin-top", mr: "margin-right", mb: "margin-bottom", ml: "margin-left",
  p: "padding", pt: "padding-top", pr: "padding-right", pb: "padding-bottom", pl: "padding-left",
  bg: "background-color", leading: "line-height", tracking: "letter-spacing", rounded: "border-radius", "grid-cols": "grid-template-columns", flex: "flex",
};
/** Theme namespaces a named value of a utility is looked up in. */
const NAMESPACE: Record<string, string> = { bg: "color", text: "color", gap: "spacing", p: "spacing", font: "font" };
/** Not Tailwind's: the export's own class names. */
const OWN = /^lh(-|__)/;

const decode = (value: string) => value.replaceAll("_", " ");

function declaration(name: string, theme: ReadonlySet<string>): string {
  if (STATIC[name]) return STATIC[name];
  const property = /^\[([a-z-]+):([^\s"'[\]]+)\]$/.exec(name);
  if (property) return `${property[1]}: ${decode(property[2]!)}`;
  const bracket = /^([a-z-]+)-\[([^\s"'[\]]+)\]$/.exec(name);
  if (bracket) {
    const [, utility, raw] = bracket;
    // `text-[...]` is a size or a colour by the type of its value.
    const target = utility === "text" ? (/^[\d.]+(px|rem|em|%)$/.test(raw!) ? "font-size" : /^rgba?\(/.test(raw!) ? "color" : undefined) : FUNCTIONAL[utility!];
    if (target) return `${target}: ${decode(raw!)}`;
  }
  const named = /^(bg|text|gap|p|font)-(.+)$/.exec(name);
  if (named) {
    const variable = `--${NAMESPACE[named[1]!]}-${named[2]}`;
    const target = named[1] === "text" ? "color" : named[1] === "font" ? "font-family" : FUNCTIONAL[named[1]!]!;
    if (theme.has(variable)) return `${target}: var(${variable})`;
  }
  throw new Error(`not a documented Tailwind class: ${name}`);
}

/** The style sheet Tailwind would build from the exported `tailwind.css` and `index.html`. */
export function compileTailwind(styles: string, html: string): string {
  const theme = new Set<string>();
  const variables: string[] = ["--spacing: 0.25rem;"];
  let css = styles.replace(/@theme static \{\n([\s\S]*?)\n\}/g, (_all, body: string) => {
    for (const line of body.split("\n")) {
      theme.add(/^\s*(--[a-z0-9-]+):/.exec(line)![1]!);
      variables.push(line.trim());
    }
    return "";
  });
  const classes = new Set([...html.matchAll(/ class="([^"]*)"/g)].flatMap((match) => match[1]!.split(" ")).filter((name) => name && !OWN.test(name)));
  // Tailwind orders utilities itself. Sorting by name is an order the export did not choose, so overlaps would show.
  const utilities = [...classes].sort().map((name) => `.${name.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)} { ${declaration(name, theme)}; }`);
  css = css
    .replace('@import "tailwindcss/theme.css" layer(theme);', () => `@layer theme { :root { ${variables.join(" ")} } }`)
    .replace('@import "tailwindcss/utilities.css" layer(utilities);', () => `@layer utilities {\n${utilities.join("\n")}\n}`)
    .replace(/^@source "\.\/[a-z0-9-]+\.html";$/gm, "");
  if (/@(import|source|theme|utility|apply|config|plugin)\b/.test(css)) throw new Error("a Tailwind directive this stand-in does not know");
  return css;
}
