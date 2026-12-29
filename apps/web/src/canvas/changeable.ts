// V5-F11: an edit of many layers never changes a locked or hidden one. Every such edit splits its layers here,
// changes the first list in one batch and says how many the second one holds.

import type { Page } from "@layouthero/core";
import { translateCount, type Locale } from "../i18n/index.ts";
import { byId } from "./byId.ts";
import { selectionBlockIn } from "./selection.ts";

export interface Changeable {
  /** The layers an edit may change, in the order given. */
  ids: string[];
  /** Locked or hidden, or in a locked or hidden frame or group. */
  leftOut: string[];
}

export function splitChangeable(page: Page, chosen: readonly string[]): Changeable {
  const nodes = byId(page.nodes);
  const ids: string[] = [];
  const leftOut: string[] = [];
  for (const id of new Set(chosen)) (selectionBlockIn(nodes, id).ok ? ids : leftOut).push(id);
  return { ids, leftOut };
}

/**
 * The same for "hide": a hidden layer can be hidden again, so only locked ones, and those in a locked frame or
 * group, are left out. One layer alone is not split: hiding it is asked for by name.
 */
export function splitHideable(page: Page, chosen: readonly string[]): Changeable {
  const ids = [...new Set(chosen)];
  if (ids.length < 2) return { ids, leftOut: [] };
  const nodes = byId(page.nodes);
  const locked = (id: string): boolean => {
    const seen = new Set<string>();
    for (let node = nodes.get(id); node && !seen.has(node.id.value); node = node.parent_id ? nodes.get(node.parent_id.value) : undefined) {
      if (node.locked) return true;
      seen.add(node.id.value);
    }
    return false;
  };
  return { ids: ids.filter((id) => !locked(id)), leftOut: ids.filter(locked) };
}

/**
 * What the next press of "hide or show" or "lock or unlock" does with the chosen layers. One answer for all of
 * them: hide or lock while one is not, else show or unlock. Whether to hide is asked of the layers that can be
 * hidden only, or a locked visible one would keep the answer at "hide" for ever.
 */
export function flagToggle(page: Page, chosen: readonly string[], field: "locked" | "visible"): Changeable & { value: boolean } {
  const nodes = byId(page.nodes);
  const ids = chosen.filter((id) => nodes.has(id));
  if (field === "locked") return { ids, leftOut: [], value: ids.some((id) => !nodes.get(id)!.locked) };
  const hideable = splitHideable(page, ids);
  const value = !(hideable.ids.length > 0 ? hideable.ids : ids).some((id) => nodes.get(id)!.visible);
  // Lock, unlock and show exist to change locked layers; only hiding leaves them as they are.
  return value ? { ids, leftOut: [], value } : { ...hideable, value };
}

/** "1 locked or hidden layer was left out." */
export const leftOutText = (locale: Locale, count: number): string => translateCount(locale, "select.leftOut", count);

/** `message`, with what was left out after it. */
export const withLeftOut = (locale: Locale, message: string, count: number): string => (count > 0 ? `${message} ${leftOutText(locale, count)}` : message);
