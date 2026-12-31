import {
  applyPropertyToNode,
  boundNode,
  contrastRatio,
  createId,
  defaultModeId,
  parsePropertyPath,
  parseTypedTokenValue,
  effectiveArtworkTheme,
  itemTokenIds,
  modesAt,
  resolveInstance,
  resolveNodeLayout,
  resolveNodePaint,
  resolveNodeRadius,
  resolveNodeTypography,
  resolveToken,
  styleFace,
  textLineHeightError,
  releasedTokenPlaces,
  tokenUsage,
  variantUsesToken,
  valueTokenRefs,
  withTokenWrittenOut,
  wouldCreateAliasCycle,
  type ArtworkTheme,
  type ColorValue,
  type Component,
  type ComponentVariant,
  type Document,
  type Id,
  type ModeChoice,
  type ModeValue,
  type Node,
  type NodePatch,
  type Operation,
  type SavedStyle,
  type Token,
  type TokenBindingProperty,
  type TokenKind,
  type TokenModes,
  type TokenPatch,
  type TokenTier,
  type TokenUsage,
} from "@layouthero/core";
import { storedDocumentOf } from "./boundValues.ts";
import { DEFAULT_CORNERS, cloneSurface } from "./surfaceEdit.ts";
import { instanceWithout, itemValues, type InstanceRewrite } from "./instanceTokenValues.ts";
import type { CanvasBatch } from "./types.ts";
import { translateNow } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";

export type TokenCommandResult =
  | { ok: true; batch: CanvasBatch; tokenId?: string }
  | { ok: false; message: string };

function batch(document: Document, operations: Operation[]): CanvasBatch {
  return { expected_revision: document.manifest.revision, operations };
}

function validateTokenInputs(
  tokens: readonly Token[],
  tokenId: Id,
  name: string,
  kind: TokenKind["kind"],
  value: unknown,
  alias: Id | null,
  modes?: TokenModes | null,
): string | null {
  if (name.trim().length === 0) {
    return translateNow("cmd.token.nazwaTokenuNieMozeByc");
  }
  if (alias) {
    const target = tokens.find((t) => t.id.value === alias.value);
    if (!target) {
      return translateNow("cmd.token.nieznanyTokenDocelowyAliasu", { alias: alias.value });
    }
    if (target.kind.kind !== kind) {
      return translateNow("cmd.token.aliasWymagaTokenuTypuA", { kind, kind2: target.kind.kind });
    }
    if (wouldCreateAliasCycle(tokens, tokenId, alias)) {
      return translateNow("cmd.token.aliasDoUtworzylbyCyklZaleznosci", { name: target.name });
    }
  } else {
    // A token may carry values only per mode (`value: null` + modes); the mode entries are checked below
    // and the core validator rejects a token that has neither.
    const modeOnly =
      (value === null || value === undefined) &&
      Boolean(modes && (modes.light != null || modes.dark != null));
    if (!modeOnly) {
      const valRes = parseTypedTokenValue(kind, value);
      if (!valRes.ok) {
        return valRes.error;
      }
    }
  }

  if (modes) {
    for (const theme of ["light", "dark"] as const) {
      const entry = modes[theme];
      if (entry === undefined || entry === null) continue;
      if (
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        entry !== null &&
        "alias" in entry &&
        typeof (entry as { alias?: unknown }).alias === "string"
      ) {
        const targetId = (entry as { alias: string }).alias;
        const target = tokens.find((t) => t.id.value === targetId);
        if (!target) {
          return translateNow("cmd.token.nieznanyAliasTrybu", { theme, targetId });
        }
        if (target.kind.kind !== kind) {
          return translateNow("cmd.token.aliasTrybuWymagaTypu", { theme, kind });
        }
        if (wouldCreateAliasCycle(tokens, tokenId, { value: targetId })) {
          return translateNow("cmd.token.aliasTrybuUtworzylbyCyklZaleznosci", { theme });
        }
      } else {
        const modeRes = parseTypedTokenValue(kind, entry);
        if (!modeRes.ok) {
          return translateNow("cmd.token.trybNieprawidlowaWartosc", { theme });
        }
      }
    }
  }
  return null;
}

