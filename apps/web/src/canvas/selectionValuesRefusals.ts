import type { ReplaceRefusalReason } from "@layouthero/core";
import type { MessageKey, MessageParams } from "../i18n/index.ts";

type Translate = (key: MessageKey, params?: MessageParams) => string;

const REFUSAL_KEYS: Record<ReplaceRefusalReason, MessageKey> = {
  no_places: "selectionValues.refusal.no_places",
  unknown_layer: "selectionValues.refusal.unknown_layer",
  unknown_place: "selectionValues.refusal.unknown_place",
  in_instance: "selectionValues.refusal.in_instance",
  locked: "selectionValues.refusal.locked",
  hidden: "selectionValues.refusal.hidden",
  mixed_kinds: "selectionValues.refusal.mixed_kinds",
  value_out_of_range: "selectionValues.refusal.value_out_of_range",
  unknown_token: "selectionValues.refusal.unknown_token",
  token_kind: "selectionValues.refusal.token_kind",
  runs_cannot_bind: "selectionValues.refusal.runs_cannot_bind",
  range_cannot_bind: "selectionValues.refusal.range_cannot_bind",
  unknown_font: "selectionValues.refusal.unknown_font",
};

/**
 * Why `replaceValue` refused, in words for a person. The core's reason code and message never
 * reach the panel; the layer is named when the refusal is about one layer.
 */
export function refusalText(reason: ReplaceRefusalReason, layerName: string, translate: Translate): string {
  return translate(REFUSAL_KEYS[reason], { layer: layerName });
}
