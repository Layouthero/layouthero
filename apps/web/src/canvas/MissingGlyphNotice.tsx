import * as React from "react";
import { TriangleAlert, X } from "lucide-react";
import type { Page } from "@layouthero/core";
import type { RendererDiagnostic } from "@layouthero/renderer";
import { useI18n } from "../i18n/index.ts";

/** How many different characters the notice writes out. */
const SHOWN = 8;

export interface MissingGlyphs {
  /** Layers of the page with such characters, in the order of the page. */
  nodeIds: string[];
  /** Name of the first of them. */
  layer: string;
  /** Different characters no bundled font has, in the order they are met. */
  characters: string[];
}

/** The characters of a page that the engine drew as empty boxes, from its own report. */
export function missingGlyphsOf(page: Page, diagnostics: readonly RendererDiagnostic[]): MissingGlyphs | null {
  const nodeIds: string[] = [];
  const characters = new Set<string>();
  let layer = "";
  const reported = new Map(diagnostics.filter((item) => item.code === "MISSING_GLYPH").map((item) => [item.nodeId, item]));
  if (reported.size === 0) return null;
  for (const node of page.nodes) {
    const item = reported.get(node.id.value);
    if (!item) continue;
    if (nodeIds.length === 0) layer = node.name;
    nodeIds.push(node.id.value);
    // The engine counts characters, not UTF-16 units.
    const text = [...(node.text?.characters ?? "")];
    for (const range of item.ranges ?? []) {
      for (const character of text.slice(range.start, range.end)) characters.add(character);
    }
  }
  return nodeIds.length > 0 ? { nodeIds, layer, characters: [...characters] } : null;
}

/**
 * P2-B-14: says that a character has no font here, as soon as it is on the canvas. The boxes in its
 * place are also in the PNG, so it must not be a surprise after the export. One line among the tools
 * above the canvas, so it does not lie on the layer it is about.
 */
export const MissingGlyphNotice: React.FC<{
  page: Page;
  diagnostics: readonly RendererDiagnostic[];
  onShow: (nodeId: string) => void;
}> = ({ page, diagnostics, onShow }) => {
  const { t } = useI18n();
  const missing = React.useMemo(() => missingGlyphsOf(page, diagnostics), [page, diagnostics]);
  const [closed, setClosed] = React.useState("");
  const [shown, setShown] = React.useState(0);
  if (!missing) return null;
  const key = `${missing.nodeIds.join(" ")}|${missing.characters.join("")}`;
  if (closed === key) return null;
  const characters = missing.characters.slice(0, SHOWN).join(" ") + (missing.characters.length > SHOWN ? " …" : "");
  const count = missing.nodeIds.length;
  const whole = `${t("viewport.missingGlyphs", { characters })} ${count === 1 ? t("viewport.missingGlyphs.layer", { layer: missing.layer }) : t("viewport.missingGlyphs.layers", { count })}`;
  return (
    <div className="lh-canvas-glyph-note" role="status" data-testid="canvas-missing-glyphs">
      <TriangleAlert size={16} aria-hidden="true" />
      <p title={whole}>
        <span aria-hidden="true">{t("viewport.missingGlyphs.short", { count: missing.characters.length })}</span>
        <span className="lh-sr-only">{whole}</span>
      </p>
      <button
        type="button"
        className="lh-button lh-button--compact"
        aria-label={count === 1 ? t("viewport.missingGlyphs.show") : t("viewport.missingGlyphs.showNext")}
        onClick={() => {
          onShow(missing.nodeIds[shown % count]!);
          setShown(shown + 1);
        }}
      >
        {t("viewport.missingGlyphs.go")}
      </button>
      <button
        type="button"
        className="lh-icon-btn"
        aria-label={t("viewport.missingGlyphs.close")}
        onClick={() => setClosed(key)}
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
};