export function createTokenCommand(input: {
  document: Document;
  id?: string;
  name: string;
  kind: TokenKind["kind"];
  value: unknown;
  alias?: Id | null;
  modes?: TokenModes | null;
  tier?: TokenTier | null;
}): TokenCommandResult {
  const tokenId: Id = input.id ? { value: input.id } : createId();
  if (input.document.tokens.some((t) => t.id.value === tokenId.value)) {
    return { ok: false, message: translateNow("cmd.token.tokenOIdJuzIstnieje", { tokenId: tokenId.value }) };
  }
  const alias = input.alias ?? null;
  const err = validateTokenInputs(
    input.document.tokens,
    tokenId,
    input.name,
    input.kind,
    input.value,
    alias,
    input.modes,
  );
  if (err) return { ok: false, message: err };

  const token: Token = {
    id: tokenId,
    name: input.name.trim(),
    kind: { kind: input.kind },
    value: input.value,
    alias,
    ...(input.modes && (input.modes.light !== undefined || input.modes.dark !== undefined)
      ? { modes: input.modes }
      : {}),
    ...(input.tier ? { tier: input.tier } : {}),
  };

  return {
    ok: true,
    tokenId: tokenId.value,
    batch: batch(input.document, [{ kind: "CreateToken", token }]),
  };
}

export function updateTokenCommand(input: {
  document: Document;
  id: string;
  patch: TokenPatch;
}): TokenCommandResult {
  const existing = input.document.tokens.find((t) => t.id.value === input.id);
  if (!existing) {
    return { ok: false, message: translateNow("cmd.token.nieZnalezionoTokenu", { id: input.id }) };
  }
  const nextName = input.patch.name ?? existing.name;
  const nextValue = input.patch.value !== undefined ? input.patch.value : existing.value;
  const nextAlias = input.patch.alias !== undefined ? input.patch.alias : existing.alias;
  const nextModes =
    input.patch.modes !== undefined ? input.patch.modes : (existing.modes ?? null);

  const err = validateTokenInputs(
    input.document.tokens,
    existing.id,
    nextName,
    existing.kind.kind,
    nextValue,
    nextAlias,
    nextModes,
  );
  if (err) return { ok: false, message: err };

  return {
    ok: true,
    tokenId: existing.id.value,
    batch: batch(input.document, [
      {
        kind: "UpdateToken",
        id: existing.id,
        patch: {
          ...input.patch,
          ...(input.patch.name !== undefined ? { name: input.patch.name.trim() } : {}),
        },
      },
    ]),
  };
}

/** What an instance layer stores itself; its other values come from the component. */
const OWN_OF_AN_INSTANCE: readonly TokenBindingProperty[] = ["visible", "width", "height", "min_width", "max_width", "min_height", "max_height", "opacity", "rotation"];

/**
 * What a layer needs to look the same without the token of `property`: the value the token has now becomes its own.
 * Null when there is nothing to keep. An instance has its other values from the component.
 */
