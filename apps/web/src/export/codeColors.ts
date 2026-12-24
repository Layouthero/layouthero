// The colours of the code view. A reader for the code this app writes (HTML with its styles, CSS, React in TypeScript),
// not a parser: what it does not know stays plain, and the text it gives back is always the text it got.
import type { ExportFileEntry } from "./exportBundle.ts";

export type CodeColor = "tag" | "name" | "string" | "number" | "word" | "comment";

export interface CodePart {
  text: string;
  color?: CodeColor;
}

/** A file longer than this is shown plain: every colour is an element of the page. */
export const COLORED_LINES_MAX = 3000;

type Rule = readonly [RegExp, CodeColor | undefined];

const CSS: readonly Rule[] = [
  [/\/\*[\s\S]*?(?:\*\/|$)/y, "comment"],
  [/"[^"\n]*"|'[^'\n]*'/y, "string"],
  [/@[\w-]+|![a-z]+/y, "word"],
  [/--[\w-]+/y, "name"],
  [/[a-z-]+(?=\s*: )/y, "name"],
  [/#[0-9a-fA-F]{3,8}\b(?![\w-])/y, "number"],
  [/[.#:]+[a-zA-Z_][\w-]*/y, "tag"],
  [/-?(?:\d+\.?\d*|\.\d+)(?:%|[a-z]+)?/y, "number"],
  [/[\w-]+/y, undefined],
];

const TSX: readonly Rule[] = [
  [/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*/y, "comment"],
  [/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/y, "string"],
  [/<\/?[A-Za-z][\w.]*|\/>/y, "tag"],
  [/(?:import|from|export|default|const|let|function|return|type|interface|extends|as|if|else|new|null|undefined|true|false|void)\b/y, "word"],
  [/[A-Za-z_$][\w$-]*(?==["{])/y, "name"],
  [/[A-Za-z_$][\w$]*/y, undefined],
  [/\d+(?:\.\d+)?/y, "number"],
];

const HTML_TEXT: readonly Rule[] = [
  [/<!--[\s\S]*?(?:-->|$)/y, "comment"],
  [/<!?\/?[A-Za-z][\w-]*/y, "tag"],
  [/[^<]+/y, undefined],
];

const HTML_TAG: readonly Rule[] = [
  [/"[^"]*"|'[^']*'/y, "string"],
  [/\/?>/y, "tag"],
  [/[A-Za-z_:@][\w:.-]*/y, "name"],
];

function read(text: string, kind: ExportFileEntry["kind"]): CodePart[] {
  const parts: CodePart[] = [];
  const add = (piece: string, color?: CodeColor) => {
    const last = parts.at(-1);
    if (last && last.color === color) last.text += piece;
    else parts.push(color ? { text: piece, color } : { text: piece });
  };
  const html = kind === "html";
  let rules = html ? HTML_TEXT : kind === "css" ? CSS : TSX;
  let opened = "";
  let at = 0;
  next: while (at < text.length) {
    if (html && rules === CSS && text.startsWith("</", at)) rules = HTML_TEXT;
    for (const [pattern, color] of rules) {
      pattern.lastIndex = at;
      const found = pattern.exec(text)?.[0];
      if (!found) continue;
      add(found, color);
      at += found.length;
      if (rules === HTML_TEXT && color === "tag") [rules, opened] = [HTML_TAG, found.toLowerCase()];
      else if (rules === HTML_TAG && color === "tag") rules = opened === "<style" ? CSS : HTML_TEXT;
      continue next;
    }
    add(text[at]!);
    at += 1;
  }
  return parts;
}

/** The text as lines, each made of parts with the colour they have. */
export function colorLines(text: string, kind: ExportFileEntry["kind"]): CodePart[][] {
  const lines: CodePart[][] = [[]];
  for (const part of read(text, kind)) {
    part.text.split("\n").forEach((piece, index) => {
      if (index > 0) lines.push([]);
      if (piece) lines.at(-1)!.push({ ...part, text: piece });
    });
  }
  return lines;
}
