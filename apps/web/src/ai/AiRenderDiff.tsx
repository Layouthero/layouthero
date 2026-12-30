// M3-05.01: the proposal drawn in isolation, before and after at one shared scale, and what differs
// per layer. Both pictures come from the WASM engine; nothing here touches the open document.
import * as React from "react";
import { createPortal } from "react-dom";
import type { Document } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { placeAround, type Box } from "../components/PagePicture.tsx";
import { useI18n } from "../i18n/index.ts";
import { nameLookup, PreviewImage, PreviewLeftOut } from "../routes/ExploreMerge.tsx";
import { useDirectionPreviews, type PreviewAssetLoader, type PreviewRendererLoader } from "./explorePreview.ts";
import { fieldNames } from "./AiOperationText.tsx";
import { onlyChangedFrames } from "./changedFrames.ts";
import { layerDifferences } from "./layerDiff.ts";
import { useHarderToRead } from "./readability.ts";
import { ReadabilityNote } from "./ReadabilityNote.tsx";
import { sameDesign } from "./sameDesign.ts";

export interface AiRenderDiffProps {
  before: Document;
  after: Document;
  /** Pages the proposal touches. */
  pageIds: readonly string[];
  /** Room for both pictures side by side, in CSS px. */
  maxWidth?: number;
  loadRenderer?: PreviewRendererLoader;
  loadAssets?: PreviewAssetLoader;
  assetUrls?: Readonly<Record<string, string>>;
  /** Leads to a layer of the open page; undefined for a layer that is not there. */
  onShowLayer?: (id: string) => (() => void) | undefined;
}

const MAX_PAGES = 3;
const PAIR_GAP = 8;
const STACKED_BELOW = 480;
/** The height of a picture beside the other one, without its caption (index.css: .lh-ai-diff-side): more on a high window. */
const pairHeight = () => Math.max(234, globalThis.innerHeight * 0.42 - 26);

/** A key per document object: two proposals on one revision must never share a picture. */
const documentKeys = new WeakMap<Document, number>();
let nextDocumentKey = 0;
function documentKey(document: Document): number {
  let key = documentKeys.get(document);
  if (key === undefined) documentKeys.set(document, (key = ++nextDocumentKey));
  return key;
}

/** Where on the page the changed layers are, with some room; null for a change of whole frames or of most of the page. */
function changedPlace(documents: readonly Document[], states: ReadonlyArray<ReturnType<typeof useDirectionPreviews>[string] | undefined>, pageId: string, changed: ReadonlySet<string>, page: { width: number; height: number }): Box | null {
  const [before, after] = documents.map((document) => document.manifest.pages.find((entry) => entry.id.value === pageId));
  if (!before || !after) return null;
  const roots = new Set([...before.ordered_root_ids, ...after.ordered_root_ids].map((id) => id.value));
  // A frame that was moved or resized is seen only whole.
  const shape = (of: typeof before, id: string) => JSON.stringify(of.nodes.find((node) => node.id.value === id)?.geometry);
  if ([...roots].some((id) => changed.has(id) && shape(before, id) !== shape(after, id))) return null;
  const words = new Set([...before.nodes, ...after.nodes].filter((node) => node.kind === "text" || node.kind === "instance").map((node) => node.id.value));
  const boxes = (ids: Iterable<string>) => [...ids].flatMap((id) => states.flatMap((state) => (state?.status === "ready" ? (state.boxes?.get(id) ?? []) : [])));
  return placeAround(boxes([...changed].filter((id) => !roots.has(id))), { ...page, frames: boxes(roots), words: boxes(words) });
}

