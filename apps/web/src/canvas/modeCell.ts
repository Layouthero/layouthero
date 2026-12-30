// V5-F05 (0.3.2): what one cell of the table of modes holds, and the change that writes it. A cell is a token in
// a mode and in the light or dark theme. The default mode's cell is the token itself; every other mode has its
// entry in `mode_values`, and without one it shows the default's.

import { defaultModeId, type ArtworkTheme, type Document, type Token, type TokenModes, type TokenPatch } from "@layouthero/core";
import { layerWord, pageWord } from "../i18n/shownName.ts";

export type Collection = NonNullable<Document["token_collections"]>[number];

/** A value of its own or a reference to another token; `null` gives back what the cell inherits. */
export type CellInput = { value: unknown } | { alias: string } | null;

const emptied = (modes: TokenModes): TokenModes | null => (modes.light === undefined && modes.dark === undefined ? null : modes);

/** The mode a cell takes its value from when it has none of its own, or null. */
export function inheritsFrom(token: Token, collection: Collection, modeId: string, theme: ArtworkTheme): string | null {
  const fallback = defaultModeId(collection);
  if (modeId === fallback) return null;
  const entry = token.mode_values?.[modeId];
  if (entry && (entry.alias !== undefined || (entry.value !== undefined && entry.value !== null) || (entry.modes?.[theme] ?? null) !== null)) return null;
  return fallback;
}

export function writeCell(token: Token, collection: Collection, modeId: string, theme: ArtworkTheme, input: CellInput): TokenPatch {
  const themed = input === null ? undefined : "alias" in input ? { alias: input.alias } : input.value;
  if (modeId === defaultModeId(collection)) {
    // A theme entry stands over the value, so it is the one to change where there is one.
    if (theme === "dark" || (token.modes?.light ?? null) !== null) {
      const modes: TokenModes = { ...token.modes };
      if (themed === undefined) delete modes[theme];
      else modes[theme] = themed;
      return { modes: emptied(modes) };
    }
    if (input === null) return {};
    return "alias" in input ? { alias: { value: input.alias } } : { value: input.value, alias: null };
  }
  const entry = { ...token.mode_values?.[modeId] };
  const modes: TokenModes = { ...entry.modes };
  if (theme === "dark") {
    if (themed === undefined) delete modes.dark;
    else modes.dark = themed;
  } else {
    delete modes.light;
    delete entry.value;
    delete entry.alias;
    if (input !== null && "alias" in input) entry.alias = input.alias;
    else if (input !== null) entry.value = input.value;
  }
  const kept = emptied(modes);
  if (kept) entry.modes = kept;
  else delete entry.modes;
  const values = { ...token.mode_values };
  if (Object.keys(entry).length > 0) values[modeId] = entry;
  else delete values[modeId];
  return { mode_values: Object.keys(values).length > 0 ? values : null };
}

/** The pages and layers that name one of the modes, and the layers of `pageId` among them. */
export function namingMode(document: Document, collectionId: string, modeId: string, pageId: string): { names: string[]; here: string[] } {
  const names: string[] = [];
  const here: string[] = [];
  const look = (holder: { name: string; modes?: Record<string, string> | null }, word: (name: string) => string) => {
    if (holder.modes?.[collectionId] === modeId) names.push(word(holder.name));
  };
  for (const page of document.manifest.pages) {
    look(page, pageWord);
    for (const node of page.nodes) {
      look(node, layerWord);
      if (page.id.value === pageId && node.modes?.[collectionId] === modeId) here.push(node.id.value);
    }
  }
  for (const component of document.components ?? []) for (const node of component.nodes) look(node, (name) => `${component.name}: ${layerWord(name)}`);
  return { names, here };
}
