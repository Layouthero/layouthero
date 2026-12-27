import * as React from "react";
import { useI18n } from "../i18n/index.ts";

/** True while the drawing engine of the canvas around it is on its way. */
export const CanvasLoading = React.createContext(false);

/** The words "the canvas is loading", for a card that covers the middle of the canvas. */
export function CanvasLoadingNote() {
  const { t } = useI18n();
  return React.useContext(CanvasLoading) ? (
    <p className="lh-canvas-loading-note" role="status" data-testid="canvas-loading">
      {t("viewport.loading")}
    </p>
  ) : null;
}