function PageDiff({ before: from, after: to, changed, pageId, maxWidth, ...loaders }: Omit<AiRenderDiffProps, "pageIds" | "maxWidth" | "onShowLayer"> & { changed: ReadonlySet<string>; pageId: string; maxWidth: number }) {
  const { t } = useI18n();
  const [large, setLarge] = React.useState(false);
  // On a phone there is less room than asked for; the stated zoom has to be the real one.
  const pair = React.useRef<HTMLDivElement>(null);
  const [room, setRoom] = React.useState(Infinity);
  React.useLayoutEffect(() => {
    const element = pair.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => setRoom(element.clientWidth || Infinity);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  // Frames without a change would only make the changed ones smaller.
  const [before, after] = React.useMemo(() => {
    const [was, is] = onlyChangedFrames([from, to], pageId, changed);
    return [was!, is!];
  }, [from, to, pageId, changed]);
  const items = React.useMemo(
    () => [
      { key: `before:${documentKey(before)}:${pageId}`, document: before },
      { key: `after:${documentKey(after)}:${pageId}`, document: after },
    ],
    [before, after, pageId],
  );
  const images = useDirectionPreviews(items, pageId, loaders);
  const states = items.map((item) => images[item.key]);
  // One scale for both, from the wider page, so a pixel means the same on both sides.
  const widest = Math.max(1, ...states.map((state) => (state?.status === "ready" ? state.width : 0)));
  const width = Math.min(maxWidth, room);
  const tallest = Math.max(1, ...states.map((state) => (state?.status === "ready" ? state.height : 0)));
  // A change of some layers is shown where it is, larger than the whole frame would show it.
  const place = changedPlace([before, after], states, pageId, changed, { width: widest, height: tallest });
  const [across, down] = place ? [place.width, place.height] : [widest, tallest];
  // Where there is little room, two pictures of a wide frame are read better under each other than half as large.
  const stacked = width < STACKED_BELOW && across > down;
  // One of them then has the place, and a switch puts the other one there: the eye stays, so a small difference is seen.
  const [side, setSide] = React.useState<0 | 1>(1);
  const wide = Math.min(1, (stacked ? width : (width - PAIR_GAP) / 2) / across);
  // A tall frame is shown whole, unless that would make it too small to see anything; then its place scrolls.
  const scale = stacked ? wide : Math.max(wide / 2, Math.min(wide, pairHeight() / down));
  const labels = [t("ai.diffView.before"), t("ai.diffView.after")];
  const sideSwitch = (
    <div className="lh-segmented" role="group" aria-label={t("ai.diffView.heading")}>
      {([0, 1] as const).map((index) => (
        <button key={index} type="button" aria-pressed={side === index} onClick={() => setSide(index)}>{labels[index]}</button>
      ))}
    </div>
  );
  // In the window a wide frame has the whole width, so there too the two take turns.
  const turns = widest > tallest;
  return (
    <div ref={pair} className="lh-ai-diff-pair" data-testid="ai-render-pair" data-scale={scale} data-large={stacked}>
      {stacked ? sideSwitch : null}
      {states.map((state, index) => (
        <figure key={labels[index]} className="lh-ai-diff-side" data-side={index === 0 ? "before" : "after"} hidden={stacked && index !== side}>
          {stacked ? null : <figcaption>{labels[index]}</figcaption>}
          <div style={state?.status === "ready" ? { width: (place?.width ?? state.width) * scale } : undefined}>
            {place && state?.status === "ready" ? (
              <div className="lh-ai-diff-crop" data-testid="ai-render-crop" style={{ aspectRatio: `${place.width} / ${place.height}` }}>
                <div style={{ width: `${(state.width / place.width) * 100}%`, left: `-${(place.x / place.width) * 100}%`, top: `-${(place.y / place.height) * 100}%` }}>
                  <PreviewImage state={state} alt={t(index === 0 ? "ai.diffView.beforeAlt" : "ai.diffView.afterAlt")} />
                </div>
              </div>
            ) : (
              <PreviewImage state={state} alt={t(index === 0 ? "ai.diffView.beforeAlt" : "ai.diffView.afterAlt")} />
            )}
          </div>
          <PreviewLeftOut state={state} />
        </figure>
      ))}
      {/* Without a picture there is no size to tell and nothing to enlarge. */}
      {states.every((state) => state?.status === "unavailable") ? null : <div className="lh-ai-diff-foot">
        <p className="lh-hint">
          {t("ai.diffView.zoom", { percent: Math.round(scale * 100) })}
          {place ? ` · ${t("ai.diffView.place")}` : before !== from || after !== to ? ` · ${t("ai.diffView.onlyChanged")}` : ""}
        </p>
        <Button variant="ghost" size="compact" aria-haspopup="dialog" onClick={() => setLarge(true)}>
          {t("ai.diffView.enlarge")}
        </Button>
      </div>}
      {/* Outside the dock: inside it the bars of the canvas would lie over the window. */}
      {createPortal(
      <ConfirmDialog
        open={large}
        size="wide"
        title={t("ai.diffView.heading")}
        onClose={() => setLarge(false)}
        actions={<Button variant="ghost" size="comfortable" onClick={() => setLarge(false)}>{t("explore.view.close")}</Button>}
      >
        {large ? (
          <div className="lh-ai-diff-window" data-turns={turns} data-testid="ai-render-large">
            {turns ? sideSwitch : null}
            {states.map((state, index) => (
              <figure key={labels[index]} data-side={index === 0 ? "before" : "after"} hidden={turns && index !== side}>
                {turns ? null : <figcaption>{labels[index]}</figcaption>}
                <PreviewImage state={state} alt={t(index === 0 ? "ai.diffView.beforeAlt" : "ai.diffView.afterAlt")} />
                <PreviewLeftOut state={state} />
              </figure>
            ))}
          </div>
        ) : null}
      </ConfirmDialog>,
      document.body)}
    </div>
  );
}

export function AiRenderDiff({ pageIds, maxWidth = 720, before, after, onShowLayer, ...loaders }: AiRenderDiffProps): React.ReactElement {
  const { t } = useI18n();
  const pages = pageIds.length > 0 ? pageIds : before.manifest.pages.slice(0, 1).map((page) => page.id.value);
  const changed = React.useMemo(() => new Set(layerDifferences(before, after).map((entry) => entry.id)), [before, after]);
  // Two equal pictures say nothing, and those of a large page say only that it is too large.
  const same = React.useMemo(() => changed.size === 0 && sameDesign(before, after), [before, after, changed]);
  const versions = React.useMemo(() => (before === after ? [] : [after]), [before, after]);
  const harder = useHarderToRead(before, versions).get(after);
  const pageName = (id: string) => [...after.manifest.pages, ...before.manifest.pages].find((page) => page.id.value === id)?.name.trim() || t("ai.subject.unnamedPage");
  const names = React.useMemo(() => (harder && harder.length > 0 ? nameLookup([after]) : new Map<string, string>()), [after, harder]);
  return (
    <div className="lh-ai-diff" data-testid="ai-render-diff">
      <h3>{t("ai.diffView.heading")}</h3>
      {/* The warning is read before the pictures: under them it went out of sight under the buttons of the panel. */}
      <ReadabilityNote issues={harder} names={names} title={t("ai.reading.select")} testId="ai-reading" {...(onShowLayer ? { onShow: onShowLayer } : {})} />
      {same ? <p className="lh-hint" data-testid="ai-render-same">{t("ai.diffView.same")}</p> : pages.slice(0, MAX_PAGES).map((pageId) => (
        <React.Fragment key={pageId}>
          {/* The change may be on another page than the one that is open. */}
          {after.manifest.pages.length > 1 ? <p className="lh-hint" data-testid="ai-render-page">{t("ai.diffView.page", { name: pageName(pageId) })}</p> : null}
          <PageDiff before={before} after={after} changed={changed} pageId={pageId} maxWidth={maxWidth} {...loaders} />
        </React.Fragment>
      ))}
      {!same && pages.length > MAX_PAGES ? <p className="lh-hint">{t("ai.diffView.morePages", { count: pages.length - MAX_PAGES })}</p> : null}
    </div>
  );
}

/** What differs, layer by layer. Closed: the operations above it say the same in fewer words. */
export function AiLayerDiff({ before, after }: Pick<AiRenderDiffProps, "before" | "after">): React.ReactElement | null {
  const { t } = useI18n();
  const differences = React.useMemo(() => layerDifferences(before, after), [before, after]);
  if (differences.length === 0) return null;
  return (
    <details className="lh-ai-dock-more">
      <summary>{t("ai.diffView.layers", { count: differences.length })}</summary>
      <ul className="lh-context-items" data-testid="ai-layer-diff">
        {differences.map((entry) => (
          <li key={entry.id} data-change={entry.change} data-node-id={entry.id}>
            {t(`ai.diffView.${entry.change}`, { name: entry.name.trim() || t("ai.subject.unnamedLayer"), fields: fieldNames(t, entry.fields) })}
          </li>
        ))}
      </ul>
    </details>
  );
}
