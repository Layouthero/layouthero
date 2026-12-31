// Hotspots over the rendered frame image: one real <button> per click/hover hotspot, positioned in
// percent of the frame so it follows the image at any size. A mouse click on the pixels lands on the
// button, Tab walks the buttons in stored order, Enter/Space activates, and the focus ring is drawn.
//
// A frame with controls renders one element per control in layer order: a `<button>` for a button,
// an `<a role="link">` for a link, and the same element when prototype links start at the same
// instance. Hover, pressed and focus set the flags `stateMember` draws; a control inside another
// control holds the outer one's hover and pressed, as in CSS.
import * as React from "react";
import { stateMember, type ControlStateFlags } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { variantValuesText, type HotspotRect, type PlayHotspot } from "./hotspots.ts";
import { controlKey, type PlayControl } from "./controls.ts";
import { BrokenLinkBadge } from "./BrokenLinkBadge.tsx";
import "./hotspots.css";

export interface HotspotOverlayProps {
  /** Frame being shown; a new frame restarts the hover grace period. */
  frameId: string;
  hotspots: readonly PlayHotspot[];
  /** Frame size in CSS px: the rects are relative to it. */
  frameWidth: number;
  frameHeight: number;
  onActivate: (hotspot: PlayHotspot, element: HTMLElement) => void;
  /** An overlay is open, so `close_overlay` hotspots have something to close. */
  canClose?: boolean;
  /** The link whose row is under the pointer or has the focus in the list of links: its place is marked. */
  pointed?: string | null;
  testId?: string;
  /** Controls of the frame with their boxes; absent or empty keeps today's hotspots only. */
  controls?: readonly PlayControlOverlay[];
  /** Layer order of a page node id, for Tab to go as a person reads the layers. */
  orderOf?: (nodeId: string) => number;
  /** Paint order of a page node id: where two hotspots overlap, the one drawn later takes the click. */
  paintOrderOf?: (nodeId: string) => number;
  /** A control's flags changed: the caller draws its look. */
  onControlFlags?: (control: PlayControl, flags: ControlStateFlags) => void;
  /** A look gave the frame another size: the sizes and boxes given are those of the frame as drawn now. */
  grown?: boolean;
}

/** A control with its box over the frame. */
export interface PlayControlOverlay {
  control: PlayControl;
  rect: HotspotRect;
  /** In a grown frame: the box the control has at rest, from the corner of the frame at rest. */
  restRect?: HotspotRect;
}

/** A pointer that is already inside a hotspot when a frame appears must not fire its hover link. */
export const HOVER_GRACE_MS = 300;

interface FlagState {
  hovered: boolean;
  pressed: boolean;
  focused: boolean;
}

const containsControl = (outer: PlayControl, inner: PlayControl): boolean =>
  outer.instanceId === inner.instanceId && outer.path.length <= inner.path.length && outer.path.every((segment, at) => inner.path[at] === segment);

/** The smallest box that holds both. */
const union = (a: HotspotRect, b: HotspotRect): HotspotRect => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

/** Where the layer stands in what holds it still: the window of an overlay, or the scrolled stage. */
const originOf = (layer: HTMLElement) => {
  const holder = layer.closest<HTMLElement>(".lh-play-overlay-layer, .lh-play-viewport");
  if (!holder) return null;
  const [own, held] = [layer.getBoundingClientRect(), holder.getBoundingClientRect()];
  return { x: own.left - held.left + holder.scrollLeft, y: own.top - held.top + holder.scrollTop, width: own.width };
};

/** Whether this very control has another look under a flag; the set may have one for another size only. */
const drawsLook = (control: PlayControl, flag: Partial<ControlStateFlags>): boolean => {
  const member = stateMember(control.set, control.values, { disabled: control.disabled, pressed: false, focused: false, hovered: false, ...flag });
  return member !== null && member.component_id.value !== control.componentId;
};

