// The license file an export with icons carries: the text of every set it holds a drawing of. A drawing is
// the set's whether or not somebody has edited it since, so a record that was turned into paths counts too.
import { ICON_LICENSE_TEXTS, iconOf, type Document, type IconRef } from "@layouthero/core";
import { expandInstances } from "./expandInstances";

export const ICON_NOTICE_PATH = "icons/LICENSE.txt";

/** The records of the icons an export of `source` draws, instance overrides included. */
function drawnIcons(source: Document): IconRef[] {
  return expandInstances(source).document.manifest.pages.flatMap((page) => page.nodes.flatMap((node) => iconOf(node) ?? []));
}

/** Null without icons. */
export function iconNotice(source: Document): string | null {
  const records = drawnIcons(source);
  if (records.length === 0) return null;
  const sets = [...new Set(records.map((record) => record.set))].sort();
  const parts = sets.map((set) => {
    const own = records.filter((record) => record.set === set);
    const known = ICON_LICENSE_TEXTS[set];
    const list = [...new Set(own.map((record) => `${record.name} (${record.license}, ${record.version})`))].sort();
    return [known?.title ?? set, "", ...list, "", known?.text.trimEnd() ?? "The license text of this set is not part of this program."].join("\n");
  });
  return `Icons in this export\n\n${parts.join("\n\n----\n\n")}\n`;
}

/** The notice as an entry of an export: none without icons. */
export function iconNoticeFiles(source: Document): Array<{ path: string; content: string }> {
  const content = iconNotice(source);
  return content === null ? [] : [{ path: ICON_NOTICE_PATH, content }];
}
