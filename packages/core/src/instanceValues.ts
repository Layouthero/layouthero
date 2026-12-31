// The tokens, pictures and saved styles inside an instance's values (`overrides`).
// A value is read by the property its key ends in, nested paths included: `box.surface.fills`,
// `inner/box.surface.fills` and `pic.asset_ref` all end in their property. Mirrors `instance_values.rs`.

/**
 * The property a key ends in: after the last `/`, after the first `.` (the layer id). The main layer may be named
 * without its id: a look key such as `surface.fills` is its own property.
 */
export function overrideProperty(key: string): string {
  const last = key.slice(key.lastIndexOf("/") + 1);
  if (LOOK_PROPERTIES.has(last)) return last;
  const dot = last.indexOf(".");
  return dot < 0 ? last : last.slice(dot + 1);
}

/** The look keys of 0.3.6: the properties an own look value is set under. */
export const LOOK_PROPERTIES: ReadonlySet<string> = new Set([
  "surface.fills",
  "surface.strokes",
  "surface.shadows",
  "surface.blur",
  "surface.more_blur",
  "asset_ref",
  "style",
  "effect_style",
]);

export interface InstanceValueUses {
  tokens: string[];
  assets: string[];
  styles: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The tokens, pictures and styles one value holds, at any depth. */
export function valueUses(value: unknown): { tokens: string[]; assets: string[] } {
  const tokens = new Set<string>();
  const assets = new Set<string>();
  const walk = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const child of item) walk(child);
      return;
    }
    if (!isRecord(item)) return;
    for (const [key, child] of Object.entries(item)) {
      if (typeof child === "string") {
        if (key === "token_id" || key === "color_token" || key === "width_token") tokens.add(child);
        else if (key === "asset_ref" && child.length > 0) assets.add(child);
      }
      walk(child);
    }
  };
  walk(value);
  return { tokens: [...tokens], assets: [...assets] };
}

/**
 * The tokens, pictures and saved styles an instance's values hold, by the property each key ends in.
 * A `style` or `effect_style` value that is a string names a saved style; the other values are read
 * at any depth for token and picture references.
 */
export function instanceValueUses(overrides: Record<string, unknown>): InstanceValueUses {
  const tokens = new Set<string>();
  const assets = new Set<string>();
  const styles = new Set<string>();
  for (const [key, value] of Object.entries(overrides)) {
    const property = overrideProperty(key);
    if ((property === "style" || property === "effect_style") && typeof value === "string") styles.add(value);
    if (property === "asset_ref" && typeof value === "string" && value.length > 0) assets.add(value);
    const uses = valueUses(value);
    for (const id of uses.tokens) tokens.add(id);
    for (const id of uses.assets) assets.add(id);
  }
  return { tokens: [...tokens], assets: [...assets], styles: [...styles] };
}

/**
 * Like `instanceValueUses`, but only for the look keys of 0.3.6. For places whose answer must not
 * change for a file that has no new keys (archive dependencies).
 */
export function lookValueUses(overrides: Record<string, unknown>): InstanceValueUses {
  return instanceValueUses(Object.fromEntries(Object.entries(overrides).filter(([key]) => LOOK_PROPERTIES.has(overrideProperty(key)))));
}