function keptLook(document: Document, node: Node, property: TokenBindingProperty, choice: ModeChoice = modesAt(document, node)): NodePatch | null {
  const token = node.token_bindings?.[property];
  if (!token || (node.kind === "instance" && !OWN_OF_AN_INSTANCE.includes(property))) return null;
  const theme = effectiveArtworkTheme(document);
  const bound: Node = { ...node, overrides: {}, token_bindings: { [property]: token } };
  switch (property) {
    case "fill":
      return { paint: resolveNodePaint(document, bound, theme, choice) };
    case "gap":
    case "row_gap":
    case "padding":
    case "padding_top":
    case "padding_right":
    case "padding_bottom":
    case "padding_left":
      // Both at once: one token can give the gap and the padding.
      return node.layout.kind === "none" ? null : { layout: resolveNodeLayout(document, { ...node, overrides: {} }, theme, choice) };
    case "radius": {
      const radius = resolveNodeRadius(document, bound, theme, choice);
      if (radius === null) return null;
      const surface = cloneSurface(node.surface);
      return { surface: { ...surface, corners: { ...(surface.corners ?? DEFAULT_CORNERS), radii: [radius, radius, radius, radius] } } };
    }
    case "typography": {
      const style = resolveNodeTypography(document, bound, theme, choice);
      if (!style || !node.text) return null;
      const line = textLineHeightError(style.line_height) === null ? { line_height: style.line_height } : {};
      const spacing = style.letter_spacing !== undefined ? { letter_spacing: style.letter_spacing } : {};
      return { text: { ...node.text, font_size: style.font_size, ...line, ...spacing, font_id: styleFace(style, document.fonts)?.id ?? node.text.font_id } };
    }
    default: {
      // The other values are written onto a layer by the same function that shows them.
      const seen = boundNode(document, bound, theme, undefined, choice);
      if (seen === bound) return null;
      if (property === "visible") return { visible: seen.visible };
      if (property === "opacity") return { opacity: seen.opacity ?? null };
      if (property === "rotation") return { geometry: seen.geometry };
      if (property === "shadow") return { surface: { ...node.surface, ...(seen.surface?.shadows ? { shadows: seen.surface.shadows } : { shadows: [] }) } };
      if (property === "width" || property === "height") return { geometry: seen.geometry };
      if (property.startsWith("min_") || property.startsWith("max_")) return { min: seen.min, max: seen.max };
      return seen.text ? { text: seen.text } : null;
    }
  }
}

/**
 * What a token becomes when the one it refers to goes: it keeps the value it gives now, in each theme and in each
 * mode of its collection. The modes of another collection are chosen apart from its own, so what the removed token
 * gave in those cannot be kept: there it keeps the value of their default mode.
 */
function withoutReference(document: Document, token: Token, removed: string): TokenPatch {
  const others = document.tokens.filter((item) => item !== token);
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const given = (from: Token, theme: ArtworkTheme, choice: ModeChoice): unknown => {
    const read = resolveToken([...others, from], token.id, theme, choice);
    return read.ok ? read.value.typed.value : token.value;
  };
  // One place that holds a value, a reference and themes: the token itself, or what it holds in a mode.
  const written = (held: ModeValue, choice: ModeChoice): ModeValue => {
    const modes: TokenModes = { ...held.modes };
    for (const theme of ["light", "dark"] as const) {
      if ((modes[theme] as { alias?: unknown } | null | undefined)?.alias === removed) modes[theme] = given(token, theme, choice);
    }
    const { alias, modes: _, ...rest } = held;
    if (alias !== removed) return { ...held, ...(Object.keys(modes).length > 0 ? { modes } : {}) };
    const [light, dark] = [given(token, "light", choice), given(token, "dark", choice)];
    if (!same(light, dark)) {
      modes.light ??= light;
      modes.dark ??= dark;
    }
    return { ...rest, value: light, ...(Object.keys(modes).length > 0 ? { modes } : {}) };
  };

  const own = written({ value: token.value, ...(token.alias ? { alias: token.alias.value } : {}), ...(token.modes ? { modes: token.modes } : {}) }, {});
  const patch: TokenPatch = { ...(own.modes ? { modes: own.modes } : {}), ...(token.alias?.value === removed ? { alias: null, value: own.value } : {}) };

  const collection = document.token_collections?.find((item) => item.id.value === token.collection?.value);
  if (!collection?.modes) return patch;
  const values: Record<string, ModeValue> = {};
  for (const { id } of collection.modes) {
    if (id === defaultModeId(collection)) continue;
    const choice: ModeChoice = { [collection.id.value]: id };
    const held = token.mode_values?.[id];
    let entry = held && written(held, choice);
    // What the mode took from the default, and the default from the removed token, is no longer there.
    const [light, dark] = [given(token, "light", choice), given(token, "dark", choice)];
    const now: Token = { ...token, ...(patch as Partial<Token>), mode_values: { ...token.mode_values, ...(entry ? { [id]: entry } : {}) } };
    const lost = { light: !same(given(now, "light", choice), light), dark: !same(given(now, "dark", choice), dark) };
    if (lost.light || lost.dark) {
      entry = entry
        ? { ...entry, modes: { ...entry.modes, ...(lost.light ? { light } : {}), ...(lost.dark ? { dark } : {}) } }
        : { value: light, ...(same(light, dark) ? {} : { modes: { light, dark } }) };
    }
    if (entry) values[id] = entry;
  }
  const all = { ...token.mode_values, ...values };
  return same(all, token.mode_values ?? {}) ? patch : { ...patch, mode_values: all };
}

