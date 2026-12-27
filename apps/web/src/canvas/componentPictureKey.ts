// V5-F10: when a kept picture of a component is still right. The key holds everything the drawing depends on.
import { sha256HexSync, type ArtworkTheme, type Component, type Document, type Token } from "@layouthero/core";

/** Every text in a component: the ids of components, tokens and pictures it names are among them. */
const read = new WeakMap<Component, { json: string; texts: ReadonlySet<string> }>();

function parts(component: Component): { json: string; texts: ReadonlySet<string> } {
  let known = read.get(component);
  if (!known) {
    const texts = new Set<string>();
    const json = JSON.stringify(component, (_key, value: unknown) => {
      if (typeof value === "string") texts.add(value);
      return value;
    });
    read.set(component, (known = { json, texts }));
  }
  return known;
}

/** Every text in one stored value: alias targets in any mode or theme are among them. */
function textsOf(value: unknown): Set<string> {
  const texts = new Set<string>();
  JSON.stringify(value, (_key, entry: unknown) => {
    if (typeof entry === "string") texts.add(entry);
    return entry;
  });
  return texts;
}

export interface PictureConditions {
  theme: ArtworkTheme;
  density: number;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}

/**
 * The keys of the components of one document. A component is drawn with the components it contains, through all levels,
 * and a variant of a nested one may be any member of its set. Ids are looked for in every text of those components: that
 * takes in more than is drawn at worst, never less.
 *
 * A token is held in its stored form, through every alias it names in any mode or theme, with the collection it stands
 * in and every collection a layer of the component names. The resolved value for one theme is not enough: a change in
 * another mode, or a change of the default mode, would leave a stale picture behind.
 */
export function componentPictureKeys(document: Document, conditions: PictureConditions): (component: Component) => string {
  const { theme, density, assetUrls = {} } = conditions;
  const components = new Map(document.components.map((component) => [component.id.value, component]));
  const sets = document.component_sets ?? [];
  const tokensById = new Map(document.tokens.map((token) => [token.id.value, token]));
  const collectionsById = new Map((document.token_collections ?? []).map((collection) => [collection.id.value, collection]));
  const stylesById = new Map((document.styles ?? []).map((style) => [style.id.value, style]));
  const project = JSON.stringify([theme, density, document.manifest.breakpoints ?? null, document.fonts ?? null]);
  const fonts = (document.fonts ?? []).filter((font) => assetUrls[font.sha256] !== undefined).map((font) => font.sha256);

  return (component) => {
    const found = new Map<string, Component>([[component.id.value, component]]);
    const usedSets = new Set<(typeof sets)[number]>();
    const usedTokens = new Set<string>();
    const usedCollections = new Set<string>();
    const usedStyles = new Set<string>();
    const pictures = new Set<string>();
    const add = (id: string) => {
      const next = components.get(id);
      if (next && !found.has(id)) found.set(id, next);
    };
    // A Map that grows while it is walked is walked to its new end.
    for (const [id, item] of found) {
      for (const set of sets) {
        if (usedSets.has(set) || !set.members.some((member) => member.component_id.value === id)) continue;
        usedSets.add(set);
        for (const member of set.members) add(member.component_id.value);
      }
      for (const text of parts(item).texts) {
        add(text);
        if (tokensById.has(text)) usedTokens.add(text);
        // A style may be named anywhere a text stands: nested instance values, variant rules.
        if (stylesById.has(text)) usedStyles.add(text);
        if (assetUrls[text] !== undefined) pictures.add(text);
      }
      for (const node of item.nodes) {
        for (const collection of Object.keys(node.modes ?? {})) if (collectionsById.has(collection)) usedCollections.add(collection);
      }
    }
    // A saved style holds variables and pictures of its own: walk its texts as a component's.
    const stylePending = [...usedStyles];
    const styleSeen = new Set<string>();
    while (stylePending.length > 0) {
      const id = stylePending.pop()!;
      if (styleSeen.has(id)) continue;
      styleSeen.add(id);
      const style = stylesById.get(id);
      if (!style) continue;
      for (const text of textsOf(style)) {
        if (tokensById.has(text)) usedTokens.add(text);
        if (stylesById.has(text) && !styleSeen.has(text)) stylePending.push(text);
        if (assetUrls[text] !== undefined) pictures.add(text);
      }
    }
    // Through the stored form of every token used: aliases in the default mode, in other modes and in themes.
    const stored: Token[] = [];
    const pending = [...usedTokens];
    const seen = new Set<string>();
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      const token = tokensById.get(id);
      if (!token) continue;
      seen.add(id);
      stored.push(token);
      if (token.collection && collectionsById.has(token.collection.value)) usedCollections.add(token.collection.value);
      for (const text of textsOf(token)) {
        if (tokensById.has(text) && !seen.has(text)) pending.push(text);
      }
    }
    return sha256HexSync(
      [
        project,
        fonts.join(),
        // The component itself first: two components that contain each other's parts are two pictures.
        component.id.value,
        ...[...found.values()].map((item) => parts(item).json),
        JSON.stringify([...usedSets]),
        ...stored.map((token) => JSON.stringify(token)).sort(),
        ...[...usedCollections].sort().map((id) => JSON.stringify(collectionsById.get(id))),
        ...[...usedStyles].sort().map((id) => JSON.stringify(stylesById.get(id))),
        [...pictures].sort().join(),
      ].join("\n"),
    );
  };
}
