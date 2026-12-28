// The core has no interface language and says what went wrong in English. A person reads it in theirs:
// the `core.*` texts of the English catalog are the sentences of the core, with its values as placeholders.
import { en } from "./en.ts";
import type { MessageKey } from "./pl.ts";
import { getLocaleSnapshot, translate, type Locale } from "./index.ts";

const patterns = Object.entries(en)
  .filter(([key]) => key.startsWith("core."))
  .map(([key, template]) => {
    const source = template
      .split(/\{(\w+)\}/)
      .map((part, index) => (index % 2 ? `(?<${part}>.+?)` : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
      .join("");
    return [key as MessageKey, new RegExp(`^${source}$`)] as const;
  });

/** A message of the core in the language of the interface; nothing for one this app does not know. */
export function knownCoreMessage(message: string, locale: Locale = getLocaleSnapshot()): string | undefined {
  for (const [key, pattern] of patterns) {
    const found = pattern.exec(message);
    if (!found) continue;
    const values: Record<string, string> = { ...found.groups };
    // Polish writes a decimal comma.
    if (locale === "pl" && values.megapixels) values.megapixels = values.megapixels.replace(".", ",");
    return translate(locale, key, values);
  }
  return undefined;
}

/** The same; a message this app does not know is shown as it came. */
export function coreMessageText(message: string, locale: Locale = getLocaleSnapshot()): string {
  return knownCoreMessage(message, locale) ?? message;
}