/**
 * What `property` of a layer is without its token, under the names a variant and an instance hold values by. The
 * limits of a size have no such name.
 */
function keptValues(look: NodePatch, property: TokenBindingProperty): Record<string, unknown> {
  const text = look.text;
  switch (property) {
    case "fill":
      return { paint: look.paint };
    case "shadow":
      return { "surface.shadows": look.surface?.shadows ?? [] };
    case "radius":
      return { radius: look.surface?.corners?.radii?.[0] ?? 0 };
    case "opacity":
      return { opacity: look.opacity ?? null };
    case "visible":
      return { visible: look.visible };
    case "width":
    case "height":
    case "rotation":
      return { geometry: look.geometry };
    case "typography":
      return {
        "text.font_size": text?.font_size,
        "text.font_id": text?.font_id,
        ...(text?.line_height !== undefined ? { "text.line_height": text.line_height } : {}),
        ...(text?.letter_spacing !== undefined ? { "text.letter_spacing": text.letter_spacing } : {}),
      };
    case "font_family":
    case "font_weight":
      return { "text.font_id": text?.font_id };
    case "characters":
    case "font_size":
    case "line_height":
    case "letter_spacing":
      return { [`text.${property}`]: text?.[property] };
    case "paragraph_spacing":
    case "paragraph_indent":
      return { text };
    default:
      return look.layout ? { layout: look.layout } : {};
  }
}

const refersTo = (key: string, value: unknown, tokenId: string): boolean =>
  key.includes("token_bindings.") && (value as { token_id?: unknown } | null)?.token_id === tokenId;

/** Whether a value of a variant names the token anywhere: as a binding, or on an item of its look. */
const variantValueUses = (key: string, value: unknown, tokenId: string): boolean =>
  valueTokenRefs({ [key]: value }).some((ref) => ref.tokenId === tokenId);

/** The values of a variant without the token: each layer it changes keeps the look it has in this variant. */
function variantWithout(document: Document, component: Component, properties: Record<string, unknown>, tokenId: string): Record<string, unknown> {
  const out = Object.fromEntries(Object.entries(properties).filter(([key, value]) => !refersTo(key, value, tokenId)));
  // A fill, a stroke or a shadow of the variant's own: each item takes what the variable gives where the layer stands.
  for (const [key, value] of Object.entries(out)) {
    if (!variantValueUses(key, value, tokenId)) continue;
    const at = parsePropertyPath(component, key);
    const layer = at.ok && component.nodes.find((node) => node.id.value === at.targetNodeId.value);
    if (!at.ok || !layer) continue;
    const list = at.propName.slice("surface.".length);
    const [color, width] = itemValues(document, { value: tokenId }, modesAt(document, layer));
    out[key] = (withTokenWrittenOut({ [list]: value }, tokenId, color, width) as Record<string, unknown>)[list];
  }
  const layers = new Map<string, Node>();
  for (const [key, value] of Object.entries(properties)) {
    const at = parsePropertyPath(component, key);
    const source = at.ok && component.nodes.find((node) => node.id.value === at.targetNodeId.value);
    if (!at.ok || !source) continue;
    const layer = layers.get(source.id.value) ?? { ...structuredClone(source), overrides: {} };
    applyPropertyToNode(layer, at.propName, value);
    layers.set(source.id.value, layer);
  }
  for (const [key, value] of Object.entries(properties)) {
    const at = refersTo(key, value, tokenId) && parsePropertyPath(component, key);
    if (!at || !at.ok) continue;
    const id = at.targetNodeId.value;
    const property = at.propName.slice("token_bindings.".length) as TokenBindingProperty;
    const look = keptLook(document, layers.get(id)!, property);
    // The layer of the component has a token here too: without this it would count again.
    if (component.nodes.find((node) => node.id.value === id)?.token_bindings?.[property]) out[key] = null;
    if (!look) continue;
    layers.set(id, { ...layers.get(id)!, ...(look as Partial<Node>) });
    for (const [name, kept] of Object.entries(keptValues(look, property))) out[key.slice(0, key.length - at.propName.length) + name] = kept;
  }
  return out;
}

