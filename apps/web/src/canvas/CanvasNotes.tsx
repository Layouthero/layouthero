import * as React from "react";
import type { Document, Page } from "@layouthero/core";
import { layersLeftOut, reportedLayer, type RendererDiagnostic, type RendererScene } from "@layouthero/renderer";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { ReplaceFontsContext } from "./projectFontsContext.ts";

/** A sentence for each report of the engine that has one; the rest share `viewport.note.other`. */
const SENTENCES: Readonly<Record<string, MessageKey>> = {
  MISSING_GLYPH: "viewport.note.missingGlyph",
  CJK_FONT_MISSING: "viewport.note.cjkFont",
  EMOJI_FONT_MISSING: "viewport.note.emojiFont",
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

/** The notes that "Replace missing fonts" can answer. */
const ABOUT_A_MISSING_FONT: ReadonlySet<MessageKey> = new Set<MessageKey>(["viewport.note.fontSubstituted", "viewport.note.fontUnknown"]);

/** How many layers one note names. */
const NAMED = 4;

export interface CanvasNote {
  sentence: MessageKey;
  layers: { id: string; name: string }[];
}

/** What the engine says about the drawing, one note for each kind. That a hidden layer is not drawn is no news. */
export function canvasNotes(page: Page, diagnostics: readonly RendererDiagnostic[], drawn: RendererScene["nodes"] = []): CanvasNote[] {
  const notes = new Map<MessageKey, CanvasNote>();
  const names = new Map(page.nodes.map((node) => [node.id.value, node.name]));
  const gone = new Set(layersLeftOut({ manifest: { pages: [page] } } as Document, { nodes: drawn, diagnostics: [...diagnostics] }).map((layer) => layer.id));
  for (const item of diagnostics) {
    if (item.code === "NOT_PAINTED_HIDDEN") continue;
    // A report without its own sentence that took a layer away must not say the drawing is unchanged.
    // A layer inside an instance is reported as a part of it; the instance is what can be shown.
    const id = item.nodeId ? reportedLayer(item.nodeId, (known) => names.has(known)) : null;
    const sentence = SENTENCES[item.code] ?? (gone.has(id ?? "") ? "viewport.note.leftOut" : "viewport.note.other");
    const note = notes.get(sentence) ?? { sentence, layers: [] };
    notes.set(sentence, note);
    if (id && names.has(id) && !note.layers.some((layer) => layer.id === id)) note.layers.push({ id, name: names.get(id)! });
  }
  return [...notes.values()];
}

/** The notes about the drawing: what is different, on which layers, and the exact report of the engine behind it. */
export const CanvasNotes: React.FC<{
  page: Page;
  diagnostics: readonly RendererDiagnostic[];
  nodes: RendererScene["nodes"];
  onShow: (nodeId: string) => void;
}> = ({ page, diagnostics, nodes, onShow }) => {
  const { t } = useI18n();
  const replaceFonts = React.useContext(ReplaceFontsContext);
  const notes = React.useMemo(() => canvasNotes(page, diagnostics, nodes), [page, diagnostics, nodes]);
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
                    {layerLabel(layer.name)}
                  </button>
                ))}
                {note.layers.length > NAMED ? <span>{t("viewport.note.more", { count: note.layers.length - NAMED })}</span> : null}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {replaceFonts && notes.some((note) => ABOUT_A_MISSING_FONT.has(note.sentence)) ? (
        <button type="button" className="lh-link-button" onClick={replaceFonts}>
          {t("replaceFonts.open")}
        </button>
      ) : null}
      <TechnicalDetails text={report} />
    </details>
  );
};