/** One plain hotspot: a <button> over its place, with the words about a broken link beside it. */
const HotspotButton = ({
  hotspot,
  style,
  label,
  inactive,
  pointed,
  graceOk,
  onActivate,
}: {
  hotspot: PlayHotspot;
  style: React.CSSProperties;
  label: string;
  inactive: boolean;
  pointed: boolean;
  graceOk: () => boolean;
  onActivate: (hotspot: PlayHotspot, element: HTMLElement) => void;
}) => (
  <button
    type="button"
    className="lh-play-hotspot"
    style={style}
    aria-label={label}
    aria-haspopup={hotspot.action === "open_overlay" ? "dialog" : undefined}
    aria-disabled={inactive || undefined}
    data-link-opener={hotspot.linkId}
    data-testid={`play-hotspot-${hotspot.linkId}`}
    data-trigger={hotspot.trigger}
    data-blocked={hotspot.blocked ? "true" : undefined}
    data-pointed={pointed || undefined}
    onClick={(event) => {
      if (!inactive) onActivate(hotspot, event.currentTarget);
    }}
    onPointerEnter={(event) => {
      // A finger comes over what it touches, also to scroll: there the link opens with a tap.
      if (hotspot.trigger === "hover" && event.pointerType !== "touch" && !inactive && graceOk()) {
        onActivate(hotspot, event.currentTarget);
      }
    }}
  />
);

