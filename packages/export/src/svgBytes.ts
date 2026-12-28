// What of a stored SVG image goes into a file that is handed over or published. A drawing program writes beside the
// drawing who made it, with what, and where the file lay on the disk. As with a photo, only the drawing goes: comments,
// `metadata`, and the elements and attributes of other vocabularies (`inkscape:`, `sodipodi:`, `i:`) stay behind.

/** The prefixes a drawing itself uses, by their usual names. */
const KEPT_PREFIXES = ["svg", "xlink", "xml"];
const KEPT_VOCABULARIES = new Set(["http://www.w3.org/2000/svg", "http://www.w3.org/1999/xlink"]);

// Each part can end in one place only, so a long file that is no SVG is refused as fast as it is read.
const START = /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*|<!DOCTYPE[^>[]*(?:\[[^\]]*\]\s*)?>\s*)*<(?:[\w.-]+:)?svg[\s>/]/i;
const ATTRIBUTE = /(\s+)([^\s=/>"']+)\s*=\s*("[^"]*"|'[^']*')/y;

export function isSvg(bytes: Uint8Array): boolean {
  let at = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) at = 3;
  while (at < bytes.length && bytes[at]! <= 0x20) at += 1;
  return bytes[at] === 0x3c && START.test(new TextDecoder().decode(bytes).replace(/^\ufeff/, ""));
}

/** The drawing alone; the bytes themselves when there is nothing else in them, null when it cannot be read to its end. */
export function svgDrawing(bytes: Uint8Array): Uint8Array | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const kept = new Set(KEPT_PREFIXES);
  for (const [, prefix, , address] of text.matchAll(/\sxmlns:([^\s=]+)\s*=\s*(["'])(.*?)\2/g)) if (KEPT_VOCABULARIES.has(address!)) kept.add(prefix!);
  const foreign = (name: string): boolean => name.includes(":") && !kept.has(name.slice(0, name.indexOf(":")));

  let out = "";
  /** The open elements inside the outermost one that is left out; 0 while the drawing is copied. */
  let skipped = 0;
  let at = 0;
  const copy = (end: number): void => {
    if (skipped === 0) out += text.slice(at, end);
    at = end;
  };
  while (at < text.length) {
    const next = text.indexOf("<", at);
    copy(next < 0 ? text.length : next);
    if (next < 0) break;
    if (text.startsWith("<!--", at)) {
      const end = text.indexOf("-->", at + 4);
      if (end < 0) return null;
      at = end + 3;
    } else if (text.startsWith("<![CDATA[", at)) {
      const end = text.indexOf("]]>", at);
      if (end < 0) return null;
      copy(end + 3);
    } else if (text.startsWith("<?", at)) {
      const end = text.indexOf("?>", at);
      if (end < 0) return null;
      if (/^<\?xml\s/.test(text.slice(at, at + 6))) copy(end + 2);
      else at = end + 2;
    } else if (text.startsWith("<!", at)) {
      const found = declaration(text, at);
      if (!found) return null;
      if (skipped === 0) out += found.kept;
      at = found.end;
    } else {
      const end = tagEnd(text, at);
      if (end < 0) return null;
      const tag = text.slice(at, end);
      const closing = tag[1] === "/";
      const name = /^<\/?([^\s/>]+)/.exec(tag)?.[1];
      if (!name) return null;
      const alone = tag.endsWith("/>");
      if (skipped > 0) {
        if (closing) skipped -= 1;
        else if (!alone) skipped += 1;
      } else if (closing) {
        out += tag;
      } else if (foreign(name) || name === "metadata" || name.endsWith(":metadata")) {
        if (!alone) skipped = 1;
      } else {
        const written = ownAttributes(tag, name, foreign);
        if (written === null) return null;
        out += written;
      }
      at = end;
    }
  }
  if (skipped > 0) return null;
  return out === text ? bytes : new TextEncoder().encode(out);
}

/** The tag without the attributes of other vocabularies, and without the names given to those. */
function ownAttributes(tag: string, name: string, foreign: (name: string) => boolean): string | null {
  let at = 1 + name.length;
  let out = `<${name}`;
  for (;;) {
    ATTRIBUTE.lastIndex = at;
    const found = ATTRIBUTE.exec(tag);
    if (!found) break;
    at = ATTRIBUTE.lastIndex;
    const key = found[2]!;
    if (!(key.startsWith("xmlns:") ? foreign(`${key.slice(6)}:`) : foreign(key))) out += found[0];
  }
  const rest = tag.slice(at);
  return /^\s*\/?>$/.test(rest) ? out + rest : null;
}

/** The end of a tag: a `>` inside quotes is part of a value. */
function tagEnd(text: string, from: number): number {
  let quote = "";
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at]!;
    if (quote) {
      if (sign === quote) quote = "";
    } else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === ">") return at + 1;
  }
  return -1;
}

/** `<!DOCTYPE …>` with the declarations in its brackets, without the comments between them. */
function declaration(text: string, from: number): { kept: string; end: number } | null {
  let quote = "";
  let inside = false;
  let kept = "";
  let start = from;
  for (let at = from; at < text.length; at += 1) {
    const sign = text[at]!;
    if (quote) {
      if (sign === quote) quote = "";
    } else if (inside && text.startsWith("<!--", at)) {
      const end = text.indexOf("-->", at + 4);
      if (end < 0) return null;
      kept += text.slice(start, at);
      start = end + 3;
      at = end + 2;
    } else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === "[") inside = true;
    else if (sign === "]") inside = false;
    else if (sign === ">" && !inside) return { kept: kept + text.slice(start, at + 1), end: at + 1 };
  }
  return null;
}
