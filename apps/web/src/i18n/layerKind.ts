import type { MessageKey, MessageParams } from "./index.ts";

type Translate = (key: MessageKey, params?: MessageParams) => string;
type RowState = { context?: boolean; locked?: boolean; hidden?: boolean; sourceOf?: string | null; slot?: string | null; mark?: string | null };

const KINDS = new Set(["frame", "group", "rect", "ellipse", "text", "image", "instance", "path"]);

/** The kind of a layer in the language of the interface. A kind without a word stays as it is stored. */
export const layerKindText = (t: Translate, kind: string): string => (KINDS.has(kind) ? t(`layer.kind.${kind}` as MessageKey) : kind);

/** The states of a layer row that are worth a word: outside the search, locked, hidden. Empty when there is none. */
export const layerFlagsText = (t: Translate, row: RowState): string =>
  [row.context && t("layer.flag.context"), row.locked && t("layer.flag.locked"), row.hidden && t("layer.flag.hidden")].filter(Boolean).join(", ");

/** What a layer row is called: name, kind, what it is in the code, the component it is the source of, and states. */
export const layerRowText = (t: Translate, row: RowState & { name: string; kind: string }): string =>
  [row.name, layerKindText(t, row.kind), row.mark, row.sourceOf && t("layer.sourceOf", { name: row.sourceOf }), row.slot && t("layer.slotOf", { name: row.slot }), layerFlagsText(t, row)].filter(Boolean).join(", ");
