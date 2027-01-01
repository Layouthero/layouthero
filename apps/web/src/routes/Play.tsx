import * as React from "react";
import { defaultVariantMap, documentInUse, parseId, deletePrototypeLinkBatch, setPrototypeStartFrameBatch, snapshotView, stateMember, type ControlStateFlags, type Document } from "@layouthero/core";
import { ArrowLeft, ChevronDown, CircleHelp, Layers2, List, Maximize, Minimize, MoreHorizontal, Pause, Play as PlayIcon, RotateCcw, X, type LucideIcon } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button } from "../components/Button";
import { Menu } from "../components/Menu.tsx";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { StatePanel } from "../components/StatePanel";
import { onePiece, useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import { collectDocumentFrames, nearestStartFrame, startFrameChoices, type DocumentFrame, type FrameRasterResult } from "../play/framePreview.ts";
import { useLookRegion } from "../play/useLookRegion.ts";
import { grownControls, LookLayer, underLook } from "../play/LookLayer.tsx";
import { FrameChooser } from "../play/FrameChooser.tsx";
import { HotspotOverlay, type PlayControlOverlay } from "../play/HotspotOverlay.tsx";
import { controlKey, controlsOfFrame, layerOrderOf, paintOrderOf, shownDocument, type PlayControl } from "../play/controls.ts";
import { LayerLinkOverlay } from "../play/LayerLinkOverlay.tsx";
import { TextLinkOverlay } from "../play/TextLinkOverlay.tsx";
import { WebLinkItem } from "../play/WebLinkItem.tsx";
import { collectPlayWebLinks } from "../play/webLinks.ts";
import type { LinkDestination } from "../play/linkDestination.ts";
import {
  documentHasLinks,
  documentHasOverlayLinks,
  hotspotsForFrame,
  playDiagnostics,
  playStartFrame,
  variantValuesText,
  type PlayHotspot,
  variantsOfFrame,
} from "../play/hotspots.ts";
import { OverlayLayer } from "../play/OverlayLayer.tsx";
import { useDissolve } from "../play/useDissolve.ts";
import { PlayFontNotice, usePlayFonts } from "../play/playFonts.tsx";
import { useFrameRaster } from "../play/useFrameRaster.ts";
import { useFrameRenderer } from "../play/useFrameRenderer.ts";
import { MotionPicture } from "../play/MotionPicture.tsx";
import { usePlayMotion } from "../play/usePlayMotion.ts";
import { useSharpPicture } from "../play/useSharpPicture.ts";
import { PLAY_SIZES, playScale, useFullScreen, useSpace, type PlaySize } from "../play/usePlayView.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import "../play/play.css";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import {
  canGoBack,
  canReset,
  closeOverlay,
  goBack,
  goTo,
  goToPlace,
  openOverlay,
  placeBehind,
  playableFrames,
  resetPlay,
  resolveTransitions,
  safeReturnPath,
  screensForFrame,
  scrollTopForLayer,
  setScroll,
  setVariant,
  startPlay,
  type PlayOverlay,
  type PlaySession,
  type PlayTransition,
  type PlayVariants,
} from "../play/playNavigation.ts";
import { loadProjectBrief, type BriefStorage, type LoadedBrief } from "../storage/projectBrief.ts";
import type { StorageResult } from "../storage/types.ts";
import { LeftOutNote } from "../components/LeftOutNote.tsx";

export type PlayRasterize = (frameId: string, variants: PlayVariants) => Promise<FrameRasterResult>;

const NO_VARIANTS: PlayVariants = {};

/** The links of the frame, of an overlay and of the list beside them. */
const PLACE_LINKS = ".lh-play-layerlink, .lh-play-textlink, .lh-play-weblink";

/** Where a link stands, in words that still find it after its frame or overlay was drawn again. */
function openerOf(element: HTMLElement | undefined): string | null {
  const overlay = element?.closest<HTMLElement>("[data-overlay-depth]");
  const scope = overlay
    ? `[data-overlay-depth="${overlay.dataset.overlayDepth}"]`
    : element?.closest(".lh-play-side")
      ? ".lh-play-side"
      : ".lh-play-screen > .lh-play-frame-wrap";
  const at = element ? [...(element.closest(scope)?.querySelectorAll(PLACE_LINKS) ?? [])].indexOf(element) : -1;
  return at < 0 ? null : JSON.stringify([scope, at]);
}

/** How long the places to press stay marked after a press beside them. */
const HINT_MS = 900;

export interface PlayProps {
  /** Draws one frame. Defaults to the real Rust/WASM renderer; tests of the route can replace it. */
  rasterize?: PlayRasterize;
}

/**
 * Prototype preview (M6-05). Starts at the stored start frame (or `?frame=`), draws each frame with the
 * real renderer and follows the document's hotspot links (click, hover, after_delay) through overlay
 * buttons; `open_overlay` links stack frames above the current one (Esc closes the top one first),
 * `set_variant` links redraw instances with other variant values, kept in this session only.
 * A link's dissolve transition cross-fades the old state out. A frame without hotspots falls back
 * to the brief's transitions between screens linked to frames. While it plays, the app around it is
 * hidden (play.css) and the frame fits the window. Without a stored start frame it starts at the one
 * nearest in width to the window, says so, and offers to keep it or to choose another (`?choose`). That start frame is the only
 * thing it ever stores.
 */
/** The problems of a link that leads from, to or at something that is no longer there. */
const LOST_END: ReadonlySet<string> = new Set(["dangling_source", "dangling_target", "variant_instance_missing"]);