/** What instances hold under the token, written out: see `instanceWithout`. */
function instancesWithout(document: Document, token: Token): Array<{ node: Node; component?: Id; rewrite: InstanceRewrite }> {
  const given = (choice: ModeChoice) => itemValues(document, token.id, choice);
  const kept = (layer: Node, property: TokenBindingProperty, choice: ModeChoice) => {
    const look = keptLook(document, layer, property, choice);
    return look && keptValues(look, property);
  };
  return [...document.manifest.pages, ...document.components].flatMap((holder) =>
    holder.nodes.flatMap((node) => {
      const rewrite = instanceWithout(document, node, token.id.value, given, kept);
      return rewrite ? [{ node, component: "root_node_id" in holder ? holder.id : undefined, rewrite }] : [];
    }),
  );
}

/** What deleting tokens changes beyond them: said before the deletion. */
export function tokenDeletionNotes(document: Document, tokenIds: readonly string[]): { changed: string[]; allowed: string[] } {
  const changed = new Set<string>();
  const allowed = new Set<string>();
  for (const token of document.tokens.filter((item) => tokenIds.includes(item.id.value))) {
    for (const { rewrite } of instancesWithout(document, token)) {
      for (const name of rewrite.lost) changed.add(layerWord(name));
      for (const { component, layer } of rewrite.allow) {
        const owner = document.components.find((item) => item.id.value === component.value)!;
        allowed.add(`${owner.name} › ${layerWord(owner.nodes.find((node) => node.id.value === layer)?.name ?? layer)}`);
      }
    }
  }
  return { changed: [...changed], allowed: [...allowed] };
}

/** The components with a variant that uses the token. */
const variantUsers = (document: Document, tokenId: Id): Component[] => document.components.filter((component) => variantUsesToken(component, tokenId));

const itemsOf = ({ fills, strokes, shadows }: SavedStyle) => ({ ...(fills ? { fills } : {}), ...(strokes ? { strokes } : {}), ...(shadows ? { shadows } : {}) });

/** The saved styles with a fill, a stroke or a shadow that takes the token. */
const styleUsers = (document: Document, tokenId: Id): SavedStyle[] => (document.styles ?? []).filter((style) => itemTokenIds(itemsOf(style)).includes(tokenId.value));

/**
 * Who uses a token, read from what is stored: in the document the panels show, a saved style has taken the
 * token off the layers it covers, while the project still holds it there.
 */
export const storedTokenUsage = (document: Document, tokenId: Id): TokenUsage => tokenUsage(storedDocumentOf(document), tokenId);

/** In how many places a token is used that deleting it takes it out of. */
export function tokenUseCount(document: Document, tokenId: Id): number {
  const usage = storedTokenUsage(document, tokenId);
  return usage.aliased_by.length + usage.node_bindings.length + variantUsers(document, tokenId).length + styleUsers(document, tokenId).length;
}

