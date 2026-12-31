// One exported file per page of the document. A document with one page keeps the file names it always had.
import { documentCjkLanguage, documentInUse, type Document, type Page } from "@layouthero/core";
import type { ExportDiagnostic } from "./types";

export interface ExportPage {
  /** File name without its ending: `index` for the first page, the page's name for the others. */
  slug: string;
  title: string;
  lang: string;
  /** The document with this page only. */
  document: Document;
}

/** Letters that Unicode does not split into a base letter and an accent. */
const LETTERS: Record<string, string> = { ł: "l", đ: "d", ø: "o", ß: "ss", æ: "ae", œ: "oe", ı: "i", þ: "th", ð: "d" };
/** Names Windows keeps for devices. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;

/** Plain lower-case letters, digits and dashes; empty when the text has none of them. */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[łđøßæœıþð]/g, (letter) => LETTERS[letter]!)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
}

/** The name of the n-th file: the slug of its title, or `kind-n` when the title has no letters for one. */
export function fileSlug(text: string, kind: string, n: number): string {
  const name = slugOf(text);
  return name === "" ? `${kind}-${n}` : RESERVED.test(name) ? `${kind}-${name}` : name;
}

const SCRIPTS: Array<[RegExp, string]> = [
  [/[\u3040-\u30ff]/gu, "ja"],
  [/\p{Script=Hangul}/gu, "ko"],
  [/\p{Script=Han}/gu, "zh"],
  [/\p{Script=Arabic}/gu, "ar"],
  [/\p{Script=Hebrew}/gu, "he"],
  [/\p{Script=Greek}/gu, "el"],
];
const WORDS: Record<string, ReadonlySet<string>> = {
  en: new Set("the and of to in is are for with your you our we from by this that all more how what at on it about not new".split(" ")),
  pl: new Set("i w na z do się nie to jest dla o od po za oraz jak co przez przy lub twój twoja nasz nasza nasze więcej wszystkie są ze o nas".split(" ")),
  de: new Set("der die das und ist nicht mit für von den ein eine wir sie ihr unsere auf im zu mehr alle über uns".split(" ")),
  fr: new Set("le la les des du et est dans pour avec vous nous votre notre une sur plus par pas au aux".split(" ")),
  es: new Set("el los las y es en para con una por más nuestro su del al como sin todo".split(" ")),
  cs: new Set("a je na se pro s ve jsou nebo jak náš vaše více všechny není od až při které".split(" ")),
};
const MARKS: Record<string, RegExp> = { pl: /[ąćęłńśźż]/g, de: /[äöüß]/g, fr: /[àâçèêëîïôûœ]/g, es: /[ñ¿¡]/g, cs: /[ěščřžůď]/g };

/** The language of a text by its script, its own letters and its short words; null when that does not settle it. */
export function languageOf(text: string): string | null {
  const lower = text.toLowerCase();
  const letters = lower.match(/\p{L}/gu)?.length ?? 0;
  for (const [script, lang] of SCRIPTS) if ((lower.match(script)?.length ?? 0) * 3 > letters) return lang;
  const words = lower.match(/\p{L}+/gu) ?? [];
  const scores = Object.entries(WORDS)
    .map(([lang, common]) => ({ lang, score: words.filter((word) => common.has(word)).length + (MARKS[lang] ? (lower.match(MARKS[lang])?.length ?? 0) : 0) }))
    .sort((a, b) => b.score - a.score);
  return scores[0]!.score > scores[1]!.score ? scores[0]!.lang : null;
}

/** Text a reader of the page meets, components included. */
function textOf(document: Document, page: Page): string {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (nodes: Page["nodes"]): void => {
    for (const node of nodes) {
      if (node.text && "characters" in node.text) out.push(String(node.text.characters));
      const id = node.component_ref?.value;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      add(documentInUse(document).components.find((component) => component.id.value === id)?.nodes ?? []);
    }
  };
  add(page.nodes);
  return out.join("\n");
}

// Han letters alone do not say Chinese where the project says whose letters they are.
function spokenLanguage(document: Document, text: string): string | null {
  const found = languageOf(text);
  return found === "zh" ? (documentCjkLanguage(document) ?? found) : found;
}

function wholeLanguage(document: Document): string {
  return spokenLanguage(document, document.manifest.pages.map((page) => textOf(document, page)).join("\n")) ?? "en";
}

/** What a page's `lang` is while no language is chosen for it or the project; without a page, the project's. */
export function guessedLanguage(document: Document, pageId?: string): string {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const own = page && document.manifest.pages.length > 1 ? spokenLanguage(document, textOf(document, page)) : null;
  return own ?? wholeLanguage(document);
}

export function exportPages(document: Document): ExportPage[] {
  const { pages, title } = document.manifest;
  // A chosen language is written as it is (export.reading.1). Else it is guessed: a page that does not settle
  // its own speaks that of the project; `en` is what the export always wrote.
  const chosen = (page: Page | undefined): string | undefined => page?.language ?? document.manifest.language;
  const whole = wholeLanguage(document);
  if (pages.length <= 1) return [{ slug: "index", title, lang: chosen(pages[0]) ?? whole, document }];
  const taken = new Set<string>();
  return pages.map((page, index) => {
    const base = index === 0 ? "index" : fileSlug(page.name, "page", index + 1);
    let slug = base;
    for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
    taken.add(slug);
    return {
      slug,
      title: page.name.trim() ? `${page.name} – ${title}` : title,
      lang: chosen(page) ?? guessedLanguage(document, page.id.value),
      document: { ...document, manifest: { ...document.manifest, pages: [page] } },
    };
  });
}

/** The class that sizes the box of one page where several pages share a style sheet; none for a single page. */
export function pageClass(document: Document, index: number): string | null {
  return document.manifest.pages.length > 1 ? `lh-page-${index + 1}` : null;
}

/** Findings of several pages without the ones that say the same thing about the same layer. */
export function uniqueDiagnostics(diagnostics: readonly ExportDiagnostic[]): ExportDiagnostic[] {
  return [...new Map(diagnostics.map((entry) => [`${entry.ruleId}\n${entry.nodeId?.value ?? ""}\n${entry.message}`, entry])).values()];
}
