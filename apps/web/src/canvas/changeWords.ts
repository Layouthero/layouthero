import type { Component, Document } from "@layouthero/core";
import { migrationReasonText, type MigrationReason } from "../i18n/migrationReasons.ts";
import { keyInWords, type Translate } from "./pushWords.ts";

/** How many changes a line names before it only counts the rest. */
const NAMED = 5;

/** A stored key of an instance's own change in words. A name of a property that is gone stays; an id never shows. */
export function changeName(t: Translate, document: Document, component: Component, key: string, values: Record<string, unknown> = {}): string {
  const words = keyInWords(t, document, component, key, values);
  const nameless = words === t("instPush.field.field");
  return nameless && !/[./]/.test(key) && !/-[0-9a-f]{8}/i.test(key) ? t("instPush.property", { name: key }) : words;
}

/** Why a change cannot go over to another component, as one sentence without keys or ids. */
export function refusedChangeText(t: Translate, document: Document, component: Component, refused: MigrationReason, values?: Record<string, unknown>): string {
  const key = /^override\.(.+)$/.exec(refused.field ?? "")?.[1];
  const field = key === undefined ? undefined : changeName(t, document, component, key, values);
  return migrationReasonText(field === undefined ? refused : { ...refused, field, params: { ...refused.params, field } });
}

/** "Size: M, State: Hover", or a dash for an instance without choices. */
export function choicesText(choices: Record<string, string>): string {
  return Object.entries(choices).map(([axis, value]) => `${axis}: ${value}`).join(", ") || "—";
}

/** The names of an instance's own changes in one line, or null when it has none. */
export function changesText(t: Translate, document: Document, component: Component, values: Record<string, unknown>): string | null {
  const names = [...new Set(Object.keys(values).map((key) => changeName(t, document, component, key, values)))];
  if (names.length === 0) return null;
  const shown = names.slice(0, NAMED).join(", ");
  return names.length > NAMED ? t("cmdErr.slot.more", { names: shown, count: names.length - NAMED }) : shown;
}