export function deleteTokenCommand(given: {
  document: Document;
  id: string;
  detach?: boolean;
}): TokenCommandResult {
  const input = { ...given, document: storedDocumentOf(given.document) };
  const existing = input.document.tokens.find((t) => t.id.value === input.id);
  if (!existing) {
    return { ok: false, message: translateNow("cmd.token.nieZnalezionoTokenu", { id: input.id }) };
  }
  // Nothing in a release can be detached, so the token stays.
  const released = releasedTokenPlaces(input.document, existing.id);
  if (released.length > 0) {
    const places = released.slice(0, 3).map(({ version, layer }) => `${version}: ${layer}`).join(", ") + (released.length > 3 ? "…" : "");
    return { ok: false, message: translateNow("cmd.token.released", { name: existing.name, places }) };
  }
  const usage = tokenUsage(input.document, existing.id);
  const holders = [...input.document.manifest.pages, ...input.document.components];
  const nodeOf = (id: Id) => holders.flatMap((holder) => holder.nodes).find((item) => item.id.value === id.value);
  const inVariants = variantUsers(input.document, existing.id);
  const inStyles = styleUsers(input.document, existing.id);
  if (tokenUseCount(input.document, existing.id) > 0 && !input.detach) {
    // The first places by name, so that a person can go there: the baseline grid of a frame is easy to miss.
    const named = [
      ...usage.node_bindings.map((ref) => `${layerWord(nodeOf(ref.node_id)?.name ?? ref.node_id.value)}${ref.baseline_grid ? ` – ${translateNow("inspector.baselineGroup")}` : ""}`),
      ...inVariants.map((component) => component.name),
      ...inStyles.map((style) => style.name),
    ];
    const nodeBindings = [named.length, named.slice(0, 3).join(", ") + (named.length > 3 ? "…" : "")].filter(Boolean).join(": ");
    return {
      ok: false,
      message: translateNow("cmd.token.tokenJestUzywanyPowiazanWarstw", { name: existing.name, nodeBindings, aliasedBy: usage.aliased_by.length }),
    };
  }

  const operations: Operation[] = [];
  if (input.detach) {
    for (const component of input.document.components) {
      const uses = (variant: ComponentVariant) => Object.entries(variant.properties).some(([key, value]) => variantValueUses(key, value, input.id));
      if (!component.variants?.some(uses)) continue;
      const variants = component.variants.map((variant) => (uses(variant) ? { ...variant, properties: variantWithout(input.document, component, variant.properties, input.id) } : variant));
      operations.push({ kind: "UpdateComponent", id: component.id, patch: { variants } });
    }
    // One change for each layer: a layer that uses the variable twice keeps both values.
    const kept = new Map<string, { node: Node; patch: NodePatch; component?: Id }>();
    const unbound: Operation[] = [];
    for (const ref of usage.node_bindings) {
      // The references on the items of a surface go together, after what the layer itself binds.
      if (ref.item) continue;
      // An instance keeps the variant it is seen with; the other axes keep their variables.
      if (ref.property === "variant") {
        const found = kept.get(ref.node_id.value);
        const node = found?.node ?? nodeOf(ref.node_id);
        const axis = ref.variant_axis;
        if (!node || !axis) continue;
        const seen = resolveInstance(input.document, nodeOf(ref.node_id)!).variant?.[axis];
        const others = Object.fromEntries(Object.entries(node.variant_tokens ?? {}).filter(([name]) => name !== axis));
        const patch: NodePatch = {
          ...(seen !== undefined ? { variant: { ...node.variant, [axis]: seen } } : {}),
          variant_tokens: Object.keys(others).length > 0 ? others : null,
        };
        kept.set(ref.node_id.value, { node: { ...node, ...(patch as Partial<Node>) }, patch: { ...found?.patch, ...patch }, component: ref.component_id });
        continue;
      }
      // What an instance changed for itself is written out with all it holds, below.
      if (ref.override_key) continue;
      const found = kept.get(ref.node_id.value);
      const node = found?.node ?? nodeOf(ref.node_id);
      const grid = ref.baseline_grid && node?.baseline_grid;
      // The lines stay where they are: the token only says for which text they were measured.
      const patch = grid ? { baseline_grid: { ...grid, typography_token_id: null } } : node && keptLook(input.document, node, ref.property);
      if (node && patch) {
        kept.set(ref.node_id.value, { node: { ...node, ...(patch as Partial<Node>) }, patch: { ...found?.patch, ...patch }, component: ref.component_id });
      }
      if (!grid) {
        unbound.push({
          kind: "BindToken",
          node_id: ref.node_id,
          property: ref.property,
          token_id: null,
        });
      }
    }
    // The references on the items of a surface go into the same change of their layer.
    const itemsGiven = (choice?: ModeChoice) => itemValues(input.document, existing.id, choice);
    const done = new Set<string>();
    for (const ref of usage.node_bindings) {
      if (!ref.item || ref.override_key || done.has(ref.node_id.value)) continue;
      done.add(ref.node_id.value);
      const found = kept.get(ref.node_id.value);
      const node = found?.node ?? nodeOf(ref.node_id);
      if (!node?.surface) continue;
      const patch = { surface: withTokenWrittenOut(node.surface, existing.id.value, ...itemsGiven(modesAt(input.document, node))) };
      kept.set(ref.node_id.value, { node: { ...node, ...patch }, patch: { ...found?.patch, ...patch }, component: ref.component_id });
    }
    const allowed = new Map<string, Set<string>>();
    for (const { node, component, rewrite } of instancesWithout(input.document, existing)) {
      const found = kept.get(node.id.value);
      const patch: NodePatch = { overrides: rewrite.overrides };
      kept.set(node.id.value, { node: { ...(found?.node ?? node), ...patch } as Node, patch: { ...found?.patch, ...patch }, component });
      for (const { component: owner, key } of rewrite.allow) allowed.set(owner.value, (allowed.get(owner.value) ?? new Set()).add(key));
    }
    // A component lets an instance hold what it could change through the variable only.
    for (const [id, keys] of allowed) {
      const owner = input.document.components.find((item) => item.id.value === id)!;
      operations.push({ kind: "UpdateComponent", id: owner.id, patch: { overrides_whitelist: [...owner.overrides_whitelist, ...keys] } });
    }
    for (const [id, { patch, component }] of kept) {
      operations.push(
        component
          ? { kind: "UpdateComponent", id: component, patch: { node_patches: [{ id: { value: id }, patch }] } }
          : { kind: "UpdateNode", id: { value: id }, patch },
      );
    }
    operations.push(...unbound);
    for (const style of inStyles) operations.push({ kind: "UpdateStyle", id: style.id, patch: withTokenWrittenOut(itemsOf(style), existing.id.value, ...itemsGiven()) });
    for (const aliaserId of usage.aliased_by) {
      const aliaser = input.document.tokens.find((t) => t.id.value === aliaserId.value);
      if (!aliaser) continue;
      operations.push({ kind: "UpdateToken", id: aliaser.id, patch: withoutReference(input.document, aliaser, input.id) });
    }
  }
  operations.push({ kind: "DeleteToken", id: existing.id });
  return {
    ok: true,
    tokenId: existing.id.value,
    batch: batch(input.document, operations),
  };
}

