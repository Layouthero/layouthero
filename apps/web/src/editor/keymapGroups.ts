/** The groups of the commands, in the order of a list of keys. */
export type KeymapGroup = "tools" | "layers" | "edit" | "view";

/** Where a person looks for a command: the tools, the edit menu, the order and place of layers, the view. */
const GROUP_OF: ReadonlyArray<readonly [KeymapGroup, RegExp]> = [
  ["tools", /^(select|frame|rect|ellipse|line|text|hand|shape|pen|slice)$/],
  ["view", /^(outline|pixel-snap|preview-|zoom-|fit-|layers$|token-values$|inspector$|toggle-(left-panel|right-panel|focus|grids|guides)|reset-layout|search-projects|palette|history)/],
  ["edit", /^(undo|redo|save|open-file|copy|cut|paste|swap-paint|select-all|duplicate|delete|export-picture|hug-content$|fill-parent$)/],
  ["layers", /^(group|ungroup|frame-selection|area-from-selection|auto-layout|create-component|insert-component|update-component|edit-component|toggle-(visible|locked)|stack-|align-|distribute-|rotate-|nudge-|tidy-up$|pack-layers$|arrange-by-links$)/],
];
export function keymapGroup(id: string): KeymapGroup | null {
  return GROUP_OF.find(([, pattern]) => pattern.test(id))?.[0] ?? null;
}
