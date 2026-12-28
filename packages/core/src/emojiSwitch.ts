// V5-E03: the editor switches color emoji, and Chinese, Japanese or Korean, on with the first such signs a person types
// or pastes. A document that already shows some keeps them as they are until the person asks: a file of an
// earlier version does not change its look by itself.
import { DocumentStore, type Operation } from "./commands";
import { hasEmoji } from "./emojiText";
import { lettersSay } from "./cjkText";
import { textLanguageOfTag, type TextLanguage } from "./scriptFonts";
import type { Document, Node } from "./index";

/** The layers, of pages and components, whose words or overrides hold an emoji. */
export function emojiLayerIds(document: Document): string[] {
  const holds = (node: Node): boolean => hasEmoji(node.text?.characters ?? "") || hasEmoji(JSON.stringify(node.overrides ?? {}));
  return [...document.manifest.pages, ...document.components].flatMap((owner) => owner.nodes.filter(holds).map((node) => node.id.value));
}

/** Whether any layer, override, text variable, variant or property default of the document holds what `has` finds. */
function documentWrites(document: Document, has: (words: string) => boolean): boolean {
  const written = (value: unknown): boolean => has(JSON.stringify(value) ?? "");
  const holds = (node: Node): boolean => has(node.text?.characters ?? "") || written(node.overrides ?? {});
  return (
    [...document.manifest.pages, ...document.components].some((owner) => owner.nodes.some(holds)) ||
    document.tokens.some((token) => written(token.value) || written(token.modes)) ||
    document.components.some(
      (component) =>
        (component.variants ?? []).some((variant) => written(variant.properties)) ||
        (component.properties ?? []).some((property) => written(property.default)),
    )
  );
}

export const documentHasEmojiText = (document: Document): boolean => documentWrites(document, hasEmoji);

/** `operations` and `switchOn` after them, when they bring into the document the first signs `has` finds. */
function withSwitch(document: Document, operations: readonly Operation[], has: (words: string) => boolean, switchOn: Operation): Operation[] {
  const same = [...operations];
  if (!has(JSON.stringify(operations)) || documentWrites(document, has)) return same;
  const store = new DocumentStore({ document });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: same });
  // A refused edit stays as it is; the real command says why.
  if (!applied.ok || !documentWrites(store.getDocument(), has)) return same;
  return [...operations, switchOn];
}

/** `operations`, with `SetFallbackFonts` after them when they bring the first emoji into the document. */
export function operationsWithEmojiSwitch(document: Document, operations: readonly Operation[]): Operation[] {
  if (document.script_fonts?.emoji) return [...operations];
  return withSwitch(document, operations, hasEmoji, { kind: "SetFallbackFonts", emoji: true });
}

const LETTERS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}]/u;
const hasCjkLetters = (words: string): boolean => LETTERS.test(words);

/** Whether any layer, override, text variable, variant or property default holds Chinese, Japanese or Korean letters. */
export const documentHasCjkText = (document: Document): boolean => documentWrites(document, hasCjkLetters);

/**
 * The language a document takes with its first Chinese, Japanese or Korean letters: the one the letters settle
 * (kana, Hangul, bopomofo, a letter only one Chinese writes and Japanese does not), else the first of `languages`
 * (those of the browser) that is one of the four. Undefined without such letters, and where neither says it: the
 * person is asked then.
 */
export function firstCjkLanguage(written: string, languages: readonly string[]): TextLanguage | undefined {
  if (!hasCjkLetters(written)) return undefined;
  const { says, form, own } = lettersSay(written);
  const preferred = languages.map(textLanguageOfTag).find((language) => language !== undefined);
  // A browser of one Chinese takes the letters of the other for what they are.
  return says?.[0] ?? (own || preferred?.startsWith("zh") ? (form ?? preferred) : preferred);
}

/** `operations`, with `SetFallbackFonts` after them when they bring the first of these letters into the document. */
export function operationsWithCjkSwitch(document: Document, operations: readonly Operation[], languages: readonly string[]): Operation[] {
  if (document.script_fonts?.cjk) return [...operations];
  const cjk = firstCjkLanguage(JSON.stringify(operations), languages);
  return cjk ? withSwitch(document, operations, hasCjkLetters, { kind: "SetFallbackFonts", cjk }) : [...operations];
}
