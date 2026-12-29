// V5-F11 (0.4.10): "Paste parts…". The list holds only what the copied style holds; what the chosen layers cannot
// take is said here, before anything changes. Layout and sizes start unticked.
import * as React from "react";
import { LOOK_STYLE_PARTS, type StylePart, type StyleTargetGaps } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { EditorDialog } from "./EditorDialog.tsx";

export const STYLE_PART_NAMES: Readonly<Record<StylePart, MessageKey>> = {
  fill: "surface.fills.heading",
  stroke: "surface.strokes.heading",
  shadows: "surface.shadows",
  blur: "surface.blur",
  blend: "surface.blend",
  corners: "surface.corners",
  opacity: "pasteParts.opacity",
  clip: "inspector.clipContent",
  typography: "pasteParts.typography",
  layout: "pasteParts.layout",
};

export function PasteStyleDialog({ parts, gaps, layers, onPaste, onClose }: {
  parts: readonly StylePart[];
  gaps: StyleTargetGaps;
  /** How many layers are chosen. */
  layers: number;
  onPaste: (parts: ReadonlySet<StylePart>) => void;
  onClose: () => void;
}): React.ReactNode {
  const { t } = useI18n();
  const id = React.useId();
  const [ticked, setTicked] = React.useState<ReadonlySet<StylePart>>(() => new Set(parts.filter((part) => LOOK_STYLE_PARTS.has(part))));
  const gap = (part: StylePart): string | null => {
    const found = gaps[part];
    if (!found) return null;
    if (layers === 1) return t(found.none > 0 ? "pasteParts.none" : "pasteParts.partly");
    return [
      found.none > 0 ? t("pasteParts.noneOf", { n: found.none, total: layers }) : null,
      found.partly > 0 ? t("pasteParts.partlyOf", { n: found.partly, total: layers }) : null,
    ].filter(Boolean).join(" ");
  };
  return (
    <EditorDialog open title={t("pasteParts.title")} onClose={onClose} className="lh-paste-parts">
      <h2>{t("pasteParts.title")}</h2>
      <ul className="lh-paste-parts-list">
        {parts.map((part, index) => {
          const note = gap(part);
          return (
            <li key={part}>
              <label>
                <input
                  type="checkbox"
                  data-autofocus={index === 0 ? true : undefined}
                  checked={ticked.has(part)}
                  aria-describedby={note ? `${id}-${part}` : undefined}
                  aria-label={t(STYLE_PART_NAMES[part])}
                  onChange={(event) => {
                    const next = new Set(ticked);
                    if (event.currentTarget.checked) next.add(part);
                    else next.delete(part);
                    setTicked(next);
                  }}
                />
                <span>{t(STYLE_PART_NAMES[part])}</span>
              </label>
              {note ? <p id={`${id}-${part}`} className="lh-paste-parts-note">{note}</p> : null}
            </li>
          );
        })}
      </ul>
      <div className="lh-editor-dialog-actions">
        <Button type="button" variant="ghost" size="compact" onClick={onClose}>
          {t("sections.cancel")}
        </Button>
        <Button type="button" size="compact" disabled={ticked.size === 0} onClick={() => onPaste(ticked)}>
          {t("pasteParts.paste")}
        </Button>
      </div>
    </EditorDialog>
  );
}
