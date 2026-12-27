// V5-F05 (0.3.2): modes in exported CSS. A layer that names a mode carries `data-lh-<collection>="<mode>"`; the
// variables that change are declared under those attributes. A variable that depends on several collections is
// declared under their combinations, and only under those that stand on a layer.
import { defaultModeId, tokenCollections, type Document, type ModeChoice, type ModeMap } from "@layouthero/core";
import { codeName } from "./codeNames";

interface CollectionNames {
  attribute: string;
  /** The word of each mode, by its id. */
  modes: ReadonlyMap<string, string>;
  defaultMode: string;
}

export interface ModeAxes {
  /** The collections that have modes, by id. */
  names: ReadonlyMap<string, CollectionNames>;
  /** The collections each token depends on, for the tokens that depend on any. */
  depends: ReadonlyMap<string, readonly string[]>;
}

export function modeAxes(document: Document): ModeAxes {
  const names = new Map<string, CollectionNames>();
  // `data-lh-theme` stands for light and dark.
  const attributes = new Set(["theme"]);
  for (const collection of document.token_collections ?? []) {
    if (!collection.modes) continue;
    const words = new Set<string>();
    names.set(collection.id.value, {
      attribute: `data-lh-${codeName(collection.name, attributes, "modes")}`,
      modes: new Map(collection.modes.map((mode) => [mode.id, codeName(mode.name, words, "mode")])),
      defaultMode: defaultModeId(collection)!,
    });
  }
  const depends = new Map<string, readonly string[]>();
  if (names.size > 0) {
    for (const token of document.tokens) {
      const found = tokenCollections(document, token.id.value).filter((id) => names.has(id));
      if (found.length > 0) depends.set(token.id.value, found);
    }
  }
  return { names, depends };
}

/**
 * The modes a layer says on its element: those of the collections it names itself, and of every collection that a
 * variable shares with one of them, so that the rules for combinations find it. Null: it says nothing.
 */
export function saidModes(axes: ModeAxes, own: ModeMap | null | undefined, choice: ModeChoice, used: ReadonlySet<string>): ModeMap | null {
  const named = Object.keys(own ?? {}).filter((id) => axes.names.has(id));
  if (named.length === 0) return null;
  const said = new Set(named);
  for (const [token, collections] of axes.depends) {
    if (used.has(token) && collections.some((id) => named.includes(id))) for (const id of collections) said.add(id);
  }
  // An axis that no variable of the page depends on changes nothing.
  const felt = new Set([...axes.depends].filter(([token]) => used.has(token)).flatMap(([, collections]) => collections));
  const out = [...axes.names.keys()].filter((id) => said.has(id) && felt.has(id)).map((id) => [id, choice[id] ?? axes.names.get(id)!.defaultMode] as const);
  return out.length > 0 ? Object.fromEntries(out) : null;
}

export const modeAttributes = (axes: ModeAxes, said: ModeMap): string =>
  Object.entries(said)
    .map(([id, mode]) => ` ${axes.names.get(id)!.attribute}="${axes.names.get(id)!.modes.get(mode)!}"`)
    .join("");

/** The rules that declare the variables of `used` for the modes said on the elements of a page. */
export function modeRules(axes: ModeAxes, said: readonly ModeMap[], used: ReadonlyArray<string>, declare: (tokenId: string, choice: ModeChoice) => string | null): string {
  const groups = new Map<string, { collections: readonly string[]; tokens: string[] }>();
  for (const token of used) {
    const collections = axes.depends.get(token);
    if (!collections) continue;
    const key = collections.join(" ");
    const group = groups.get(key) ?? { collections, tokens: [] };
    group.tokens.push(token);
    groups.set(key, group);
  }
  let out = "";
  for (const { collections, tokens } of groups.values()) {
    const combinations = new Map<string, ModeMap>();
    for (const modes of said) {
      if (!collections.every((id) => id in modes)) continue;
      const choice = Object.fromEntries(collections.map((id) => [id, modes[id]!]));
      combinations.set(modeAttributes(axes, choice), choice);
    }
    for (const choice of combinations.values()) {
      const selector = Object.entries(choice)
        .map(([id, mode]) => `[${axes.names.get(id)!.attribute}="${axes.names.get(id)!.modes.get(mode)!}"]`)
        .join("");
      const lines = tokens.flatMap((token) => declare(token, choice) ?? []);
      if (lines.length > 0) out += `${selector} {\n${lines.join("")}}\n`;
    }
  }
  return out;
}
