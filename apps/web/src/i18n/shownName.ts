import { getLocaleSnapshot, translate, type Locale, type MessageKey, type MessageParams } from "./index.ts";

/** The names a text is given: each is the name of a layer, a page or what holds them. */
const NAMES = new Set(["name", "layer", "child", "parent", "target", "frame", "page", "container", "holder", "mask", "instance", "source"]);
/** Texts that leave the place of a name empty on purpose. */
const MAY_BE_EMPTY = new Set<MessageKey>(["tasks.name", "tasks.pagePosition"]);
/** Texts whose `name` is a page. */
const OF_A_PAGE = /^(pagebar\.|pages\.|movepage\.done|history\.cmp\.(page|rootOrder|sectionOrder)$|page\.|link\.currentPage$)/;

/**
 * A file or an agent may bring a layer or a page without a name. Nobody can read an empty place in a sentence,
 * so the sentence says that there is no name.
 */
export function withShownNames(locale: Locale, key: MessageKey, params?: MessageParams): MessageParams | undefined {
  let shown = params;
  for (const place in params) {
    const value = params[place];
    if (typeof value !== "string" || value.replace(/[\u2066-\u2069]/g, "").trim() !== "" || !NAMES.has(place) || MAY_BE_EMPTY.has(key)) continue;
    const page = place === "page" || (place === "target" && key === "play.webLink.ariaPage") || (place === "name" && OF_A_PAGE.test(key));
    shown = { ...shown, [place]: translate(locale, page ? "ai.subject.unnamedPage" : "ai.subject.unnamedLayer") };
  }
  return shown;
}

type Name = string | null | undefined;
const say = (name: Name, key: MessageKey) => (name?.trim() ? name : translate(getLocaleSnapshot(), key));

/** The name of a layer that stands alone, as in a list, a tab or a picker. */
export const layerLabel = (name: Name): string => say(name, "review.layer.unnamed");
/** The name of a layer inside a sentence or a row of names. */
export const layerWord = (name: Name): string => say(name, "ai.subject.unnamedLayer");
export const layerWords = (layers: readonly { name: string }[]): string => layers.map((layer) => layerWord(layer.name)).join(", ");
/** The same for a page. */
export const pageLabel = (name: Name): string => say(name, "review.page.unnamed");
export const pageWord = (name: Name): string => say(name, "ai.subject.unnamedPage");

/** The first names of a long list, and how many it leaves out. A sentence can end after it. */
export function shortList(names: readonly string[], shown = 8): string {
  const first = names.slice(0, shown).join(", ");
  return names.length > shown ? `${first} ${translate(getLocaleSnapshot(), "list.andMore", { count: names.length - shown })}` : first;
}
