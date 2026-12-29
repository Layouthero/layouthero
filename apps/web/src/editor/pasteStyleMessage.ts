// What a paste of a style says: what was pasted, what a layer did not take and what this project does not have.
// Names only, no codes or ids.
import type { ApplyStylePlan } from "@layouthero/core";
import { getLocaleSnapshot, translate, type MessageKey, type MessageParams } from "../i18n/index.ts";
import type { NoticeLevel } from "./useEditorSession.ts";

/** The words for a code of `skipped`. A style that stays behind is named with the missing names instead. */
function partWords(code: string): MessageKey | null {
  if (code === "style" || code === "effect_style") return null;
  if (code.startsWith("text.")) return "pasteNote.textStyle";
  if (code.startsWith("token_bindings.") || code === "surface.tokens") return "pasteNote.variables";
  const words: Record<string, MessageKey> = {
    "surface.fills": "pasteNote.fills",
    "surface.strokes": "pasteNote.strokes",
    "surface.strokes.sides": "pasteNote.strokeSides",
    "surface.strokes.dash": "pasteNote.strokeDashes",
    "surface.shadows": "pasteNote.shadows",
    "surface.shadows.spread": "pasteNote.shadowSpread",
    "surface.shadows.behind": "pasteNote.shadowBehind",
    "surface.blur": "pasteNote.blur",
    "surface.blur.background": "pasteNote.backgroundBlur",
  };
  return words[code] ?? "pasteNote.other";
}

const unique = (values: readonly string[]): string[] => [...new Set(values)];

export function pasteStyleMessage(plan: ApplyStylePlan): { text: string; level: NoticeLevel } {
  const tr = (key: MessageKey, params?: MessageParams) => translate(getLocaleSnapshot(), key, params);
  const pasted = plan.operations.length > 0;
  const skipped = unique(plan.applications.flatMap((application) => application.skipped).flatMap((code) => partWords(code) ?? []).map((key) => tr(key)));
  const missing = unique(plan.applications.flatMap((application) => application.missing));
  const sentences = [
    pasted ? tr("clip.stylePasted") : tr("clip.styleNotPasted"),
    skipped.length > 0 ? tr("clip.notTaken", { parts: skipped.join(", ") }) : "",
    missing.length > 0 ? tr("clip.notHere", { names: missing.join(", ") }) : "",
  ];
  return { text: sentences.filter(Boolean).join(" "), level: pasted ? "done" : "info" };
}
