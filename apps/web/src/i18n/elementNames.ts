// The words the interface has for the tags and roles of a layer (`export.elements.1`).
import type { ElementRole, ElementTag } from "@layouthero/core";
import type { MessageKey, MessageParams } from "./index.ts";

type Translate = (key: MessageKey, params?: MessageParams) => string;

/** "Heading 1", "Navigation". A tag without a word, such as `search`, is a role. */
export const elementName = (t: Translate, tag: ElementTag | ElementRole | "search"): string => {
  const level = /^h([1-6])$/.exec(tag)?.[1];
  return level ? t("element.tag.heading", { level }) : t(`element.tag.${tag}` as MessageKey);
};

/** "Heading 1 (h1)": the word, and what stands in the code. */
export const tagChoiceName = (t: Translate, tag: ElementTag): string => `${elementName(t, tag)} (${tag})`;

export const roleName = (t: Translate, role: ElementRole): string => t(`element.role.${role}` as MessageKey);

/** The short mark of a layer row and of the outline: `H1`, `nav`. */
export const elementMarkText = (tag: string): string => (/^h[1-6]$/.test(tag) ? tag.toUpperCase() : tag);
