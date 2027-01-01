/** The groups of the commands, in the order of a list of keys. */
export type KeymapGroup = "tools" | "layers" | "edit" | "view" | "arrows";

/** Where a person looks for a command: the tools, the edit menu, the order and place of layers, the view. */
const GROUP_OF: ReadonlyArray<readonly [KeymapGroup, RegExp]> = [
  ["tools", /^(select|frame|rect|ellipse|line|arrow|polygon|star|text|hand|shape|pen|pencil|slice)$/],
  ["view", /^(outline|pixel-snap|preview-|zoom-|fit-|show-only$|next-frame$|previous-frame$|layers$|token-values$|selection-values$|inspector$|toggle-(left-panel|right-panel|focus|grids|guides)|reset-layout|search-projects|palette|history)/],
  ["edit", /^(undo|redo|save|open-file|reset-to-text-style|copy|cut|paste|insert-(arrow|polygon|star)$|swap-paint|select-|duplicate|delete|export-picture)/],
  // Moving and resizing with the arrows stand together: sixteen rows that would swell any other group.
  ["arrows", /^(nudge|resize)-/],
  ["layers", /^(group|ungroup|frame-selection|area-from-selection|auto-layout|create-component|insert-component|update-component|edit-component|toggle-(visible|locked)|stack-|align-|distribute-|rotate-|tidy-up$|pack-layers$|arrange-by-links$|hug-content$|fill-parent$)/],
];
export function keymapGroup(id: string): KeymapGroup | null {
  return GROUP_OF.find(([, pattern]) => pattern.test(id))?.[0] ?? null;
}