export function setArtworkThemeCommand(input: {
  document: Document;
  theme: ArtworkTheme;
}): TokenCommandResult {
  return {
    ok: true,
    batch: batch(input.document, [{ kind: "SetArtworkTheme", theme: input.theme }]),
  };
}

export function bindNodeTokenCommand(input: {
  document: Document;
  pageId: string;
  nodeId: string;
  property: TokenBindingProperty;
  tokenId: string | null;
  overrideKey?: string | null;
}): TokenCommandResult {
  const page = input.document.manifest.pages.find((p) => p.id.value === input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.token.stronaNieNalezyDoDokumentu", { pageId: input.pageId }) };
  }
  const node = page.nodes.find((n) => n.id.value === input.nodeId);
  if (!node) {
    return { ok: false, message: translateNow("cmd.token.warstwaNieIstniejeNaTej", { nodeId: input.nodeId }) };
  }
  const kept = input.tokenId === null && !input.overrideKey ? keptLook(input.document, node, input.property) : null;
  return {
    ok: true,
    batch: batch(input.document, [
      ...(kept ? [{ kind: "UpdateNode" as const, id: node.id, patch: kept }] : []),
      {
        kind: "BindToken",
        node_id: { value: input.nodeId },
        property: input.property,
        token_id: input.tokenId ? { value: input.tokenId } : null,
        ...(input.overrideKey ? { override_key: input.overrideKey } : {}),
      },
    ]),
  };
}

export function evaluateColorContrast(
  fg: ColorValue,
  bg: ColorValue,
): { ratio: number; level: "AAA" | "AA" | "AA Large" | "Low" } {
  const ratio = contrastRatio(fg, bg);
  const level = ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA Large" : "Low";
  return { ratio, level };
}
