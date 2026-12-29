// V5-F11 (0.4.10): what a paste of a style says, in one message: what was pasted, which layers were left out, what
// they did not take, what this project does not have and which saved styles came off. Names only, no ids.
import type { ApplyStylePlan } from "@layouthero/core";
import { getLocaleSnapshot, translate, type MessageKey, type MessageParams } from "../i18n/index.ts";
import type { NoticeLevel } from "./useEditorSession.ts";

/** The words for a code of `skipped`. A style that stays behind is named with the missing names instead. */
function partWords(code: string): MessageKey | null {
  if (code === "style" || code === "effect_style") return null;
  if (code.startsWith("text.")) return "pasteNote.textStyle";
  if (code.startsWith("token_bindings.") || code === "surface.tokens") return "pasteNote.variables";
  const words: Record<string, MessageKey> = {
    paint: "pasteNote.paint",
    "surface.fills": "pasteNote.fills",
    "surface.strokes": "pasteNote.strokes",
    "surface.strokes.sides": "pasteNote.strokeSides",
    "surface.strokes.dash": "pasteNote.strokeDashes",
    "surface.shadows": "pasteNote.shadows",
    "surface.shadows.spread": "pasteNote.shadowSpread",
    "surface.shadows.behind": "pasteNote.shadowBehind",
    "surface.blur": "pasteNote.blur",
    "surface.blur.background": "pasteNote.backgroundBlur",
    "surface.blend": "pasteNote.blend",
    "surface.corners": "pasteNote.corners",
    opacity: "pasteNote.opacity",
    clip_content: "pasteNote.clip",
    picture: "pasteNote.picture",
    saved_style: "pasteNote.savedStyle",
  };
  return words[code] ?? "pasteNote.other";
}

const unique = (values: readonly string[]): string[] => [...new Set(values)];

export function pasteStyleMessage(plan: ApplyStylePlan): { text: string; level: NoticeLevel } {
  const tr = (key: MessageKey, params?: MessageParams) => translate(getLocaleSnapshot(), key, params);
  const pasted = plan.operations.length > 0;
  const skipped = unique(plan.applications.flatMap((application) => application.skipped).flatMap((code) => partWords(code) ?? []).map((key) => tr(key)));
  const missing = unique(plan.applications.flatMap((application) => application.missing));
  const detached = unique(plan.applications.flatMap((application) => application.detached));
  const sentences = [
    pasted ? tr("clip.stylePasted") : tr("clip.styleNotPasted"),
    plan.left.locked > 0 ? tr("clip.leftLocked", { n: plan.left.locked }) : "",
    plan.left.hidden > 0 ? tr("clip.leftHidden", { n: plan.left.hidden }) : "",
    skipped.length > 0 ? tr("clip.notTaken", { parts: skipped.join(", ") }) : "",
    missing.length > 0 ? tr("clip.notHere", { names: missing.join(", ") }) : "",
    detached.length > 0 ? tr("clip.detached", { names: detached.join(", ") }) : "",
  ];
  return { text: sentences.filter(Boolean).join(" "), level: pasted ? "done" : "info" };
}