export const Play: React.FC<PlayProps> = ({ rasterize }) => {
  const { t, locale } = useI18n();
  const project = React.useContext(LocalProjectContext);
  const { projectId = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const frameParam = searchParams.get("frame");
  const returnTo = safeReturnPath(location.state, projectId);

  const session: BriefStorage | null =
    project && typeof project.session?.loadBrief === "function" ? project.session : null;
  const title = project?.opened.title ?? t("projects.new.title");
  const [loaded, setLoaded] = React.useState<StorageResult<LoadedBrief> | null>(null);
  React.useEffect(() => {
    if (!session) return;
    let cancelled = false;
    setLoaded(null);
    void (async () => {
      // A brief edit made a moment ago in Plan is queued; read it only after it has committed.
      await project?.session.whenBriefWritesSettled?.();
      const result = await loadProjectBrief(session, projectId, title);
      if (!cancelled) setLoaded(result);
    })();
    return () => {
      cancelled = true;
    };
    // The title only seeds an empty brief.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, projectId]);

  const current = (project ? snapshotView(project.commands.getSnapshot()) : undefined) ?? null;
  // The page is read from the project at every render, and a removed link changes nothing else here: count the edits.
  const [, setLinksRemoved] = React.useState(0);
  const document = current && documentInUse(current);
  const frames = React.useMemo(() => (document ? collectDocumentFrames(document) : []), [document]);
  const frameIds = React.useMemo(() => frames.map((frame) => frame.id), [frames]);

  // The session belongs to the `frame` it was opened with; a different `frame` starts a new one.
  // `?frame=` overrides the stored start frame of the prototype.
  const storedStart = React.useMemo(() => (document ? playStartFrame(document) : null), [document]);
  const brief = loaded?.ok ? loaded.value.brief : null;
  const choices = React.useMemo(
    () => (document && brief ? startFrameChoices(document, playableFrames(brief, frameIds)) : []),
    [document, brief, frameIds],
  );
  const choosing = searchParams.has("choose");
  // The width at the moment of opening: turning the phone does not throw the walk back to its beginning.
  const [openedWidth] = React.useState(() => window.innerWidth);
  const nearest = React.useMemo(() => (document ? nearestStartFrame(document, choices, openedWidth) : null), [document, choices, openedWidth]);
  const entryFrame = frameParam ?? (choosing ? null : (storedStart ?? nearest?.id ?? null));
  const [stored, setStored] = React.useState<{ param: string | null; value: PlaySession | null }>({ param: null, value: null });
  const play: PlaySession | null =
    stored.param === entryFrame && stored.value ? stored.value : entryFrame ? startPlay(entryFrame) : null;
  const update = (next: PlaySession) => setStored({ param: entryFrame, value: next });
  // Navigation that cannot use a stale session (timers, hover): read the latest one inside the updater.
  const change = React.useCallback(
    (next: (session: PlaySession) => PlaySession) => {
      if (!entryFrame) return;
      setStored((previous) => {
        const base = previous.param === entryFrame && previous.value ? previous.value : startPlay(entryFrame);
        return { param: entryFrame, value: next(base) };
      });
    },
    [entryFrame],
  );

  const currentFrame = play ? frames.find((frame) => frame.id === play.current) ?? null : null;
  const currentId = currentFrame?.id ?? null;
  const overlays: readonly PlayOverlay[] = (currentId ? play?.overlays ?? [] : []).filter((entry) => frameIds.includes(entry.frameId));
  const overlayKey = overlays.map((entry) => entry.linkId).join(" ");
  const variants = play?.variants ?? NO_VARIANTS;
  const variantKey = JSON.stringify(variants);
  const playRef = React.useRef(play);
  playRef.current = play;
  const screenRef = React.useRef<HTMLDivElement>(null);
  const ghostHostRef = React.useRef<HTMLDivElement>(null);
  const dissolve = useDissolve(screenRef, ghostHostRef);
  // Restart also re-arms after_delay links on a frame that does not change.
  const [restarts, setRestarts] = React.useState(0);
  /** A `node:` link still to scroll to once its frame is drawn. */
  const [pendingTarget, setPendingTarget] = React.useState<{ frameId: string; nodeId: string } | null>(null);
  // Index of the highest modal overlay: everything below it is inert. -1 keeps the screen active.
  const lowestActive = overlays.reduce((found, entry, index) => (entry.modal ? index : found), -1);
  const screenInert = lowestActive >= 0;

  // How the frame is shown. Only for this visit.
  const rootRef = React.useRef<HTMLDivElement>(null);
  const fullScreen = useFullScreen(rootRef);
  const { takesEscape } = fullScreen;
  const viewportRef = React.useRef<HTMLElement | null>(null);
  const [spaceRef, measuredSpace] = useSpace(viewportRef);
  // The room the frame is scaled to. It is held while a look makes the frame another size: a scrollbar that the
  // larger frame brings would otherwise change the scale, which drops the look, which takes the scrollbar away.
  const heldSpaceRef = React.useRef(measuredSpace);
  const grownShownRef = React.useRef(false);
  const space = grownShownRef.current ? heldSpaceRef.current : measuredSpace;
  const [sizeChoice, setSizeChoice] = React.useState<PlaySize | null>(null);
  const [listChoice, setListChoice] = React.useState<boolean | null>(null);
  // Which row of the list is under the pointer, and the places to press after a press beside them.
  const [pointed, setPointed] = React.useState<string | null>(null);
  const [hint, setHint] = React.useState(0);
  React.useEffect(() => {
    if (hint === 0) return;
    const timer = window.setTimeout(() => setHint(0), HINT_MS);
    return () => window.clearTimeout(timer);
  }, [hint]);

  // On a phone the size, the full screen and the list wait behind one button, so the bar stays one row.
  const phone = useMediaQuery("(max-width: 600px)", false);
  const more = useDisclosure(phone);
  const closeMore = more.close;
  const help = useDisclosure(!phone);
  const closeHelp = help.close;

  const exit = React.useCallback(() => navigate(returnTo), [navigate, returnTo]);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
      event.preventDefault();
      if (closeMore() || closeHelp()) return;
      if (overlays.length > 0) {
        dissolve.cancel();
        change(closeOverlay);
      } else if (!takesEscape()) exit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit, change, overlays.length, dissolve, takesEscape, closeMore, closeHelp]);

  // Focus trap of a modal overlay: Tab cycles through it and the overlays above it.
  const stageRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    if (lowestActive < 0) return;
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.ctrlKey || event.metaKey || event.altKey) return;
      const dialogs = [...(stageRef.current?.querySelectorAll<HTMLElement>("[data-overlay-depth]") ?? [])].slice(lowestActive);
      if (dialogs.length === 0) return;
      event.preventDefault();
      const items = dialogs.flatMap((dialog) => [...dialog.querySelectorAll<HTMLElement>("button:not([disabled]), a[role=\"link\"]:not([aria-disabled=\"true\"])")]);
      if (items.length === 0) {
        dialogs[dialogs.length - 1]!.focus();
        return;
      }
      const at = items.indexOf(window.document.activeElement as HTMLElement);
      const next = event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      items[next]!.focus();
    };
    window.addEventListener("keydown", onTab);
    return () => window.removeEventListener("keydown", onTab);
  }, [lowestActive, overlayKey]);

  const { draw: drawFrame, exact: drawExact, region: drawRegion, prepareMotion } = useFrameRenderer(project);
  const motion = usePlayMotion(currentId, restarts);
  const motionOptions = !rasterize && document?.animated_pictures?.length ? { prepare: prepareMotion, register: motion.register } : null;
  // Read again only for another document, frame or variant: `document` itself is a fresh object on every render.
  const controlsHere = React.useMemo(
    () => (document && currentFrame ? controlsOfFrame(document, currentFrame.id, variants) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, document?.manifest.revision, currentFrame?.id, JSON.stringify(variants)],
  );
  // The look each control draws, per frame: only while a flag holds, never stored.
  const [looksByFrame, setLooksByFrame] = React.useState<Record<string, Record<string, string>>>({});
  const frameLayerOrder = React.useMemo(() => (document ? layerOrderOf(document, currentFrame?.id ?? "") : new Map<string, number>()), [document, currentFrame?.id]);
  const framePaintOrder = React.useMemo(() => (document ? paintOrderOf(document, currentFrame?.id ?? "") : new Map<string, number>()), [document, currentFrame?.id]);
  const handleControlFlags = React.useCallback((frameId: string, control: PlayControl, flags: ControlStateFlags) => {
    const member = stateMember(control.set, control.values, flags);
    const key = controlKey(control);
    setLooksByFrame((previous) => {
      const frameLooks = { ...(previous[frameId] ?? {}) };
      if (member && member.component_id.value !== control.componentId) frameLooks[key] = member.component_id.value;
      else delete frameLooks[key];
      const before = previous[frameId] ?? {};
      if (Object.keys(frameLooks).length === Object.keys(before).length && Object.entries(frameLooks).every(([entryKey, value]) => before[entryKey] === value)) return previous;
      return { ...previous, [frameId]: frameLooks };
    });
  }, []);
  // The drawing reads the variant values from a ref, so its identity changes only with its sources
  // (the project, fonts, pictures, theme): a variant value is an input the cache distinguishes, not
  // a new drawing function. No picture of a frame carries looks: `useLookRegion` draws them over it.
  const variantKeyRef = React.useRef(variantKey);
  variantKeyRef.current = variantKey;
  const render = React.useCallback(
    (frameId: string, values: PlayVariants, maxScale?: 1): Promise<FrameRasterResult> =>
      rasterize
        ? Promise.resolve(rasterize(frameId, values))
        : drawFrame(frameId, { change: (document) => shownDocument(document, values), ...(maxScale ? { maxScale } : {}) }),
    [drawFrame, rasterize],
  );
  const draw = React.useCallback(
    (frameId: string) => render(frameId, JSON.parse(variantKeyRef.current) as PlayVariants),
    [render],
  );
  const drawSmall = React.useCallback((frameId: string) => render(frameId, NO_VARIANTS, 1), [render]);
  const drawSharp = React.useMemo(
    () =>
      rasterize
        ? null
        : (frameId: string, width: number) =>
            drawExact(frameId, width, (document) => shownDocument(document, JSON.parse(variantKeyRef.current) as PlayVariants)),
    [drawExact, rasterize],
  );
  // Pictures are cached by their inputs; a changed document forgets them. The revision is the
  // document's own word for a change: `document` itself is a fresh object on every render.
  const documentKey = document?.manifest.revision ?? 0;
  const fonts = usePlayFonts(document);
  const variantsHere = variantsOfFrame(document, currentId, variants);
  const { result: shown, pending } = useFrameRaster(currentId, draw, `${documentKey}|${currentId ?? ""}|${JSON.stringify(variantsHere)}|${fonts.read}`);
  const raster = shown?.ok ? shown.raster : null;
  const fitted = raster && space ? playScale(raster, space, sizeChoice) : null;
  const shownWidth = raster && fitted ? Math.floor(raster.width * fitted.scale) : null;
  const sharp = useSharpPicture(raster, shownWidth, drawSharp, pending);
  const lookRegion = useLookRegion({
    drawRegion: rasterize ? null : drawRegion,
    frameId: currentId,
    looks: currentId ? (looksByFrame[currentId] ?? {}) : {},
    variants: variantsHere,
    shownWidth: pending || shownWidth === null ? null : Math.round(shownWidth * (window.devicePixelRatio || 1)),
    documentKey: `${documentKey}|${fonts.read}`,
  });
  // A look can make the frame another size: it is then shown that much larger or smaller, at the same scale.
  const grown = lookRegion?.grown;
  grownShownRef.current = Boolean(grown);
  if (!grown) heldSpaceRef.current = measuredSpace;
  const [wider, taller] = grown && raster ? [grown.width / raster.width, grown.height / raster.height] : [1, 1];
  // A new frame starts at its top, or at the scroll place remembered for it. The leaving picture keeps the place where it was seen.
  React.useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const target = playRef.current?.scroll ?? 0;
    if (viewport.scrollLeft === 0 && viewport.scrollTop === target) return;
    const ghost = ghostHostRef.current?.firstElementChild as HTMLElement | null | undefined;
    if (ghost && !ghost.style.transform) ghost.style.transform = `translate(${-viewport.scrollLeft}px, ${-viewport.scrollTop}px)`;
    viewport.scrollTo(0, target);
  // Re-run when the frame's picture arrives: before that the viewport has nothing to scroll to.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, shown?.ok ? shown.raster.frameId : null]);
  // A waiting dissolve starts once everything on the screen is drawn.
  React.useLayoutEffect(dissolve.settle);
  // Scroll to a `node:` target once its frame is drawn.
  React.useEffect(() => {
    if (!pendingTarget || !shown?.ok || shown.raster.frameId !== pendingTarget.frameId || !fitted || !space || !viewportRef.current) return;
    const rect = grown?.allRects?.[pendingTarget.nodeId] ?? shown.raster.allRects?.[pendingTarget.nodeId];
    setPendingTarget(null);
    if (!rect) return;
    const top = scrollTopForLayer(rect.y, fitted.scale, space.height, shown.raster.height);
    viewportRef.current.scrollTo(0, top);
    change((from) => setScroll(from, top));
  }, [pendingTarget, shown, fitted, space, change]);

  // after_delay links fire once per visit: of the frame, or of the overlay that shows their layer.
  const firedRef = React.useRef<{ frameId: string | null; links: Map<string, string> }>({ frameId: null, links: new Map() });
  React.useEffect(() => {
    const fired = firedRef.current;
    if (fired.frameId !== currentId) {
      fired.frameId = currentId;
      fired.links.clear();
      return;
    }
    const open = new Set([currentId, ...overlays.map((entry) => entry.frameId)]);
    for (const [linkId, frameId] of fired.links) if (!open.has(frameId)) fired.links.delete(linkId);
    // `overlays` is described by `overlayKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, overlayKey]);

  const delayedKey =
    document && currentId
      ? [
          ...(screenInert ? [] : [currentId]),
          ...overlays.filter((_, index) => index >= lowestActive).map((entry) => entry.frameId),
        ].flatMap((frameId) =>
          hotspotsForFrame(document, frameId, {}, variants)
            .filter((hotspot) => hotspot.trigger === "after_delay" && !hotspot.blocked)
            .map((hotspot) => ({ frameId, hotspot })),
        )
      : [];
  // Serialized so the effect restarts only when the set of delayed links changes.
  const delayedJson = JSON.stringify(delayedKey);
  React.useEffect(() => {
    const delayed = JSON.parse(delayedJson) as Array<{ frameId: string; hotspot: PlayHotspot }>;
    const fired = firedRef.current.links;
    const timers = delayed
      .filter(({ hotspot }) => !fired.has(hotspot.linkId))
      .map(({ frameId, hotspot }) =>
        window.setTimeout(() => {
          fired.set(hotspot.linkId, frameId);
          follow(hotspot);
        }, hotspot.delayMs ?? 0),
      );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [delayedJson, currentId, overlayKey, change, restarts]);

  // Reads refs only besides `change`: timers call it from an older render.
  function follow(hotspot: PlayHotspot) {
    const session = playRef.current;
    if (hotspot.blocked || !session) return;
    let next: (from: PlaySession) => PlaySession;
    if (hotspot.action === "close_overlay") next = closeOverlay;
    else if (hotspot.action === "open_overlay" && hotspot.overlay) {
      const entry = { ...hotspot.overlay, frameId: hotspot.targetFrameId, linkId: hotspot.linkId };
      next = (from) => openOverlay(from, entry);
    } else if (hotspot.variant) {
      const { instanceId, values } = hotspot.variant;
      if (!changesVariant(document, session, instanceId, values)) return;
      next = (from) => setVariant(from, instanceId, values);
    } else {
      const leaving = viewportRef.current?.scrollTop;
      next = (from) => goTo(from, hotspot.targetFrameId, leaving);
    }
    if (next(session) === session) return;
    dissolve.begin(hotspot.transition);
    change(next);
  }

  // Variant changes on an unchanged screen are announced; a new screen or overlay announces itself.
  const [notice, setNotice] = React.useState<string | null>(null);
  const [startError, setStartError] = React.useState<string | null>(null);
  const announcedRef = React.useRef<{ screen: string; variants: PlayVariants }>({ screen: "", variants: NO_VARIANTS });
  React.useEffect(() => {
    const before = announcedRef.current;
    const screen = `${currentId ?? ""} ${overlayKey}`;
    announcedRef.current = { screen, variants };
    if (!document || before.screen !== screen) {
      setNotice(null);
      return;
    }
    const messages: string[] = [];
    for (const id of new Set([...Object.keys(before.variants), ...Object.keys(variants)])) {
      const was = effectiveVariant(document, id, before.variants[id]);
      const now = effectiveVariant(document, id, variants[id]);
      const changed = Object.fromEntries(Object.entries(now.values).filter(([axis, value]) => was.values[axis] !== value));
      if (Object.keys(changed).length > 0) {
        messages.push(t("play.variant.announce", { layer: now.name, changes: variantValuesText(changed) }));
      }
    }
    if (messages.length > 0) setNotice(messages.join(" "));
    // `variants` is described by `variantKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, overlayKey, variantKey]);

  const diagnostics = React.useMemo(() => (document ? playDiagnostics(document) : []), [document]);
  const hasLinks = React.useMemo(() => (document ? documentHasLinks(document) : false), [document]);

  // After the first frame, a frame change moves focus to the frame heading: the button that was
  // pressed may no longer exist, and the new frame's transitions follow it in reading order.
  // An opened overlay takes focus; a closed one gives it back to the hotspot that opened it.
  const headingRef = React.useRef<HTMLHeadingElement | null>(null);
  // The button that opened the preview is gone: the keyboard starts at the name of the frame.
  const headingAt = React.useCallback((heading: HTMLHeadingElement | null) => {
    headingRef.current = heading;
    if (heading && window.document.activeElement === window.document.body) heading.focus();
  }, []);
  const openersRef = React.useRef(new Map<string, HTMLElement>());
  /** A link to a place closed the overlays: the keyboard goes to the name of the frame, the view stays at the place. */
  const landedRef = React.useRef(false);
  const shownRef = React.useRef<{ frameId: string; overlays: readonly PlayOverlay[] } | null>(null);
  React.useEffect(() => {
    const before = shownRef.current;
    shownRef.current = currentId ? { frameId: currentId, overlays } : null;
    const landed = landedRef.current;
    landedRef.current = false;
    if (!before || !currentId) return;
    let common = 0;
    while (common < before.overlays.length && before.overlays[common]!.linkId === overlays[common]?.linkId) common += 1;
    const frameChanged = before.frameId !== currentId;
    const topDialog = () =>
      stageRef.current?.querySelector<HTMLElement>(`[data-overlay-depth="${overlays.length - 1}"]`);
    if (landed) {
      headingRef.current?.focus({ preventScroll: true });
    } else if (overlays.length > common) {
      topDialog()?.focus();
    } else if (before.overlays.length > common && !frameChanged) {
      const linkId = before.overlays[common]!.linkId;
      const remembered = openersRef.current.get(linkId);
      const opener = remembered?.isConnected
        ? remembered
        : [...window.document.querySelectorAll<HTMLElement>("[data-link-opener]")].find((el) => el.dataset.linkOpener === linkId);
      (opener ?? topDialog() ?? headingRef.current)?.focus();
    } else if (frameChanged) {
      headingRef.current?.focus();
    }
    // `overlays` is described by `overlayKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, overlayKey]);

  // Back over a link to a place gives the keyboard back to that link. An overlay that comes back draws it
  // a moment later, so it is looked for until it stands. Declared after the effect above: it has the last word.
  const [returning, setReturning] = React.useState<{ opener: string } | null>(null);
  React.useEffect(() => {
    if (!returning) return;
    const [scope, at] = JSON.parse(returning.opener) as [string, number];
    let frame = 0;
    let tries = 0;
    const seek = () => {
      const link = rootRef.current?.querySelector(scope)?.querySelectorAll<HTMLElement>(PLACE_LINKS)[at];
      if (link) link.focus({ preventScroll: true });
      else if ((tries += 1) < 300) frame = window.requestAnimationFrame(seek);
      else headingRef.current?.focus({ preventScroll: true });
    };
    seek();
    return () => window.cancelAnimationFrame(frame);
  }, [returning]);

  const firstPage = document?.manifest.pages[0]?.id.value;
  const designHref = `/p/${encodeURIComponent(projectId)}${firstPage ? `/design/${encodeURIComponent(firstPage)}` : ""}`;

  const chrome = (children: React.ReactNode) => (
    <div className="lh-route lh-play" data-testid="play">
      {children}
    </div>
  );

  if (!project || !session) return chrome(<StatePanel kind="loading" title={t("play.loading")} role="status" />);
  if (!loaded) return chrome(<StatePanel kind="loading" title={t("play.loading")} role="status" testId="play-loading" />);
  if (!loaded.ok || !brief) {
    return chrome(
      <StatePanel
        kind="error"
        role="alert"
        title={t("play.title")}
        testId="play-brief-error"
        actions={<Link to={returnTo} className="lh-button lh-button--primary lh-button--comfortable">{t("play.end")}</Link>}
      >
        <p>{t("play.briefLoadFailed", { message: loaded.ok ? "" : storageErrorMessage(loaded.error) })}</p>
      </StatePanel>,
    );
  }

  const unsupported = loaded.value.notice?.kind === "unsupported-schema" ? loaded.value.notice.schema : null;
  const limits = <p className="lh-play-limits" data-testid="play-limits">{t("play.limits")}</p>;
  const removeLink = (pageId: string, linkId: string) => {
    const applied = project.commands.applyBatch(deletePrototypeLinkBatch(current!, parseId(pageId), parseId(linkId)));
    if (!applied.ok) {
      setNotice(commandErrorText(applied.error));
      return;
    }
    project.session.markDirty(snapshotView(project.commands.getSnapshot()), project.commands.exportHistory(), project.session.getNamedPoints());
    setLinksRemoved((count) => count + 1);
    headingRef.current?.focus();
  };

  // M6-05 diagnostics. A start frame that was never set is a choice to make, not a problem: it has a line of its own.
  const isStartNote = (entry: { code: string }) => entry.code === "no_start_frame" || entry.code === "dangling_start_frame";
  const startNote = diagnostics.find(isStartNote);
  const shownDiagnostics = diagnostics.filter((entry) => !isStartNote(entry));
  const diagnosticsPanel =
    shownDiagnostics.length > 0 ? (
      <section className="lh-plan-card" aria-labelledby="play-diag-heading" data-testid="play-diagnostics">
        <h2 id="play-diag-heading">{t("play.diag.title")}</h2>
        <ul className="lh-play-diagnostics">
          {shownDiagnostics.map((entry, index) => {
            const said = t(`play.diag.${entry.code}`, { layer: entry.layer ?? t("proto.deletedLayer") });
            return (
              <li key={`${entry.code}-${entry.linkId ?? index}`} data-code={entry.code} data-link-id={entry.linkId ?? undefined}>
                <span>{said}</span>
                {/* A link whose end is gone can only be removed here: the inspector lists the links of a layer. */}
                {entry.linkId && LOST_END.has(entry.code) ? (
                  <Button
                    variant="ghost"
                    size="compact"
                    aria-label={t("proto.removeAria", { label: said })}
                    // The second press of a double click would hit the next problem, which has moved up into this place.
                    onClick={(event) => {
                      if (event.detail < 2) removeLink(entry.pageId, entry.linkId!);
                    }}
                    data-testid={`play-diag-remove-${entry.linkId}`}
                  >
                    {t("proto.remove")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    ) : null;

  const header = (names: React.ReactNode, view: React.ReactNode) => (
    <header className="lh-play-head">
      {play && currentFrame ? (
        <div className="lh-play-actions" role="group" aria-label={t("play.walkAria")}>
            <Button
              className="lh-play-back"
              variant="ghost"
              size="compact"
              disabled={!canGoBack(play)}
              title={t(canGoBack(play) ? "play.back" : "play.backDisabled")}
              onClick={() => {
                dissolve.cancel();
                const place = placeBehind(play);
                const next = goBack(setScroll(play, viewportRef.current?.scrollTop ?? 0));
                update(next);
                // The frame stays, so nothing else moves the view.
                if (place) viewportRef.current?.scrollTo(place.left, next.scroll ?? 0);
                setReturning(place?.opener ? { opener: place.opener } : null);
              }}
              data-testid="play-back"
            >
              <BarLabel icon={ArrowLeft} text={t("play.back")} />
            </Button>
            <Button
              variant="ghost"
              size="compact"
              disabled={!canReset(play)}
              title={t(canReset(play) ? "play.restart" : "play.restartDisabled")}
              onClick={() => {
                dissolve.cancel();
                firedRef.current.links.clear();
                setRestarts((count) => count + 1);
                update(resetPlay(play));
                setReturning(null);
                // On the same frame nothing else moves the view, and this button is about to be disabled.
                if (play.current === play.start) {
                  const viewport = viewportRef.current;
                  if (viewport) viewport.scrollTop = viewport.scrollLeft = 0;
                  if (!play.overlays?.length) headingRef.current?.focus({ preventScroll: true });
                }
              }}
              data-testid="play-restart"
            >
              <BarLabel icon={RotateCcw} text={t("play.restart")} />
            </Button>
        </div>
      ) : null}
      {names}
      <div className="lh-play-actions" role="group" aria-label={t("play.title")}>
        {view}
        <Button variant="ghost" size="compact" title={t("play.end")} className="lh-play-end" onClick={exit} data-testid="play-end">
          <BarLabel icon={X} text={t("play.end")} />
        </Button>
      </div>
    </header>
  );

  if (!play || !currentFrame) {
    // No usable `frame`: ask which one, or, without any frame, lead to the canvas to make one.
    const missing = Boolean(frameParam) && !currentFrame;
    return chrome(
      <>
        {header(<h1>{t("play.title")}</h1>, null)}
        {unsupported ? <p className="lh-alert lh-alert--warning" role="status">{t("play.briefUnsupported", { schema: unsupported })}</p> : null}
        <PlayFontNotice failed={fonts.failed} />
        {missing ? (
          <StatePanel kind="warning" role="status" headingLevel={2} title={t("play.frameMissing.title")} testId="play-frame-missing">
            <p>{t("play.frameMissing.body", { id: frameParam ?? "" })}</p>
          </StatePanel>
        ) : null}
        {choices.length > 0 ? (
          <FrameChooser
            projectId={projectId}
            choices={choices}
            note={startNote && storedStart === null ? { code: startNote.code, text: t(`play.diag.${startNote.code}`, { layer: startNote.layer ?? "" }) } : null}
            linkState={location.state}
            draw={drawSmall}
          />
        ) : (
          <StatePanel
            kind="info"
            headingLevel={2}
            title={t("play.empty.title")}
            testId="play-empty"
            actions={<Link to={designHref} className="lh-button lh-button--primary lh-button--comfortable">{t("play.empty.action")}</Link>}
          >
            <p>{t("play.empty.body")}</p>
          </StatePanel>
        )}
        {diagnosticsPanel}
      </>,
    );
  }

  const transitions = resolveTransitions(brief, currentFrame.id, frameIds);
  // Real hotspots win; the brief list is the fallback for a frame that has none.
  const hotspots = hotspotsForFrame(
    document!,
    currentFrame.id,
    shown?.ok ? (shown.raster.nodeRects ?? {}) : {},
    variants,
  );
  const frameControls: PlayControlOverlay[] = shown?.ok
    ? controlsHere
        .filter((control) => (shown.raster.controlRects ?? {})[controlKey(control)])
        .map((control) => ({ control, rect: (shown.raster.controlRects ?? {})[controlKey(control)]! }))
    : [];
  const disabledControlIds = new Set(frameControls.filter((entry) => entry.control.path.length === 0 && entry.control.disabled).map((entry) => entry.control.instanceId));
  const activateHotspot = (hotspot: PlayHotspot, element: HTMLElement) => {
    if (hotspot.action === "open_overlay") openersRef.current.set(hotspot.linkId, element);
    follow(hotspot);
  };
  /** A site link (`links.site.1`) to a frame or a layer: like a prototype "navigate", without a transition. */
  const followSiteLink = (link: { destination?: LinkDestination }, fromFrameId: string, element?: HTMLElement) => {
    const destination = link.destination;
    if (destination?.kind !== "frame" || !play) return;
    const leaving = viewportRef.current?.scrollTop ?? 0;
    if (destination.frameId === currentFrame.id && destination.targetNodeId) {
      // A place on the screen already shown: the view moves there, as one step that Back undoes.
      const rect = raster?.allRects?.[destination.targetNodeId];
      const viewport = viewportRef.current;
      if (!rect || !raster || !fitted || !space || !viewport) return;
      const top = scrollTopForLayer(rect.y, fitted.scale, space.height, raster.height);
      const open = play.overlays ?? [];
      // A link in an overlay leads to the screen under it, so the overlays close.
      const kept = fromFrameId === currentFrame.id ? open : [];
      const from = { top: leaving, left: viewport.scrollLeft, opener: openerOf(element) };
      // Nothing to move and nothing to close: there is nothing to go back from either.
      if (kept.length === open.length && top === from.top && from.left === 0) return;
      dissolve.cancel();
      landedRef.current = kept.length !== open.length;
      setReturning(null);
      viewport.scrollTo(0, top);
      change((session) => goToPlace(session, kept, from, top));
      return;
    }
    // A place in the overlay that shows the link: an overlay is fitted to the window and does not scroll.
    if (destination.frameId === fromFrameId) return;
    if (destination.targetNodeId) setPendingTarget({ frameId: destination.frameId, nodeId: destination.targetNodeId });
    dissolve.cancel();
    change((from) => goTo(from, destination.frameId, leaving));
  };
  const topOverlay = overlays[overlays.length - 1];
  const topFrameName = topOverlay ? frames.find((frame) => frame.id === topOverlay.frameId)?.name ?? topOverlay.frameId : null;
  const closeTop = () => {
    dissolve.cancel();
    change(closeOverlay);
  };
  const screens = screensForFrame(brief, currentFrame.id);
  const followTransition = (transition: PlayTransition) => {
    if (transition.blocked || !transition.targetFrameId) return;
    dissolve.cancel();
    update(goTo(play, transition.targetFrameId, viewportRef.current?.scrollTop));
  };
  const announcement = topFrameName !== null ? t("play.overlay.announce", { frame: topFrameName }) : t("play.announce", {
    frame: currentFrame.name,
    count: hotspots.length > 0 ? hotspots.filter((entry) => !entry.blocked).length : transitions.filter((entry) => !entry.blocked).length,
  });

  // Only where the walk begins: further on nobody wonders why it began there.
  const offersStart = storedStart === null && choices.length > 1 && currentFrame.id === entryFrame && overlays.length === 0;
  const keepStart = (frame: DocumentFrame) => {
    const applied = project.commands.applyBatch(setPrototypeStartFrameBatch(current!, parseId(frame.pageId), parseId(frame.id)));
    if (!applied.ok) {
      setStartError(commandErrorText(applied.error));
      return;
    }
    setStartError(null);
    project.session.markDirty(snapshotView(project.commands.getSnapshot()), project.commands.exportHistory(), project.session.getNamedPoints());
    setNotice(t("play.start.kept", { frame: frame.name }));
    headingRef.current?.focus();
  };

  // Until the person decides, the frame has the whole window; the list is open only where nothing else leads further.
  const listOpen = listChoice ?? (hotspots.length === 0 && transitions.length > 0);
  const webLinks = raster ? collectPlayWebLinks(raster.textLinks ?? [], raster.layerLinks ?? [], raster.width, raster.height) : [];
  const linkCount = (hotspots.length || transitions.length) + webLinks.length;
  // What the list beside the frame says is broken: the prototype's faults and the links shown here.
  const problemCount = shownDiagnostics.length + webLinks.filter((link) => link.destination.kind === "none").length;
  const scrolls = Boolean(raster && fitted && space && (raster.width * wider * fitted.scale > space.width || raster.height * taller * fitted.scale > space.height));
  /** A press on nothing shows where one can press. A press that closes an overlay has done its work. */
  const showPlaces = (event: React.MouseEvent) => {
    const target = event.target as Element;
    if (target.closest("button, a")) return;
    if (topOverlay?.close_on_outside_click && !target.closest("[data-overlay-depth]")) return;
    setHint((count) => count + 1);
  };
  const names = (
    <div className="lh-play-names">
      <h1 className="lh-sr-only">{t("play.title")}</h1>
      <h2 id="play-frame-heading" ref={headingAt} tabIndex={-1} title={layerLabel(topFrameName ?? currentFrame.name)} data-testid="play-frame-name">
        {topFrameName === null ? (
          phone ? onePiece(layerLabel(currentFrame.name)) : t("play.frameName", { frame: currentFrame.name })
        ) : (
          // What it is comes first: an overlay as large as the screen looks like a screen. A phone has room for one name.
          <>
            <span className="lh-play-overlay-mark" title={phone ? t("play.overlayMark") : undefined}><Layers2 size={13} aria-hidden="true" /><span className={phone ? "lh-sr-only" : undefined}>{t("play.overlayMark")}</span></span>{" "}
            <span className="lh-play-overlay-name">{onePiece(layerLabel(topFrameName))}</span>
            {phone ? null : <>{" "}<span className="lh-play-under">{t("play.overFrame", { frame: currentFrame.name })}</span></>}
          </>
        )}
      </h2>
      {screens.length > 0 ? (
        // A screen named as its frame would say the same name twice, and both would be cut.
        <p className={screens.every((screen) => screen.name === currentFrame.name) ? "lh-sr-only" : "lh-brief-trace"} data-testid="play-screen-name">
          {t("play.screenName", { screen: screens.map((screen) => screen.name).join(", ") })}
        </p>
      ) : null}
    </div>
  );
  const helpText = (
    <div className="lh-play-help">
      <p>{t(documentHasOverlayLinks(document!) ? "play.overlay.escHint" : "play.escHint")}</p>
      {limits}
    </div>
  );
  const viewChoices = (
    <>
      <span className="lh-play-size">
        <label htmlFor="play-size">{t("play.size")}</label>
        <select
          id="play-size"
          className="lh-inspector-input lh-inline-field"
          value={sizeChoice ?? fitted?.size ?? "fit"}
          onChange={(event) => setSizeChoice(PLAY_SIZES.find((size) => size === event.currentTarget.value) ?? null)}
          data-testid="play-size"
        >
          {PLAY_SIZES.map((size) => (
            <option key={size} value={size}>
              {t(`play.size.${size}`)}
            </option>
          ))}
        </select>
        {fitted ? (
          <output htmlFor="play-size" data-testid="play-scale">{`${formatLocaleNumber(Math.round(fitted.scale * 100), locale)}%`}</output>
        ) : null}
      </span>
      {fullScreen.available ? (
        <Button variant="ghost" size="compact" title={t("play.fullScreen")} aria-pressed={fullScreen.active} onClick={() => { more.close(); fullScreen.toggle(); }} data-testid="play-fullscreen">
          <BarLabel icon={fullScreen.active ? Minimize : Maximize} text={t("play.fullScreen")} />
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="compact"
        className="lh-play-list-button"
        title={problemCount > 0 ? t("play.listProblems", { count: problemCount }) : t("play.list")}
        aria-expanded={listOpen}
        aria-controls="play-side"
        onClick={() => {
          more.close();
          setListChoice(!listOpen);
        }}
        data-testid="play-list-toggle"
      >
        <BarLabel icon={List} text={t("play.list")} />
        <span className="lh-play-count" data-problems={problemCount > 0 || undefined} data-none={(problemCount === 0 && linkCount === 0) || undefined} aria-hidden="true">
          {problemCount > 0 ? t("play.brokenLinks", { count: problemCount }) : linkCount}
        </span>
        {problemCount > 0 ? <span className="lh-sr-only">{t("play.listProblems", { count: problemCount })}</span> : null}
      </Button>
      {phone ? (
        helpText
      ) : (
        <div className="lh-play-more" ref={help.rootRef}>
          <Button ref={help.buttonRef} variant="ghost" size="compact" aria-label={t("play.help")} title={t("play.help")} aria-expanded={help.open} aria-controls="play-help" onClick={help.toggle} data-testid="play-help">
            <CircleHelp size={16} aria-hidden="true" />
          </Button>
          {help.open ? (
            <div className="lh-play-more-panel" id="play-help" role="group" aria-label={t("play.help")}>
              {helpText}
            </div>
          ) : null}
        </div>
      )}
    </>
  );
  const viewControls = phone ? (
    <div className="lh-play-more" ref={more.rootRef}>
      <Button
        ref={more.buttonRef}
        variant="ghost"
        size="compact"
        title={t("play.more")}
        aria-expanded={more.open}
        aria-controls="play-more"
        onClick={more.toggle}
        data-testid="play-more"
      >
        <BarLabel icon={MoreHorizontal} text={t("play.more")} />
      </Button>
      {more.open ? (
        <div className="lh-play-more-panel" id="play-more" role="group" aria-label={t("play.more")} data-testid="play-more-panel">
          {viewChoices}
        </div>
      ) : null}
    </div>
  ) : (
    viewChoices
  );

  return (
    <div className="lh-route lh-play lh-play--full" data-testid="play" ref={rootRef}>
      {header(names, <>
        {motion.active ? (
          <Button
            variant="ghost"
            size="compact"
            title={t(motion.paused ? "play.motion.resume" : "play.motion.pause")}
            aria-keyshortcuts="Alt+M"
            onClick={motion.toggle}
            data-testid="play-motion-toggle"
          >
            <BarLabel icon={motion.paused ? PlayIcon : Pause} text={t(motion.paused ? "play.motion.resume" : "play.motion.pause")} />
          </Button>
        ) : null}
        {viewControls}
      </>)}
      {unsupported ? <p className="lh-alert lh-alert--warning" role="status">{t("play.briefUnsupported", { schema: unsupported })}</p> : null}
      <PlayFontNotice failed={fonts.failed} />
      {offersStart ? (
        <div className="lh-play-start" role="group" aria-label={t("play.start.aria")} data-testid="play-start">
          {phone ? (
            // A phone has no room for a sentence and two answers: one control names the frame and opens what can be done.
            <Menu
              label={t("play.start.aria")}
              triggerLabel={t("play.start.menu", { frame: currentFrame.name })}
              triggerTestId="play-start-menu"
              triggerClassName="lh-button lh-button--ghost lh-button--comfortable lh-play-start-menu"
              triggerContent={<><span>{t("play.start.menu", { frame: onePiece(currentFrame.name) })}</span><ChevronDown size={16} aria-hidden="true" /></>}
              items={[
                { id: "keep", label: t("play.start.keep"), testId: "play-start-keep", onSelect: () => keepStart(currentFrame) },
                { id: "choose", label: t("play.start.choose"), testId: "play-start-choose", onSelect: () => navigate({ search: "?choose" }, { replace: true, state: location.state }) },
              ]}
            />
          ) : (
            <>
              <p>{t(frameParam ? "play.start.given" : startNote?.code === "dangling_start_frame" ? "play.start.gone" : currentFrame.id === choices[0]?.id ? "play.start.none" : "play.start.nearest", { frame: currentFrame.name })}</p>
              <Button variant="ghost" size="compact" onClick={() => keepStart(currentFrame)} data-testid="play-start-keep">
                {t("play.start.keep")}
              </Button>
              <Link className="lh-button lh-button--ghost lh-button--compact" to={{ search: "?choose" }} replace state={location.state} data-testid="play-start-choose">
                {t("play.start.choose")}
              </Link>
            </>
          )}
          {startError ? <p role="alert" className="lh-brief-error">{startError}</p> : null}
        </div>
      ) : null}
      <div className="lh-play-body" data-list={listOpen ? "open" : "closed"}>
        <section className="lh-play-stage" aria-labelledby="play-frame-heading" data-testid="play-stage" ref={stageRef} data-hint={hint > 0 ? "" : undefined} data-links={listOpen ? "shown" : undefined}>
          <LeftOutNote names={raster?.leftOut} />
          <div
            className="lh-play-viewport"
            ref={spaceRef}
            {...(scrolls ? { tabIndex: 0, role: "group", "aria-label": t("play.scrollAria") } : {})}
            onClick={showPlaces}
            data-testid="play-viewport"
          >
          <div
            ref={screenRef}
            className="lh-play-screen"
            style={
              shownWidth !== null && space
                ? ({ width: `${grown ? grown.width * fitted!.scale : shownWidth}px`, "--play-window-width": `${space.width}px`, "--play-window-height": `${space.height}px` } as React.CSSProperties)
                : raster
                  ? { maxWidth: `${raster.width * wider}px` }
                  : undefined
            }
            onClick={(event) => {
              // A modal overlay handles its own backdrop; this is "outside" for a non-modal one.
              const target = event.target as Element;
              if (!topOverlay || topOverlay.modal || !topOverlay.close_on_outside_click) return;
              if (target.closest("[data-overlay-depth], .lh-play-hotspot, .lh-play-textlink")) return;
              closeTop();
            }}
          >
            {shown?.ok ? (
              <div
                className="lh-play-frame-wrap"
                style={sharp ? { width: `${sharp.width * wider}px`, height: `${sharp.height * taller}px` } : { aspectRatio: `${shown.raster.width * wider} / ${shown.raster.height * taller}`, maxWidth: `${shown.raster.width * wider}px` }}
                data-grown={grown ? "" : undefined}
                inert={screenInert}
                data-pending={pending || undefined}
              >
                <MotionPicture
                  motion={motionOptions}
                  frameId={currentFrame.id}
                  scale={lookRegion?.grown ? lookRegion.pictureWidth / grown!.width : sharp?.scale ?? shown.raster.scale}
                  variants={variantsHere}
                  looks={lookRegion ? looksByFrame[currentFrame.id] : undefined}
                  version={`${documentKey}|${fonts.read}`}
                  pending={pending}
                >
                  <img
                    className="lh-play-frame"
                    src={sharp?.src ?? shown.raster.src}
                    alt={t("play.stageAria", { frame: currentFrame.name })}
                    width={Math.round(shown.raster.width * shown.raster.scale)}
                    height={Math.round(shown.raster.height * shown.raster.scale)}
                    data-testid="play-frame-img"
                    data-frame-id={shown.raster.frameId}
                    data-raster-scale={sharp?.scale ?? shown.raster.scale}
                    data-sharp={sharp ? "" : undefined}
                    style={underLook(lookRegion)}
                  />
                  <LookLayer picture={lookRegion} />
                </MotionPicture>
                <div className="lh-play-areas">
                  <LayerLinkOverlay links={grown?.layerLinks ?? shown.raster.layerLinks ?? []} frameWidth={grown?.width ?? shown.raster.width} frameHeight={grown?.height ?? shown.raster.height} frameId={currentFrame.id} paintOrderOf={(nodeId) => framePaintOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER} onFollow={followSiteLink} />
                  <HotspotOverlay
                    // The variant key is left out: a variant change keeps the flags, and the
                    // overlay above still ends them when it covers the control.
                    frameId={`${currentFrame.id} ${overlayKey}`}
                    hotspots={grown ? hotspotsForFrame(document!, currentFrame.id, grown.nodeRects, variants) : hotspots}
                    frameWidth={grown?.width ?? shown.raster.width}
                    frameHeight={grown?.height ?? shown.raster.height}
                    grown={Boolean(grown)}
                    onActivate={activateHotspot}
                    canClose={overlays.length > 0}
                    pointed={pointed}
                    controls={grownControls(frameControls, grown)}
                    orderOf={(nodeId) => frameLayerOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER}
                    paintOrderOf={(nodeId) => framePaintOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER}
                    onControlFlags={(control, flags) => handleControlFlags(currentFrame.id, control, flags)}
                  />
                  <TextLinkOverlay links={grown?.textLinks ?? shown.raster.textLinks ?? []} frameWidth={grown?.width ?? shown.raster.width} frameHeight={grown?.height ?? shown.raster.height} frameId={currentFrame.id} paintOrderOf={(nodeId) => framePaintOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER} onFollow={followSiteLink} />
                </div>
              </div>
            ) : shown ? (
              <p className="lh-brief-error" role="alert" data-testid="play-render-error">
                {t("play.renderFailed", { frame: currentFrame.name, message: renderErrorText(shown.error, t) })}
              </p>
            ) : (
              <p className="lh-hint" role="status" data-testid="play-rendering" data-pending>{t("play.rendering")}</p>
            )}
            {overlays.map((entry, index) => (
              <OverlayLayer
                key={`${index} ${entry.linkId}`}
                document={document!}
                overlay={entry}
                depth={index}
                frameName={frames.find((frame) => frame.id === entry.frameId)?.name ?? entry.frameId}
                base={raster}
                view={fitted && space ? { scale: fitted.scale, ...space } : null}
                draw={draw}
                drawSharp={drawSharp}
                motion={motionOptions}
                drawRegion={rasterize ? null : drawRegion}
                variants={variants}
                looks={looksByFrame[entry.frameId] ?? {}}
                documentKey={documentKey}
                onControlFlags={(control, flags) => handleControlFlags(entry.frameId, control, flags)}
                onDrawn={dissolve.settle}
                inert={index < lowestActive}
                top={index === overlays.length - 1}
                errorText={(error) => renderErrorText(error, t)}
                onActivate={activateHotspot}
                onClose={closeTop}
                onFollowSiteLink={followSiteLink}
              />
            ))}
          </div>
          <div className="lh-play-ghosts" ref={ghostHostRef} />
          </div>
        </section>

        {listOpen ? (
          <aside className="lh-play-side" id="play-side" aria-label={t("play.list")}>
            {hotspots.length > 0 ? (
              <section
                className="lh-plan-card lh-play-transitions"
                aria-labelledby="play-hotspots-heading"
                data-testid="play-hotspot-list"
                inert={screenInert}
              >
                <h2 id="play-hotspots-heading">{t("play.hotspots.title")}</h2>
                <ul className="lh-play-transition-list" aria-label={t("play.hotspots.aria")}>
                  {hotspots.map((hotspot) => {
                    const idle = hotspot.action === "close_overlay" && overlays.length === 0;
                    const trigger =
                      hotspot.delayMs !== null
                        ? t("proto.triggerDelay", { trigger: t(`proto.trigger.${hotspot.trigger}`), delay: String(hotspot.delayMs) })
                        : t(`proto.trigger.${hotspot.trigger}`);
                    const itemKey =
                      hotspot.action === "open_overlay"
                        ? "play.hotspot.itemOpen"
                        : hotspot.action === "close_overlay"
                          ? "play.hotspot.itemClose"
                          : "play.hotspot.item";
                    const label = hotspot.variant
                      ? t("play.hotspot.itemVariant", {
                          trigger,
                          layer: hotspot.nodeName,
                          instance: hotspot.variant.instanceName ?? t("proto.deletedLayer"),
                          values: variantValuesText(hotspot.variant.values),
                        })
                      : t(itemKey, { trigger, layer: hotspot.nodeName, frame: hotspot.targetName ?? t("play.hotspot.gone") });
                    const reasonId = `play-variant-reason-${hotspot.linkId}`;
                    return (
                      <li
                        key={hotspot.linkId}
                        data-blocked={hotspot.blocked || undefined}
                        onPointerEnter={() => setPointed(hotspot.linkId)}
                        onPointerLeave={() => setPointed(null)}
                        onFocus={() => setPointed(hotspot.linkId)}
                        onBlur={() => setPointed(null)}
                      >
                        <Button
                          variant="ghost"
                          size="comfortable"
                          disabled={hotspot.blocked || idle || disabledControlIds.has(hotspot.nodeId)}
                          aria-describedby={hotspot.problem ? reasonId : undefined}
                          onClick={(event) => activateHotspot(hotspot, event.currentTarget)}
                          data-link-opener={hotspot.linkId}
                          data-testid={`play-hotspot-item-${hotspot.linkId}`}
                        >
                          {label}
                        </Button>
                        {hotspot.problem ? (
                          <p id={reasonId} className="lh-brief-error" data-code={hotspot.problem}>
                            {t(`proto.variantProblem.${hotspot.problem}`)}
                          </p>
                        ) : disabledControlIds.has(hotspot.nodeId) ? (
                          <p className="lh-brief-error">{t("play.control.disabled")}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : webLinks.length > 0 && screens.length === 0 ? null : (
            <section
              className="lh-plan-card lh-play-transitions"
              aria-labelledby="play-transitions-heading"
              data-testid="play-transitions"
              inert={screenInert}
            >
              <h2 id="play-transitions-heading">{t("play.transitions.title")}</h2>
              {screens.length === 0 ? (
                <p data-testid="play-no-screen">{t(hasLinks ? "play.noLinksHere" : "play.noScreen")}</p>
              ) : transitions.length === 0 ? (
                <p data-testid="play-no-transitions">{t("play.transitions.none")}</p>
              ) : (
                <ul className="lh-play-transition-list" aria-label={t("play.transitions.aria")}>
                  {transitions.map((transition) => {
                    const reasonId = `play-reason-${transition.actionId}`;
                    return (
                      <li key={transition.actionId} data-blocked={transition.blocked ?? undefined}>
                        <Button
                          variant="ghost"
                          size="comfortable"
                          disabled={transition.blocked !== null}
                          aria-describedby={transition.blocked ? reasonId : undefined}
                          onClick={() => followTransition(transition)}
                          data-testid={`play-transition-${transition.actionId}`}
                        >
                          {transition.targetScreenName === null
                            ? t("play.transitionNoTarget", { action: transition.action })
                            : t("play.transition", { action: transition.action, screen: transition.targetScreenName })}
                        </Button>
                        {transition.blocked ? (
                          <p id={reasonId} className="lh-brief-error" data-testid={`play-reason-${transition.actionId}`} data-code={transition.blocked}>
                            {t(`play.blocked.${transition.blocked}`, { screen: transition.targetScreenName ?? "" })}
                          </p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            )}
            {frameControls.length > 0 ? (
              <section className="lh-plan-card lh-play-transitions" aria-labelledby="play-controls-heading" data-testid="play-controls-list" inert={screenInert}>
                <h2 id="play-controls-heading">{t("play.controls.title")}</h2>
                <ul className="lh-play-transition-list" aria-label={t("play.controls.aria")}>
                  {frameControls.map((entry) => (
                    <li key={controlKey(entry.control)} data-disabled={entry.control.disabled || undefined}>
                      {t(entry.control.role === "link" ? "play.controls.link" : entry.control.role === "button" ? "play.controls.button" : "play.controls.plain", { name: entry.control.name })}
                      {entry.control.disabled ? <p className="lh-brief-error">{t("play.control.disabled")}</p> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {webLinks.length > 0 ? (
              <section className="lh-plan-card lh-play-transitions" aria-labelledby="play-weblinks-heading" data-testid="play-weblink-list" inert={screenInert}>
                <h2 id="play-weblinks-heading">{t("play.webLinks.title")}</h2>
                <ul className="lh-play-transition-list">
                  {webLinks.map((link) => (
                    <li key={`${link.nodeId} ${link.url}`}>
                      <WebLinkItem name={link.name} destination={link.destination} fromFrameId={currentFrame.id} onFollow={(destination, _from, element) => followSiteLink({ destination }, currentFrame.id, element)} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {diagnosticsPanel ? <div inert={screenInert}>{diagnosticsPanel}</div> : null}
          </aside>
        ) : null}
      </div>
      <div className="lh-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="play-live">
        {notice ?? announcement}
      </div>
    </div>
  );
};

/** Icon and words of a button in the bar. In a narrow window only the icon is seen; the words stay its name. */
function BarLabel({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <>
      <Icon size={16} aria-hidden="true" />
      <span className="lh-play-label">{text}</span>
    </>
  );
}

/** A panel under a button: a press outside or `close` hides it, and the keyboard goes back to the button. */
function useDisclosure(usable: boolean) {
  const [wanted, setOpen] = React.useState(false);
  const open = usable && wanted;
  const rootRef = React.useRef<HTMLDivElement>(null);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Element)) setOpen(false);
    };
    window.document.addEventListener("pointerdown", outside, true);
    return () => window.document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  /** True when it was open. */
  const close = React.useCallback(() => {
    if (!open) return false;
    setOpen(false);
    buttonRef.current?.focus();
    return true;
  }, [open]);
  return { open, rootRef, buttonRef, close, toggle: () => setOpen(!open) };
}

/** Name of an instance and the variant values it shows with `values` applied on top. */
function effectiveVariant(document: Document, instanceId: string, values: Readonly<Record<string, string>> | undefined) {
  const node = document.manifest.pages.flatMap((page) => page.nodes).find((entry) => entry.id.value === instanceId);
  const component = document.components.find((entry) => entry.id.value === node?.component_ref?.value);
  return {
    name: node?.name ?? instanceId,
    values: { ...(component ? defaultVariantMap(component) : {}), ...node?.variant, ...values } as Record<string, string>,
  };
}

/** False when the instance already shows these values: following the link would change nothing. */
function changesVariant(
  document: Document | null,
  session: PlaySession,
  instanceId: string,
  values: Readonly<Record<string, string>>,
): boolean {
  if (!document) return false;
  const shown = effectiveVariant(document, instanceId, session.variants?.[instanceId]).values;
  return Object.entries(values).some(([axis, value]) => shown[axis] !== value);
}

function renderErrorText(error: string, t: ReturnType<typeof useI18n>["t"]): string {
  switch (error) {
    case "FRAME_NOT_FOUND":
      return t("play.err.notFound");
    case "FRAME_NO_SIZE":
      return t("play.err.noSize");
    case "FRAME_NO_RASTER":
      return t("play.err.noRaster");
    case "UNEXPECTED":
      return t("play.err.unexpected");
    default:
      // The export path already speaks Polish (area too large, missing images, renderer message).
      return error;
  }
}