export const HotspotOverlay: React.FC<HotspotOverlayProps> = ({
  frameId,
  hotspots,
  frameWidth,
  frameHeight,
  onActivate,
  canClose = false,
  pointed = null,
  testId = "play-hotspots",
  controls = [],
  orderOf,
  paintOrderOf,
  onControlFlags,
  grown = false,
}) => {
  const { t } = useI18n();
  // A frame that a look makes larger or smaller can move: in the middle of its window, or by its scrolling. The
  // place it had at rest is kept, so the control under the pointer can be held there too.
  const layerRef = React.useRef<HTMLDivElement>(null);
  const restOriginRef = React.useRef<{ x: number; y: number } | null>(null);
  const grownRef = React.useRef(grown);
  grownRef.current = grown;
  const [shift, setShift] = React.useState({ x: 0, y: 0 });
  React.useLayoutEffect(() => {
    const layer = layerRef.current;
    const rest = restOriginRef.current;
    const now = grown && layer ? originOf(layer) : null;
    // CSS px of the screen in one of the frame.
    const scale = now && now.width > 0 ? now.width / frameWidth : 1;
    const next = now && rest ? { x: (rest.x - now.x) / scale, y: (rest.y - now.y) / scale } : { x: 0, y: 0 };
    setShift((before) => (before.x === next.x && before.y === next.y ? before : next));
  }, [grown, frameWidth, frameHeight]);
  const shownAt = React.useRef(0);
  const pointerFocusRef = React.useRef(false);
  // The flags as they are now, kept apart from the state so that two changes in one event each see
  // the other's result; `onControlFlags` goes out from the difference, never from a stale closure.
  const flagsRef = React.useRef<Record<string, FlagState>>({});
  // Controls whose Enter keydown has been seen and whose keyup has not: a keyup that lands on a
  // control whose keydown happened elsewhere (focus came back while Enter was held) must not
  // activate it.
  const enterArmedRef = React.useRef(new Set<string>());
  const lastControlsRef = React.useRef<readonly PlayControlOverlay[]>(controls);
  const onControlFlagsRef = React.useRef(onControlFlags);
  React.useEffect(() => {
    onControlFlagsRef.current = onControlFlags;
  }, [onControlFlags]);
  const [flags, setFlags] = React.useState<Record<string, FlagState>>({});

  const commitFlags = React.useCallback((next: Record<string, FlagState>) => {
    if (!grownRef.current && layerRef.current) restOriginRef.current = originOf(layerRef.current);
    const previous = flagsRef.current;
    flagsRef.current = next;
    setFlags(next);
    const emit = onControlFlagsRef.current;
    if (!emit) return;
    const controlFor = (key: string) => lastControlsRef.current.find((entry) => controlKey(entry.control) === key)?.control;
    for (const [key, state] of Object.entries(next)) {
      const before = previous[key];
      if (before?.hovered === state.hovered && before?.pressed === state.pressed && before?.focused === state.focused) continue;
      const control = controlFor(key);
      if (control) emit(control, { disabled: control.disabled, pressed: state.pressed, focused: state.focused, hovered: state.hovered });
    }
    for (const [key, before] of Object.entries(previous)) {
      if (!(key in next) && (before.hovered || before.pressed || before.focused)) {
        const control = controlFor(key);
        if (control) emit(control, { disabled: control.disabled, pressed: false, focused: false, hovered: false });
      }
    }
  }, []);

  // A new frame ends the flags of the old one, and says so: the picture goes back to rest.
  // An Enter keydown from the old frame leaves nothing armed here.
  React.useEffect(() => {
    shownAt.current = Date.now();
    enterArmedRef.current.clear();
    if (Object.values(flagsRef.current).some((state) => state.hovered || state.pressed || state.focused)) commitFlags({});
  }, [frameId, commitFlags]);
  // A variant change gives the controls new values while the pointer and the focus stay put:
  // the flags hold, but the look must be worked out again from the flags and the new values.
  // The frame change above has already cleared the flags when the frame itself changes.
  const controlsSignature = React.useMemo(
    () => controls.map((entry) => `${controlKey(entry.control)}:${entry.control.componentId}:${JSON.stringify(entry.control.values)}`).join("|"),
    [controls],
  );
  React.useEffect(() => {
    const emit = onControlFlagsRef.current;
    if (!emit) return;
    for (const entry of controls) {
      const state = flagsRef.current[controlKey(entry.control)];
      if (state && (state.hovered || state.pressed || state.focused)) {
        emit(entry.control, { disabled: entry.control.disabled, pressed: state.pressed, focused: state.focused, hovered: state.hovered });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlsSignature]);
  // A control that disappears while the pointer or the focus is on it leaves its flags behind:
  // the browser sends no leave for an element that is gone, and when it comes back it would
  // show the hover or pressed look with nobody there. Drop the flags of every control that is
  // no longer in `controls`, and tell `onControlFlags`.
  React.useEffect(() => {
    const present = new Set(controls.map((entry) => controlKey(entry.control)));
    if (Object.keys(flagsRef.current).some((key) => !present.has(key))) {
      commitFlags(Object.fromEntries(Object.entries(flagsRef.current).filter(([key]) => present.has(key))));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlsSignature]);
  // Updated last: `commitFlags` reads the controls of the flags it is clearing, which are
  // the ones before this render's list.
  React.useEffect(() => {
    lastControlsRef.current = controls;
  }, [controls]);

  // The pointer let go anywhere, or the window lost focus: the pressed look ends, and the flags
  // follow. A cancel is not tied to a button.
  React.useEffect(() => {
    const clearPressed = (event: PointerEvent) => {
      if (event.type === "pointerup" && event.button !== 0) return;
      if (!Object.values(flagsRef.current).some((state) => state.pressed)) return;
      commitFlags(Object.fromEntries(Object.entries(flagsRef.current).map(([key, state]) => [key, { ...state, pressed: false }])));
    };
    const clearAll = () => {
      enterArmedRef.current.clear();
      if (!Object.values(flagsRef.current).some((state) => state.hovered || state.pressed || state.focused)) return;
      commitFlags({});
    };
    window.addEventListener("blur", clearAll);
    window.addEventListener("pointerup", clearPressed);
    window.addEventListener("pointercancel", clearPressed);
    return () => {
      window.removeEventListener("blur", clearAll);
      window.removeEventListener("pointerup", clearPressed);
      window.removeEventListener("pointercancel", clearPressed);
    };
  }, [commitFlags]);

  const hotspotLabel = (hotspot: PlayHotspot): string => {
    const variant = hotspot.variant;
    const target = hotspot.targetName ?? "";
    const idle = hotspot.action === "close_overlay" && !canClose;
    return hotspot.problem
      ? t(`proto.variantProblem.${hotspot.problem}`)
      : hotspot.blocked
      ? t("play.hotspot.blocked")
      : idle
        ? t("play.hotspot.nothingToClose")
        : variant
          ? t("play.hotspot.ariaVariant", {
              instance: variant.instanceName ?? t("proto.deletedLayer"),
              values: variantValuesText(variant.values),
              layer: hotspot.nodeName,
            })
          : hotspot.action === "close_overlay"
            ? t("play.hotspot.ariaClose", { layer: hotspot.nodeName })
            : t(hotspot.action === "open_overlay" ? "play.hotspot.ariaOpen" : "play.hotspot.aria", {
                frame: target,
                layer: hotspot.nodeName,
              });
  };

  const clamp = (rect: HotspotRect) => {
    const x = Math.max(0, rect.x);
    const y = Math.max(0, rect.y);
    const width = Math.min(frameWidth, rect.x + rect.width) - x;
    const height = Math.min(frameHeight, rect.y + rect.height) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  };

  const styleOf = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }): React.CSSProperties => ({
    left: `${(x / frameWidth) * 100}%`,
    top: `${(y / frameHeight) * 100}%`,
    width: `${(width / frameWidth) * 100}%`,
    height: `${(height / frameHeight) * 100}%`,
  });

  const setFlag = React.useCallback(
    (control: PlayControl, patch: Partial<FlagState>) => {
      const key = controlKey(control);
      const previous = flagsRef.current[key];
      const base: FlagState = { hovered: false, pressed: false, focused: false };
      const next: FlagState = { ...base, ...previous, ...patch };
      if (previous?.hovered === next.hovered && previous?.pressed === next.pressed && previous?.focused === next.focused) return;
      commitFlags({ ...flagsRef.current, [key]: next });
    },
    [commitFlags],
  );

  // Hover and pressed hold for the control around the one touched, as in CSS: never for the ones inside it.
  const setFlagForFamily = (control: PlayControl, patch: Partial<FlagState>) => {
    for (const entry of controls) {
      if (containsControl(entry.control, control)) setFlag(entry.control, patch);
    }
  };

  // What is wrong is said beside the place, so the design under it stays seen: a red edge alone would not say it.
  const broken = (rect: NonNullable<ReturnType<typeof clamp>>, words: string, paint = 1) => (
    <BrokenLinkBadge box={rect} frameWidth={frameWidth} frameHeight={frameHeight} zIndex={paint}>{words}</BrokenLinkBadge>
  );

  const renderHotspot = (hotspot: PlayHotspot, rect: NonNullable<ReturnType<typeof clamp>>, paint?: number) => (
    <React.Fragment key={hotspot.linkId}>
    <HotspotButton
      hotspot={hotspot}
      style={{ ...styleOf(rect), ...(paint !== undefined ? { zIndex: paint } : {}) }}
      label={hotspotLabel(hotspot)}
      inactive={hotspot.blocked || (hotspot.action === "close_overlay" && !canClose)}
      pointed={hotspot.linkId === pointed}
      graceOk={() => Date.now() - shownAt.current >= HOVER_GRACE_MS}
      onActivate={onActivate}
    />
    {hotspot.blocked ? broken(rect, hotspotLabel(hotspot), paint) : null}
    </React.Fragment>
  );

  if (controls.length === 0) {
    return (
      <div ref={layerRef} className="lh-play-hotspots" data-testid={testId}>
        {hotspots.map((hotspot) => {
          if (!hotspot.rect || hotspot.trigger === "after_delay") return null;
          const clamped = clamp(hotspot.rect);
          if (!clamped) return null;
          return renderHotspot(hotspot, clamped, paintOrderOf?.(hotspot.nodeId));
        })}
      </div>
    );
  }

  // With controls in the frame, every element stands in layer order.
  type Item =
    | { kind: "hotspot"; hotspot: PlayHotspot; rect: NonNullable<ReturnType<typeof clamp>>; order: number; paint?: number }
    | { kind: "control"; entry: PlayControlOverlay; hotspots: PlayHotspot[]; rect: NonNullable<ReturnType<typeof clamp>>; order: number; paint?: number };
  const items: Item[] = [];
  for (const hotspot of hotspots) {
    if (!hotspot.rect || hotspot.trigger === "after_delay") continue;
    const rect = clamp(hotspot.rect);
    if (!rect) continue;
    const merged = controls.find((entry) => entry.control.instanceId === hotspot.nodeId && entry.control.path.length === 0 && entry.rect);
    if (!merged) items.push({ kind: "hotspot", hotspot, rect, order: orderOf?.(hotspot.nodeId) ?? Number.MAX_SAFE_INTEGER, paint: paintOrderOf?.(hotspot.nodeId) });
  }
  // In a grown frame a control the pointer or the keys are on, and what is inside it, is held where it was at
  // rest as well as where it is drawn now, above the others: a look that moves it never takes it from under the
  // pointer, which would end the look, bring the control back and start it again.
  const held = grown ? controls.filter((entry) => Object.values(flags[controlKey(entry.control)] ?? {}).some(Boolean)) : [];
  const isHeld = (control: PlayControl) => held.some((entry) => containsControl(entry.control, control));
  for (const entry of controls) {
    const drawn = clamp(entry.rect);
    const rest = entry.restRect && isHeld(entry.control) ? { ...entry.restRect, x: entry.restRect.x + shift.x, y: entry.restRect.y + shift.y } : null;
    const rect = rest ? (drawn ? union(drawn, rest) : rest) : drawn;
    if (!rect) continue;
    // A link that opens by itself after a delay is not pressed: it neither names the control nor marks it as an opener.
    const links = hotspots.filter((candidate) => candidate.nodeId === entry.control.instanceId && entry.control.path.length === 0 && candidate.rect && candidate.trigger !== "after_delay");
    items.push({ kind: "control", entry, hotspots: links, rect, order: orderOf?.(entry.control.instanceId) ?? Number.MAX_SAFE_INTEGER, paint: paintOrderOf?.(entry.control.instanceId) });
  }
  items.sort((a, b) => a.order - b.order);
  // A held control stands above everything that is drawn over it.
  const above = 1 + Math.max(0, ...items.map((item) => item.paint ?? 0));

  return (
    <div ref={layerRef} className="lh-play-hotspots" data-testid={testId}>
      {items.map((item) => {
        if (item.kind === "hotspot") return renderHotspot(item.hotspot, item.rect, item.paint);
        const { entry, hotspots: links, rect } = item;
        const { control } = entry;
        const key = controlKey(control);
        const state = flags[key] ?? { hovered: false, pressed: false, focused: false };
        const inactiveFor = (hotspot: PlayHotspot) => hotspot.blocked || (hotspot.action === "close_overlay" && !canClose);
        const activate = (element: HTMLElement, trigger: "click" | "hover") => {
          if (control.disabled) return;
          for (const hotspot of links) if (hotspot.trigger === trigger && !inactiveFor(hotspot)) onActivate(hotspot, element);
        };
        const label = links.length > 0 ? hotspotLabel(links[0]!) : control.name;
        const blockedLink = links.find((hotspot) => hotspot.blocked);
        const style = { ...styleOf(rect), ...(item.paint !== undefined ? { zIndex: item.paint } : {}), ...(isHeld(control) ? { zIndex: above + control.path.length } : {}) };
        const common = {
          className: "lh-play-hotspot",
          style,
          "aria-label": label,
          "aria-haspopup": links.some((hotspot) => hotspot.action === "open_overlay") ? "dialog" : undefined,
          "data-control-key": key,
          "data-testid": `play-control-${key}`,
          "data-pointed": links.some((hotspot) => hotspot.linkId === pointed) || undefined,
          ...(links.length > 0 ? { "data-link-openers": links.map((hotspot) => hotspot.linkId).join(" ") } : {}),
          ...(links.length > 0 ? { "data-link-opener": links[0]!.linkId } : {}),
          ...(links.length > 0 ? { "data-trigger": links[0]!.trigger } : {}),
          ...(blockedLink ? { "data-blocked": "true" } : {}),
          ...(state.focused && drawsLook(control, { focused: true }) ? { "data-focus-look": "true" } : {}),
          ...((state.hovered && drawsLook(control, { hovered: true })) || (state.pressed && drawsLook(control, { pressed: true })) ? { "data-own-look": "true" } : {}),
        } as const;
        const onPointerOver = (event: React.PointerEvent<HTMLElement>) => {
          if (control.disabled || (event.pointerType !== "mouse" && event.pointerType !== "pen")) return;
          setFlagForFamily(control, { hovered: true });
          if (Date.now() - shownAt.current >= HOVER_GRACE_MS) activate(event.currentTarget, "hover");
        };
        const onPointerOut = (event: React.PointerEvent<HTMLElement>) => {
          const next = (event.relatedTarget as Element | null)?.closest?.("[data-control-key]")?.getAttribute("data-control-key");
          const inside = next ? controls.some((entry) => controlKey(entry.control) === next && containsControl(control, entry.control)) : false;
          if (inside) return;
          for (const entry of controls) if (flagsRef.current[controlKey(entry.control)]?.hovered) setFlag(entry.control, { hovered: false });
        };
        const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
          if (event.button !== 0 || control.disabled) return;
          if (event.pointerType === "mouse" || event.pointerType === "pen") pointerFocusRef.current = true;
          setFlagForFamily(control, { pressed: true });
        };
        const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
          if (event.button !== 0 || control.disabled) return;
          pointerFocusRef.current = false;
          setFlagForFamily(control, { pressed: false });
        };
        const onPointerCancel = () => {
          if (control.disabled) return;
          pointerFocusRef.current = false;
          setFlagForFamily(control, { pressed: false });
        };
        const onFocus = (event: React.FocusEvent<HTMLElement>) => {
          if (control.disabled) return;
          setFlag(control, { focused: event.currentTarget.matches(":focus-visible") && !pointerFocusRef.current });
          pointerFocusRef.current = false;
        };
        const onBlur = () => {
          // An Enter keydown cut by the blur leaves nothing armed: a later keyup on this
          // control must not open it.
          enterArmedRef.current.delete(key);
          setFlag(control, { focused: false });
          setFlagForFamily(control, { pressed: false });
        };
        const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
          if (control.disabled || event.repeat) return;
          pointerFocusRef.current = false;
          const link = control.role === "link";
          if (event.key === "Enter" || (!link && event.key === " ")) {
            // A button clicks by itself on Enter and Space; only a link without an address needs the help.
            if (link) {
              event.preventDefault();
              enterArmedRef.current.add(key);
            }
            setFlagForFamily(control, { pressed: true });
          }
        };
        const onKeyUp = (event: React.KeyboardEvent<HTMLElement>) => {
          if (control.disabled) return;
          const link = control.role === "link";
          if (event.key === "Enter" || (!link && event.key === " ")) {
            if (link) event.preventDefault();
            setFlagForFamily(control, { pressed: false });
            // Only a keyup whose keydown happened on this same control activates the link:
            // Enter activates a native button on keydown, so closing an overlay with Enter
            // restores focus to the opener and the keyup lands here.
            if (link && event.key === "Enter" && enterArmedRef.current.delete(key)) activate(event.currentTarget, "click");
          }
        };
        const note = blockedLink ? broken(rect, hotspotLabel(blockedLink), item.paint) : null;
        if (control.role === "link") {
          return (
            <React.Fragment key={key}>
            <a
              {...common}
              role="link"
              tabIndex={control.disabled ? -1 : 0}
              aria-disabled={control.disabled || undefined}
              onClick={(event) => {
                event.preventDefault();
                activate(event.currentTarget, "click");
              }}
              onPointerOver={onPointerOver}
              onPointerOut={onPointerOut}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onFocus={onFocus}
              onBlur={onBlur}
              onKeyDown={onKeyDown}
              onKeyUp={onKeyUp}
            />
            {note}
            </React.Fragment>
          );
        }
        return (
          <React.Fragment key={key}>
          <button
            type="button"
            {...common}
            tabIndex={0}
            disabled={control.disabled || undefined}
            onClick={(event) => activate(event.currentTarget, "click")}
            onPointerOver={onPointerOver}
            onPointerOut={onPointerOut}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onFocus={onFocus}
            onBlur={onBlur}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
          />
          {note}
          </React.Fragment>
        );
      })}
    </div>
  );
};
