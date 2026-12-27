// Explore: one picture large, with a switch that puts another one in the same place. The eye stays where it is,
// so a small difference is seen as a jump; on a phone this is the way to compare.
import * as React from "react";
import type { DirectionPreviewState } from "../ai/explorePreview.ts";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { PreviewImage, PreviewLeftOut } from "./ExploreMerge.tsx";

export interface ViewerItem {
  id: string;
  /** The full name, for the title of the window. */
  name: string;
  /** A short name for the switch. */
  short: string;
  alt: string;
  state: DirectionPreviewState | undefined;
  /** Can be chosen for the document. */
  pickable: boolean;
}

/** The buttons that put one of the pictures in the place. */
export function ViewerSwitch({ items, shown, onShow, className = "" }: { items: readonly ViewerItem[]; shown: string; onShow: (id: string) => void; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={`lh-segmented ${className}`.trim()} role="group" aria-label={t("explore.view.switch")}>
      {items.map((item) => (
        <button key={item.id} type="button" aria-pressed={item.id === shown} aria-label={item.short === item.name ? undefined : item.name} title={item.name} onClick={() => onShow(item.id)} data-testid={`explore-show-${item.id}`}>
          {item.short}
        </button>
      ))}
    </div>
  );
}

export function ExploreViewer({ items, shown, mark = null, picked, onShow, onPick, onClose }: { items: readonly ViewerItem[]; shown: string | null; /** The layer the picture was opened for. */ mark?: string | null; picked: string | null; onShow: (id: string) => void; onPick: (id: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const item = items.find((entry) => entry.id === shown);
  if (!item) return null;
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const back = getComputedStyle(event.currentTarget).direction === "rtl" ? -step : step;
    const next = items[(items.indexOf(item) + back + items.length) % items.length]!;
    onShow(next.id);
    event.currentTarget.querySelector<HTMLElement>(`[data-testid="explore-show-${next.id}"]`)?.focus();
  };
  return (
    <ConfirmDialog
      open
      size="wide"
      title={item.name}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" size="comfortable" onClick={onClose}>{t("explore.view.close")}</Button>
          {item.pickable ? (
            <Button variant="primary" size="comfortable" disabled={picked === item.id} onClick={() => { onPick(item.id); onClose(); }} data-testid="explore-view-pick">
              {picked === item.id ? t("explore.card.picked") : t("explore.view.pick")}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="lh-explore-view" data-testid="explore-view" onKeyDown={onKeyDown}>
        <ViewerSwitch items={items} shown={item.id} onShow={onShow} />
        <div className="lh-explore-view-place">
          <PreviewImage state={item.state} alt={item.alt} />
          <Mark state={item.state} id={mark} />
        </div>
        <PreviewLeftOut state={item.state} />
      </div>
    </ConfirmDialog>
  );
}

/** A frame around one layer of the picture. The drawing has the size of the picture and fits its place the same way. */
function Mark({ state, id }: { state: DirectionPreviewState | undefined; id: string | null }) {
  const box = state?.status === "ready" && id ? state.boxes?.get(id) : undefined;
  if (!box || state?.status !== "ready") return null;
  const { width, height } = state;
  const line = Math.max(2, Math.max(width, height) / 400);
  return (
    <svg className="lh-explore-mark" viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width, maxHeight: height }} aria-hidden="true" data-testid="explore-mark" data-layer={id}>
      <rect x={box.x - line * 2} y={box.y - line * 2} width={box.width + line * 4} height={box.height + line * 4} rx={line * 2} strokeWidth={line} />
    </svg>
  );
}
