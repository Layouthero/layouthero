// "Arrange a width": what the rules propose for a screen at the width of a range, the screen before and after, and
// one batch with what stays ticked.
import * as React from "react";
import {
  arrangeOperations,
  arrangeWidth,
  type ApplyResult,
  type ArrangeItem,
  type ArrangeProposal,
  type BreakpointRange,
  type CommandResult,
  type Document,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../components/Button.tsx";
import { Fieldset } from "../components/Fieldset.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { LeftOutNote } from "../components/LeftOutNote.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { boxesOf, defaultScreen, groupByLayer, layerOrder, previewOf, screensOf } from "./arrangeModel.ts";
import { shownDocument } from "./boundValues.ts";
import { syncDocumentAssets } from "./rendererAssets.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";
import type { CanvasBatch } from "./types.ts";
import { layoutAtWidth, paintsPixels, usePaintedPictures, useViewRenderer, useWidthPictures, type WidthPicture } from "./widthPicture.ts";
import { widthForRange } from "./widthViews.ts";
import "./arrangeWidth.css";

export interface ArrangeWidthDialogProps {
  /** The stored document; what is drawn takes the values of its variables. */
  document: Document;
  pageId: string;
  /** The range the window was opened for; null takes the one that fits a phone best. */
  rangeId: string | null;
  selection: readonly string[];
  assetUrls: Record<string, string>;
  loadRenderer?: ((signal?: AbortSignal) => Promise<RustRenderer>) | undefined;
  onApply: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onApplied: (rangeId: string, rootId: string) => void;
  onShowLayer: (id: string) => void;
  onClose: () => void;
}

const defaultLoader = (signal?: AbortSignal) => loadCanvasRenderer(signal);
const EMPTY: ArrangeProposal = { items: [], skipped: [] };

const narrowest = (ranges: readonly BreakpointRange[]): string | undefined => [...ranges].sort((a, b) => a.min_width - b.min_width)[0]?.id.value;

interface PictureFrameProps {
  id: "now" | "after";
  label: string;
  alt: string;
  view: WidthPicture | undefined;
  picture: { src: string; error?: string } | undefined;
  /** Painted on a canvas by the caller; else `picture` holds it. */
  painted: boolean;
  marked: string | null;
}

/** One of the two pictures, with the layer a row points at marked on it. */
function PictureFrame({ id, label, alt, view, picture, painted, marked }: PictureFrameProps) {
  const { t } = useI18n();
  const percent = (value: number, of: number) => `${(value / of) * 100}%`;
  return (
    <figure className="lh-arrange-picture" data-side={id} style={view ? { maxWidth: view.width } : undefined}>
      <figcaption>{label}</figcaption>
      {!view ? null : view.error !== undefined || picture?.error !== undefined ? (
        <p role="alert">{t("arrangeWidth.failed")}</p>
      ) : (
        <div className="lh-width-views-frame lh-arrange-frame" data-testid={`arrange-${id}`} data-picture={id} style={{ aspectRatio: `${view.width} / ${view.height}` }}>
          {painted ? <canvas data-picture-canvas={id} role="img" aria-label={alt} /> : picture?.src ? <img src={picture.src} alt={alt} /> : null}
          {view.scene.nodes
            .filter((node) => node.id === marked)
            .map((node) => (
              <span
                key={node.id}
                className="lh-width-views-selection lh-arrange-mark"
                data-testid={`arrange-${id}-mark`}
                data-box={`${node.x},${node.y},${node.width},${node.height}`}
                style={{
                  left: percent(node.x, view.width),
                  top: percent(node.y, view.height),
                  width: percent(node.width, view.width),
                  height: percent(node.height, view.height),
                  transform: node.rotation ? `rotate(${node.rotation}deg)` : undefined,
                }}
              />
            ))}
        </div>
      )}
      <LeftOutNote names={view?.leftOut} />
    </figure>
  );
}

export const ArrangeWidthDialog: React.FC<ArrangeWidthDialogProps> = ({
  document,
  pageId,
  rangeId: askedRange,
  selection,
  assetUrls,
  loadRenderer,
  onApply,
  onApplied,
  onShowLayer,
  onClose,
}) => {
  const { t, tCount, locale } = useI18n();
  const id = React.useId();
  const loader = loadRenderer ?? defaultLoader;
  const { renderer, failed } = useViewRenderer(loader);
  const ranges = React.useMemo(() => document.manifest.breakpoints ?? [], [document]);
  const [pickedRange, setPickedRange] = React.useState(askedRange);
  // A range that is gone (undo, another tab) is said, not silently replaced by another one.
  const range = pickedRange === null ? ranges.find((r) => r.id.value === narrowest(ranges)) : ranges.find((r) => r.id.value === pickedRange);
  const rangeId = range?.id.value ?? null;
  const width = range ? widthForRange(range) : 0;

  const page = document.manifest.pages.find((p) => p.id.value === pageId);
  const screens = React.useMemo(() => (page ? screensOf(page) : []), [page]);
  // Chosen once, as the window opens: a change from outside does not move to another screen by itself.
  const [pickedScreen, setPickedScreen] = React.useState<string | null>(null);
  const [opened] = React.useState(() => ({ selection }));
  const rootId = screens.some((node) => node.id.value === pickedScreen)
    ? pickedScreen
    : page && range
      ? defaultScreen(page, opened.selection, width)
      : null;
  if (rootId && rootId !== pickedScreen) setPickedScreen(rootId);
  const screen = screens.find((node) => node.id.value === rootId);

  const [assetEpoch, setAssetEpoch] = React.useState(0);
  React.useMemo(() => {
    if (!renderer) return;
    const sync = syncDocumentAssets(renderer, document, assetUrls);
    void sync.settled?.then((changed) => changed && setAssetEpoch((n) => n + 1));
  }, [renderer, document, assetUrls]);

  // Paint directly from engine pixels on browsers that can take them.
  const painted = renderer !== null && paintsPixels(renderer);
  const now = React.useMemo(
    () => (renderer && rootId ? layoutAtWidth(renderer, shownDocument(document), pageId, rootId, width, painted) : undefined),
    [renderer, document, pageId, rootId, width, assetEpoch, painted],
  );

  const proposal = React.useMemo((): { value: ArrangeProposal; failed: boolean } | null => {
    if (!renderer) return null;
    if (!rootId || !rangeId || !now) return { value: EMPTY, failed: false };
    try {
      const value = arrangeWidth({
        document, page_id: pageId, root_id: rootId, range_id: rangeId, width,
        solve: (working) => boxesOf(working === document ? now : layoutAtWidth(renderer, shownDocument(working), pageId, rootId, width)),
      });
      return { value, failed: false };
    } catch (error) {
      console.error(error);
      return { value: EMPTY, failed: true };
    }
  }, [renderer, document, pageId, rootId, rangeId, width, now]);
  const items = proposal?.value.items ?? EMPTY.items;
  const skipped = proposal?.value.skipped ?? EMPTY.skipped;

  // What is not ticked is kept by key, so it stays when the window proposes again, and what is new comes ticked.
  const [off, setOff] = React.useState<ReadonlySet<string>>(() => new Set());
  const ticked = items.filter((item) => !off.has(item.key));
  const tickedKey = ticked.map((item) => item.key).join("\n");

  const after = React.useMemo(() => {
    if (!renderer || !rootId || !rangeId) return now;
    return layoutAtWidth(renderer, shownDocument(previewOf(document, arrangeOperations(document, rangeId, ticked))), pageId, rootId, width, painted);
    // tickedKey stands for `ticked`.
  }, [renderer, document, pageId, rootId, rangeId, width, assetEpoch, tickedKey, now, painted]);
  const views = React.useMemo(
    // Paint the last projection before the other picture can replace it.
    () => (now && after ? [{ key: "after", view: after }, { key: "now", view: now }] : []),
    [now, after],
  );
  const scroller = React.useRef<HTMLDivElement>(null);
  usePaintedPictures(painted ? renderer : null, views, scroller, assetEpoch);
  const pictures = useWidthPictures(painted ? null : renderer, views, scroller, assetEpoch);

  const [side, setSide] = React.useState<"now" | "after">("after");
  const [hovered, setHovered] = React.useState<string | null>(null);
  const [focused, setFocused] = React.useState<string | null>(null);
  const marked = focused ?? hovered;
  // The marked layer comes into sight in the pictures; nothing else scrolls.
  React.useEffect(() => {
    const box = scroller.current;
    const mark = box?.querySelector<HTMLElement>(".lh-arrange-mark");
    if (!box || !mark) return;
    const [outer, inner] = [box.getBoundingClientRect(), mark.getBoundingClientRect()];
    if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTop += inner.top - outer.top - 24;
  }, [marked, after]);

  // What the core refused is said until the document changes.
  const [refused, setRefused] = useStateOf<string | null>(document.manifest.revision, null);
  const apply = () => {
    if (!rangeId || !rootId || ticked.length === 0) return;
    const result = onApply({
      expected_revision: document.manifest.revision,
      operations: arrangeOperations(document, rangeId, ticked),
      history_label: t("arrangeWidth.history", { screen: screen!.name, range: range!.name }),
    });
    if (result.ok) onApplied(rangeId, rootId);
    else setRefused(result.error.message);
  };

  const number = (value: number | null) => (value === null ? "" : formatLocaleNumber(Math.round(value), locale));
  const sentence = (item: ArrangeItem): string => {
    const values = { from: number(item.from), to: number(item.to) };
    const text = t(
      (item.kind === "columns" && item.from === item.to ? "arrangeWidth.item.columnsEqual" : `arrangeWidth.item.${item.kind}`) as MessageKey,
      values,
    );
    const token = item.token_id && document.tokens.find((entry) => entry.id.value === item.token_id!.value);
    return token ? t("arrangeWidth.item.token", { change: text, name: token.name }) : text;
  };

  const names = new Map(page?.nodes.map((node) => [node.id.value, node.name]));
  const groups = page && rootId ? groupByLayer(items, layerOrder(page, rootId)) : [];
  const nothing = proposal !== null && items.length === 0;
  const screenName = screen?.name ?? "";
  const problem = !range
    ? t(ranges.length === 0 ? "arrangeWidth.noRange" : "arrangeWidth.rangeGone")
    : screens.length === 0
      ? t("arrangeWidth.noScreen")
      : failed !== null || proposal?.failed
        ? t("arrangeWidth.failed")
        : null;

  return (
    <ConfirmDialog
      open
      size="wide"
      title={t("arrangeWidth.title")}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            {nothing || problem ? t("arrangeWidth.close") : t("ranges.confirm.cancel")}
          </Button>
          {nothing || problem || !proposal ? null : (
            <Button data-testid="arrange-apply" disabled={ticked.length === 0} onClick={apply}>
              {tCount("arrangeWidth.apply", ticked.length)}
            </Button>
          )}
        </>
      }
    >
      <div className="lh-arrange" data-testid="arrange-width">
        <div className="lh-arrange-head">
          <h3 className="lh-arrange-heading" tabIndex={-1} data-autofocus>
            {range && screen ? t("arrangeWidth.heading", { screen: screenName, width: number(width), range: range.name }) : t("arrangeWidth.title")}
          </h3>
          {screens.length > 1 && range ? (
            <label className="lh-arrange-choice">
              <span>{t("arrangeWidth.screen")}</span>
              <select className="lh-inspector-input" data-testid="arrange-screen" value={rootId ?? ""} onChange={(event) => setPickedScreen(event.target.value)}>
                {screens.map((node) => (
                  <option key={node.id.value} value={node.id.value}>
                    {node.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {ranges.length > 1 ? (
            <label className="lh-arrange-choice">
              <span>{t("arrangeWidth.range")}</span>
              <select className="lh-inspector-input" data-testid="arrange-range" value={rangeId ?? ""} onChange={(event) => setPickedRange(event.target.value)}>
                {range ? null : <option value="">—</option>}
                {ranges.map((r) => (
                  <option key={r.id.value} value={r.id.value}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        {problem ? (
          <p className="lh-arrange-empty" role="alert">
            {problem}
          </p>
        ) : !proposal ? (
          <p className="lh-arrange-empty" role="status">
            {t("arrangeWidth.loading")}
          </p>
        ) : (
          <>
            <div className="lh-segmented lh-arrange-switch" role="group" aria-label={t("arrangeWidth.picture")}>
              {(["now", "after"] as const).map((name) => (
                <Button key={name} variant="ghost" size="compact" aria-pressed={side === name} onClick={() => setSide(name)}>
                  {t(`arrangeWidth.${name}`)}
                </Button>
              ))}
            </div>
            <div className="lh-arrange-body">
              <div ref={scroller} className="lh-arrange-pictures" data-side={side} tabIndex={0} role="group" aria-label={t("arrangeWidth.picture")}>
                {(["now", "after"] as const).map((name) => (
                  <PictureFrame
                    key={name}
                    id={name}
                    label={t(`arrangeWidth.${name}`)}
                    alt={t(`arrangeWidth.alt.${name}`, { screen: screenName, width: number(width) })}
                    view={name === "now" ? now : after}
                    picture={pictures[name]}
                    painted={painted}
                    marked={marked}
                  />
                ))}
              </div>
              <div className="lh-arrange-list">
                {nothing ? (
                  <p className="lh-arrange-empty" data-testid="arrange-nothing">
                    {t(skipped.length === 0 ? "arrangeWidth.fits" : "arrangeWidth.onlySkipped")}
                  </p>
                ) : (
                  <>
                    <h4>{t("arrangeWidth.changes")}</h4>
                    {groups.map((group) => (
                      <Fieldset key={group.id} className="lh-arrange-group" data-testid={`arrange-group-${group.id}`}>
                        <legend>{names.get(group.id)}</legend>
                        {group.items.map((item) => (
                          <label
                            key={item.key}
                            className="lh-checkbox-row lh-arrange-row"
                            onMouseEnter={() => setHovered(group.id)}
                            onMouseLeave={() => setHovered(null)}
                          >
                            <input
                              type="checkbox"
                              checked={!off.has(item.key)}
                              onFocus={() => setFocused(group.id)}
                              onBlur={() => setFocused(null)}
                              onChange={(event) => {
                                const next = new Set(off);
                                if (event.target.checked) next.delete(item.key);
                                else next.add(item.key);
                                setOff(next);
                              }}
                            />
                            <span>{sentence(item)}</span>
                          </label>
                        ))}
                      </Fieldset>
                    ))}
                  </>
                )}
                {skipped.length > 0 ? (
                  <section className="lh-arrange-skipped" data-testid="arrange-skipped" aria-labelledby={`${id}-skipped`}>
                    <h4 id={`${id}-skipped`}>{t("arrangeWidth.skippedTitle")}</h4>
                    <ul>
                      {skipped.map((entry) => (
                        <li key={entry.node_id.value}>
                          <div>
                            <strong>{names.get(entry.node_id.value)}</strong>
                            <span>{t(`arrangeWidth.skip.${entry.reason}`)}</span>
                          </div>
                          <Button
                            variant="ghost"
                            size="compact"
                            aria-label={t("arrangeWidth.showNamed", { name: names.get(entry.node_id.value) ?? "" })}
                            onClick={() => onShowLayer(entry.node_id.value)}
                          >
                            {t("arrangeWidth.show")}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
            </div>
          </>
        )}
        {refused !== null ? (
          <p className="lh-inspector-status lh-inspector-status--error lh-arrange-refused" role="alert">
            {refused}
          </p>
        ) : null}
        <p className="lh-arrange-count" role="status" aria-live="polite">
          {proposal && items.length > 0 ? t("arrangeWidth.chosen", { chosen: number(ticked.length), total: number(items.length) }) : ""}
        </p>
      </div>
    </ConfirmDialog>
  );
};
