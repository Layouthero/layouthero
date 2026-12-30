// E075: the reader of the HTML and CSS a person edits. Nothing is run, fetched or put into a page: it is a scan
// over the characters, once, that keeps where everything stands. The parsers of the import (`platform`) give no
// positions and fold the spaces of a text, so they cannot serve here.

/** The most one part may hold, in bytes of UTF-8. */
export const MAX_CODE_BYTES = 200 * 1024;
const MAX_DEPTH = 64;
const MAX_ELEMENTS = 20_000;
const MAX_DECLARATIONS = 50_000;

export interface Place {
  line: number;
  column: number;
}
export interface ParseError extends Place {
  code: "too_large" | "too_deep" | "too_many" | "html_tag" | "html_end" | "html_open" | "html_comment" | "html_forbidden" | "css_open" | "css_end" | "css_comment";
}
export interface MarkupElement extends Place {
  kind: "element";
  tag: string;
  attributes: { name: string; value: string }[];
  children: MarkupNode[];
}
export interface MarkupText extends Place {
  kind: "text";
  text: string;
}
export type MarkupNode = MarkupElement | MarkupText;

export interface StyleDeclaration extends Place {
  property: string;
  value: string;
}
export interface StyleRule extends Place {
  /** The `@media …` the rule stands in; null: none. */
  media: string | null;
  selector: string;
  declarations: StyleDeclaration[];
}
export interface BrokenDeclaration extends Place {
  selector: string;
  media: string | null;
}

/** Turns an index into a line and a column; the lines are counted once. */
function placer(text: string): (index: number) => Place {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return (index) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle]! <= index) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: index - starts[low]! + 1 };
  };
}

const tooLarge = (text: string): boolean => text.length > MAX_CODE_BYTES || new TextEncoder().encode(text).length > MAX_CODE_BYTES;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const decode = (text: string): string =>
  text.includes("&")
    ? text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/g, (all, name: string) => {
        if (name[0] !== "#") return ENTITIES[name]!;
        const code = name[1] === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      })
    : text;

export const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Elements that hold a program, a sheet or another page. Nothing here runs one; they are refused all the same. */
const FORBIDDEN = new Set(["script", "style", "iframe", "object", "template", "textarea", "title", "noscript"]);

const isSpace = (letter: string): boolean => letter === " " || letter === "\n" || letter === "\t" || letter === "\r" || letter === "\f";
const isLetter = (letter: string): boolean => (letter >= "a" && letter <= "z") || (letter >= "A" && letter <= "Z");
const endsName = (letter: string): boolean => isSpace(letter) || letter === ">" || letter === "/" || letter === "=" || letter === "<" || letter === '"' || letter === "'" || letter === "";

/** `trusted`: a text the export wrote, which may be larger and deeper than what a person may hand in. */
export function parseMarkup(text: string, trusted = false): { nodes: MarkupNode[]; error: ParseError | null } {
  if (!trusted && tooLarge(text)) return { nodes: [], error: { code: "too_large", line: 1, column: 1 } };
  const place = placer(text);
  const nodes: MarkupNode[] = [];
  const open: { element: MarkupElement; at: number }[] = [];
  const into = (): MarkupNode[] => open[open.length - 1]?.element.children ?? nodes;
  let count = 0;
  /** Words since the last element, in pieces: a comment does not end them. */
  let words: string[] = [];
  let wordsAt = 0;
  const flush = (): void => {
    if (words.length === 0) return;
    into().push({ kind: "text", text: decode(words.join("")), ...place(wordsAt) });
    words = [];
  };
  const say = (from: number, to: number): void => {
    if (to <= from) return;
    if (words.length === 0) wordsAt = from;
    words.push(text.slice(from, to));
  };
  const fail = (code: ParseError["code"], at: number) => ({ nodes, error: { code, ...place(at) } });
  let index = 0;
  while (index < text.length) {
    let tag = text.indexOf("<", index);
    // A `<` that no name, slash or mark follows is a letter of the text.
    while (tag >= 0 && !(isLetter(text[tag + 1] ?? "") || "/!?".includes(text[tag + 1] ?? " "))) tag = text.indexOf("<", tag + 1);
    if (tag < 0) {
      say(index, text.length);
      break;
    }
    say(index, tag);
    if (text.startsWith("<!--", tag)) {
      const end = text.indexOf("-->", tag + 4);
      if (end < 0) return fail("html_comment", tag);
      index = end + 3;
      continue;
    }
    if (text[tag + 1] === "!" || text[tag + 1] === "?") return fail("html_forbidden", tag);
    const closing = text[tag + 1] === "/";
    let at = tag + (closing ? 2 : 1);
    const nameStart = at;
    while (!endsName(text[at] ?? "")) at += 1;
    const name = text.slice(nameStart, at).toLowerCase();
    if (closing) {
      while (isSpace(text[at] ?? "")) at += 1;
      if (text[at] !== ">") return fail("html_tag", tag);
      flush();
      if (open[open.length - 1]?.element.tag !== name) return fail("html_end", tag);
      open.pop();
      index = at + 1;
      continue;
    }
    if (name === "") return fail("html_tag", tag);
    if (FORBIDDEN.has(name)) return fail("html_forbidden", tag);
    const attributes: MarkupElement["attributes"] = [];
    let selfClosed = false;
    for (;;) {
      while (isSpace(text[at] ?? "")) at += 1;
      if (text[at] === ">") break;
      if (text[at] === "/" && text[at + 1] === ">") {
        selfClosed = true;
        at += 1;
        break;
      }
      const from = at;
      while (!endsName(text[at] ?? "")) at += 1;
      if (at === from) return fail("html_tag", tag);
      const attribute = text.slice(from, at).toLowerCase();
      while (isSpace(text[at] ?? "")) at += 1;
      let value = "";
      if (text[at] === "=") {
        at += 1;
        while (isSpace(text[at] ?? "")) at += 1;
        const quote = text[at];
        if (quote === '"' || quote === "'") {
          const end = text.indexOf(quote, at + 1);
          if (end < 0) return fail("html_tag", tag);
          value = text.slice(at + 1, end);
          at = end + 1;
        } else {
          const start = at;
          while (at < text.length && !isSpace(text[at]!) && text[at] !== ">" && text[at] !== "<") at += 1;
          value = text.slice(start, at);
        }
      }
      if (attributes.length >= 64) return fail("too_many", tag);
      attributes.push({ name: attribute, value: decode(value) });
    }
    flush();
    if (++count > MAX_ELEMENTS && !trusted) return fail("too_many", tag);
    const element: MarkupElement = { kind: "element", tag: name, attributes, children: [], ...place(tag) };
    into().push(element);
    if (!selfClosed && !VOID_TAGS.has(name)) {
      if (open.length >= MAX_DEPTH && !trusted) return fail("too_deep", tag);
      open.push({ element, at: tag });
    }
    index = at + 1;
  }
  flush();
  const left = open[open.length - 1];
  return left ? fail("html_open", left.at) : { nodes, error: null };
}

