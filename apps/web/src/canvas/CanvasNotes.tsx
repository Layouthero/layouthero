import * as React from "react";
import type { Page } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";

/** A sentence for each report of the engine that has one; the rest share `viewport.note.other`. */
const SENTENCES: Readonly<Record<string, MessageKey>> = {
  MISSING_GLYPH: "viewport.note.missingGlyph",
  FONT_FALLBACK: "viewport.note.fontFallback",
  FONT_SUBSTITUTED: "viewport.note.fontSubstituted",
  UNSUPPORTED_FONT: "viewport.note.fontUnknown",
  TEXT_SHAPE_FAILED: "viewport.note.textFailed",
  MISSING_TEXT_CONTENT: "viewport.note.textEmpty",
  BLUR_PREVIEW_REDUCED: "viewport.note.blur",
  UNSUPPORTED_BLEND_MODE: "viewport.note.blend",
  UNSUPPORTED_ASSET: "viewport.note.picture",
  INVALID_OVERRIDE: "viewport.note.override",
  ORPHANED_OVERRIDE: "viewport.note.override",
  INVALID_SLOT_FILL: "viewport.note.override",
  COMPONENT_CYCLE: "viewport.note.cycle",
  INVALID_VARIANT: "viewport.note.variant",
  MISSING_SOURCE: "viewport.note.source",
};

/** How many layers one note names. */
const NAMED = 4;

export interface CanvasNote {
  sentence: MessageKey;
  layers: { id: string; name: string }[];
}

/** What the engine says about the drawing, one note for each kind. That a hidden layer is not drawn is no news. */
export function canvasNotes(page: Page, diagnostics: readonly RendererDiagnostic[]): CanvasNote[] {
  const notes = new Map<MessageKey, CanvasNote>();
  const names = new Map(page.nodes.map((node) => [node.id.value, node.name]));
  for (const item of diagnostics) {
    if (item.code === "NOT_PAINTED_HIDDEN") continue;
    const sentence = SENTENCES[item.code] ?? "viewport.note.other";
    const note = notes.get(sentence) ?? { sentence, layers: [] };
    notes.set(sentence, note);
    // A layer inside an instance is reported as "instance/layer"; the instance is what can be shown.
    const id = item.nodeId && !names.has(item.nodeId) ? item.nodeId.split("/")[0]! : item.nodeId;
    if (id && names.has(id) && !note.layers.some((layer) => layer.id === id)) note.layers.push({ id, name: names.get(id)! });
  }
  return [...notes.values()];
}

/** The notes about the drawing: what is different, on which layers, and the exact report of the engine behind it. */
export const CanvasNotes: React.FC<{
  page: Page;
  diagnostics: readonly RendererDiagnostic[];
  onShow: (nodeId: string) => void;
}> = ({ page, diagnostics, onShow }) => {
  const { t } = useI18n();
  const notes = React.useMemo(() => canvasNotes(page, diagnostics), [page, diagnostics]);
  if (notes.length === 0) return null;
  const report = diagnostics
    .filter((item) => item.code !== "NOT_PAINTED_HIDDEN")
    .map((item) => `${item.code}${item.nodeId ? ` (${item.nodeId})` : ""}: ${item.message}`)
    .join("\n");
  return (
    <details className="lh-canvas-diagnostics" data-testid="canvas-notes">
      <summary>{t("viewport.diagnostics", { count: notes.length })}</summary>
      <ul>
        {notes.map((note) => (
          <li key={note.sentence}>
            <p>{t(note.sentence)}</p>
            {note.layers.length > 0 ? (
              <p>
                {note.layers.slice(0, NAMED).map((layer) => (
                  <button key={layer.id} type="button" className="lh-link-button" aria-label={t("viewport.note.show", { name: layer.name })} onClick={() => onShow(layer.id)}>
                    {layer.name}
                  </button>
                ))}
                {note.layers.length > NAMED ? <span>{t("viewport.note.more", { count: note.layers.length - NAMED })}</span> : null}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <TechnicalDetails text={report} />
    </details>
  );
};
