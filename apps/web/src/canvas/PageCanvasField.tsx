// The color the editor paints behind the frames of a page (`page.canvas.1`). It is not part of any export.
import * as React from "react";
import type { Document, Page } from "@layouthero/core";
import { ColourField } from "../components/ColourField.tsx";
import { useI18n } from "../i18n/index.ts";
import type { NodeCommandResult } from "./nodeCommand.ts";

export const PageCanvasField: React.FC<{
  document: Document;
  page: Page;
  apply: (built: NodeCommandResult) => boolean;
}> = ({ document, page, apply }) => {
  const { t } = useI18n();
  const id = React.useId();
  const set = (color: Page["canvas_color"] | null) =>
    apply({
      ok: true,
      batch: {
        expected_revision: document.manifest.revision,
        operations: [{ kind: "SetPageCanvas", id: page.id, color: color ?? null }],
      },
    });
  return (
    <div className="lh-page-canvas">
      <label htmlFor={id}>{t("inspector.canvasColor")}</label>
      {/* A canvas is opaque, so an opacity typed with the code is left out. */}
      <ColourField id={id} name={t("inspector.canvasColor")} value={page.canvas_color ?? null} placeholder={t("inspector.canvasColor.none")} onChange={(color) => set({ ...color, a: 255 })} />
      {page.canvas_color ? (
        <button type="button" className="lh-inspector-button" onClick={() => set(null)}>
          {t("inspector.canvasColor.reset")}
        </button>
      ) : null}
      <p className="lh-inspector-hint">{t("inspector.canvasColor.hint")}</p>
    </div>
  );
};