/** `css` with its comments turned into spaces, so that every place stays where it was; null: one is left open. */
function withoutComments(css: string): { text: string; openAt: number | null } {
  const pieces: string[] = [];
  let from = 0;
  let quote = "";
  for (let at = 0; at < css.length; at += 1) {
    const letter = css[at]!;
    if (quote) {
      if (letter === "\\") at += 1;
      else if (letter === quote || letter === "\n") quote = "";
    } else if (letter === '"' || letter === "'") quote = letter;
    else if (letter === "/" && css[at + 1] === "*") {
      const end = css.indexOf("*/", at + 2);
      if (end < 0) return { text: css, openAt: at };
      pieces.push(css.slice(from, at), css.slice(at, end + 2).replace(/[^\n]/g, " "));
      from = end + 2;
      at = end + 1;
    }
  }
  pieces.push(css.slice(from));
  return { text: pieces.join(""), openAt: null };
}

export function parseStyles(css: string, trusted = false): { rules: StyleRule[]; broken: BrokenDeclaration[]; error: ParseError | null } {
  const rules: StyleRule[] = [];
  const broken: BrokenDeclaration[] = [];
  if (!trusted && tooLarge(css)) return { rules, broken, error: { code: "too_large", line: 1, column: 1 } };
  const place = placer(css);
  const fail = (code: ParseError["code"], at: number) => ({ rules, broken, error: { code, ...place(at) } });
  const { text, openAt } = withoutComments(css);
  if (openAt !== null) return fail("css_comment", openAt);

  /** The next `{`, `}` or `;` that no string and no bracket holds; the length when there is none. */
  const stop = (from: number): number => {
    let quote = "";
    let brackets = 0;
    for (let at = from; at < text.length; at += 1) {
      const letter = text[at]!;
      if (quote) {
        if (letter === "\\") at += 1;
        else if (letter === quote || letter === "\n") quote = "";
      } else if (letter === '"' || letter === "'") quote = letter;
      else if (letter === "(") brackets += 1;
      else if (letter === ")") brackets -= 1;
      else if (letter === "{" || letter === "}" || (letter === ";" && brackets <= 0)) return at;
    }
    return text.length;
  };
  const skip = (from: number): number => {
    let at = from;
    while (at < text.length && isSpace(text[at]!)) at += 1;
    return at;
  };

  let count = 0;
  const medias: { name: string; at: number }[] = [];
  let index = skip(0);
  while (index < text.length) {
    if (text[index] === "}") {
      if (!medias.pop()) return fail("css_end", index);
      index = skip(index + 1);
      continue;
    }
    const end = stop(index);
    const prelude = text.slice(index, end).trim();
    if (end >= text.length) return fail("css_open", index);
    if (text[end] !== "{") {
      // `@import …;` and words outside a rule. Kept as a rule without declarations, so that it is seen.
      if (++count > MAX_DECLARATIONS && !trusted) return fail("too_many", index);
      rules.push({ media: medias[medias.length - 1]?.name ?? null, selector: prelude, declarations: [], ...place(index) });
      index = skip(text[end] === ";" ? end + 1 : end);
      continue;
    }
    if (prelude.startsWith("@") && !prelude.startsWith("@font-face")) {
      if (medias.length >= 4) return fail("too_deep", index);
      medias.push({ name: prelude.replace(/\s+/g, " "), at: index });
      index = skip(end + 1);
      continue;
    }
    const rule: StyleRule = { media: medias[medias.length - 1]?.name ?? null, selector: prelude.replace(/\s+/g, " "), declarations: [], ...place(index) };
    rules.push(rule);
    let at = skip(end + 1);
    for (;;) {
      if (at >= text.length) return fail("css_open", index);
      if (text[at] === "}") break;
      const last = stop(at);
      if (text[last] === "{") return fail("css_open", index);
      const line = text.slice(at, last);
      const colon = line.indexOf(":");
      const property = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (++count > MAX_DECLARATIONS && !trusted) return fail("too_many", at);
      if (colon > 0 && /^-{0,2}[a-z][a-z0-9-]*$/.test(property) && value !== "") rule.declarations.push({ property, value, ...place(at) });
      else if (line.trim() !== "") broken.push({ selector: rule.selector, media: rule.media, ...place(at) });
      at = skip(text[last] === ";" ? last + 1 : last);
    }
    index = skip(at + 1);
  }
  const left = medias[medias.length - 1];
  return left ? fail("css_open", left.at) : { rules, broken, error: null };
}
