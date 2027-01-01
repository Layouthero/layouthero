// Prototype preview (M6-05, option B): navigation over the existing Plan brief. Nothing here is
// stored: a transition is a `BriefAction` between two states, each state belongs to a screen and a
// screen may be linked to a canvas frame (`BriefScreen.frameId`). Pure functions, no DOM, no React.

import {
  validateBriefGraph,
  type BriefAction,
  type BriefDocument,
  type BriefIssueCode,
  type PrototypeOverlay,
} from "@layouthero/core";

/** Why a transition cannot be followed. Codes reuse the brief diagnostics where one exists. */
export type PlayBlockReason =
  /** `DANGLING_TRANSITION`: the action points at a state that is not in the brief. */
  | "DANGLING_TRANSITION"
  /** `MISSING_FRAME`: the target screen is linked to a frame that no longer exists. */
  | "MISSING_FRAME"
  /** The target screen is not linked to any frame (the brief has no issue for it; Plan shows "No linked frame"). */
  | "NO_FRAME";

export interface PlayTransition {
  actionId: string;
  /** The action text from the brief. */
  action: string;
  fromStateId: string;
  fromStateName: string;
  toStateId: string;
  targetScreenId: string | null;
  targetScreenName: string | null;
  /** Frame to open. `null` whenever `blocked` is set. */
  targetFrameId: string | null;
  blocked: PlayBlockReason | null;
  /** Brief diagnostic behind `blocked`, when there is one (the ids `validateBriefGraph` reports). */
  issueCode: BriefIssueCode | null;
}

export interface PlayableFrame {
  frameId: string;
  screenId: string;
  screenName: string;
}

function knownSet(knownFrameIds: Iterable<string>): Set<string> {
  return new Set(knownFrameIds);
}

/** Frames that a brief screen is linked to and that exist in the project, in screen order. One entry per frame. */
export function playableFrames(brief: BriefDocument, knownFrameIds: Iterable<string>): PlayableFrame[] {
  const known = knownSet(knownFrameIds);
  const seen = new Set<string>();
  const out: PlayableFrame[] = [];
  for (const screen of brief.screens) {
    if (!screen.frameId || !known.has(screen.frameId) || seen.has(screen.frameId)) continue;
    seen.add(screen.frameId);
    out.push({ frameId: screen.frameId, screenId: screen.id, screenName: screen.name });
  }
  return out;
}

/** Screens of the brief that are linked to this frame (usually one). */
export function screensForFrame(brief: BriefDocument, frameId: string) {
  return brief.screens.filter((screen) => screen.frameId === frameId);
}

/**
 * Outgoing transitions of every state of the screen(s) linked to `frameId`, in brief order.
 * A blocked transition keeps its row so the reason can be shown; it is never followed.
 */
export function resolveTransitions(
  brief: BriefDocument,
  frameId: string,
  knownFrameIds: Iterable<string>,
): PlayTransition[] {
  const known = knownSet(knownFrameIds);
  const validation = validateBriefGraph(brief, { knownFrameIds: known });
  const danglingActions = new Set(
    validation.issues.filter((issue) => issue.code === "DANGLING_TRANSITION").map((issue) => issue.entityId),
  );
  const missingFrameScreens = new Set(
    validation.issues.filter((issue) => issue.code === "MISSING_FRAME").map((issue) => issue.entityId),
  );

  const stateOwner = new Map<string, { screenId: string; screenName: string; frameId: string | null; stateName: string }>();
  for (const screen of brief.screens) {
    for (const state of screen.states) {
      stateOwner.set(state.id, { screenId: screen.id, screenName: screen.name, frameId: screen.frameId, stateName: state.name });
    }
  }

  const here = new Set(screensForFrame(brief, frameId).map((screen) => screen.id));
  const out: PlayTransition[] = [];
  for (const action of brief.actions) {
    const from = stateOwner.get(action.from);
    if (!from || !here.has(from.screenId)) continue;
    out.push(describe(action, from.stateName, stateOwner.get(action.to), danglingActions, missingFrameScreens, known));
  }
  return out;
}

function describe(
  action: BriefAction,
  fromStateName: string,
  target: { screenId: string; screenName: string; frameId: string | null } | undefined,
  danglingActions: ReadonlySet<string | undefined>,
  missingFrameScreens: ReadonlySet<string | undefined>,
  known: ReadonlySet<string>,
): PlayTransition {
  const base = {
    actionId: action.id,
    action: action.action,
    fromStateId: action.from,
    fromStateName,
    toStateId: action.to,
  };
  if (!target || danglingActions.has(action.id)) {
    return { ...base, targetScreenId: null, targetScreenName: null, targetFrameId: null, blocked: "DANGLING_TRANSITION", issueCode: "DANGLING_TRANSITION" };
  }
  const common = { ...base, targetScreenId: target.screenId, targetScreenName: target.screenName };
  if (!target.frameId) {
    return { ...common, targetFrameId: null, blocked: "NO_FRAME", issueCode: null };
  }
  if (missingFrameScreens.has(target.screenId) || !known.has(target.frameId)) {
    return { ...common, targetFrameId: null, blocked: "MISSING_FRAME", issueCode: "MISSING_FRAME" };
  }
  return { ...common, targetFrameId: target.frameId, blocked: null, issueCode: null };
}

/** Variant values applied in the preview, by instance node id. They never reach the document. */
export type PlayVariants = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Longest back stack kept. A cycle (A → B → A …) must not grow memory without bound. */
export const MAX_PLAY_HISTORY = 200;
/** Deepest overlay stack. Further open requests are ignored. */
export const MAX_PLAY_OVERLAYS = 10;

export interface PlayOverlay extends PrototypeOverlay {
  /** Frame shown above the screen. */
  frameId: string;
  /** Link that opened it; focus returns to that hotspot on close. */
  linkId: string;
}

export interface PlaySession {
  /** Frame the session was opened on; "Restart" returns here. */
  start: string;
  current: string;
  /** Frames left behind, oldest first. */
  history: readonly string[];
  /** Open overlays above `current`, bottom first. Absent until one is opened. */
  overlays?: readonly PlayOverlay[];
  /** The overlay stack at each `history` entry, so Back restores it. Absent until one is opened. */
  overlayHistory?: readonly (readonly PlayOverlay[])[];
  /** Variant values changed in this session. Absent until one is changed. */
  variants?: PlayVariants;
  /** The variant values at each `history` entry, so Back restores them. */
  variantHistory?: readonly PlayVariants[];
  /** Scroll place of the viewport for `current`, in shown px. Absent until a scroll is remembered. */
  scroll?: number;
  /** The scroll place at each `history` entry, so Back restores it. Absent until a scroll is remembered. */
  scrollHistory?: readonly number[];
  /** The steps of `history` that a link to a place made. Absent until such a step. */
  places?: readonly PlayPlace[];
}

/** A step that only moved the view inside the frame already shown. */
export interface PlayPlace {
  /** Index of its entry in `history`. */
  at: number;
  /** The sideways scroll place that was left. */
  left: number;
  /** Which link was followed; the view gives the keyboard back to it. */
  opener: string | null;
}

/** Where the viewport scrolls so a layer's top stands at the top of the visible area, clamped to the frame. */
export function scrollTopForLayer(layerTop: number, scale: number, viewportHeight: number, frameHeight: number): number {
  const shown = frameHeight * scale;
  if (shown <= viewportHeight) return 0;
  return Math.max(0, Math.min(Math.round(layerTop * scale), Math.round(shown - viewportHeight)));
}

/** Remember the viewport's scroll place. Scrolling to the same place changes nothing. */
export function setScroll(session: PlaySession, scrollTop: number): PlaySession {
  if (session.scroll === scrollTop) return session;
  return {
    ...session,
    scroll: scrollTop,
    scrollHistory: session.scrollHistory ?? session.history.map(() => 0),
  };
}

export function startPlay(frameId: string): PlaySession {
  return { start: frameId, current: frameId, history: [] };
}

/** One undoable step to a new frame, overlay stack and variant values. */
function step(
  session: PlaySession,
  frameId: string,
  overlays: readonly PlayOverlay[],
  variants: PlayVariants = session.variants ?? {},
): PlaySession {
  const history = [...session.history, session.current].slice(-MAX_PLAY_HISTORY);
  const next: PlaySession = {
    start: session.start,
    current: frameId,
    history,
    ...(session.scroll !== undefined ? { scroll: session.scroll } : {}),
  };
  // One scroll place per entry of `history`, or Back gives a frame the place of another step.
  if (session.scroll !== undefined || session.scrollHistory !== undefined) {
    const trail = session.scrollHistory ?? session.history.map(() => 0);
    next.scrollHistory = [...trail, session.scroll ?? 0].slice(-MAX_PLAY_HISTORY);
  }
  if (session.places?.length) {
    const dropped = session.history.length + 1 - history.length;
    next.places = session.places.map((place) => ({ ...place, at: place.at - dropped })).filter((place) => place.at >= 0);
  }
  const stack = session.overlays ?? [];
  if (overlays.length > 0 || stack.length > 0 || session.overlayHistory) {
    const trail = session.overlayHistory ?? session.history.map(() => []);
    next.overlays = overlays;
    next.overlayHistory = [...trail, stack].slice(-MAX_PLAY_HISTORY);
  }
  if (Object.keys(variants).length > 0 || session.variantHistory) {
    const trail = session.variantHistory ?? session.history.map(() => ({}));
    next.variants = variants;
    next.variantHistory = [...trail, session.variants ?? {}].slice(-MAX_PLAY_HISTORY);
  }
  return next;
}

/** Switch variant values of one instance. Ignored when the session already holds those values. */
export function setVariant(session: PlaySession, instanceId: string, values: Readonly<Record<string, string>>): PlaySession {
  const all = session.variants ?? {};
  const current = all[instanceId] ?? {};
  if (Object.entries(values).every(([axis, value]) => current[axis] === value)) return session;
  return step(session, session.current, session.overlays ?? [], { ...all, [instanceId]: { ...current, ...values } });
}

/** Follow a transition, remembering the viewport when provided. Opening the current frame with no overlays changes nothing. */
export function goTo(session: PlaySession, frameId: string, scrollTop?: number): PlaySession {
  if (frameId === session.current && !session.overlays?.length) return session;
  const leaving = scrollTop === undefined ? session : setScroll(session, scrollTop);
  const next = step(leaving, frameId, []);
  return next.scrollHistory === undefined ? next : { ...next, scroll: 0 };
}

/** A link to a place on the frame already shown: one step, so that Back returns to where the person was. */
export function goToPlace(
  session: PlaySession,
  overlays: readonly PlayOverlay[],
  from: { top: number; left: number; opener: string | null },
  top: number,
): PlaySession {
  const next = step(setScroll(session, from.top), session.current, overlays);
  const place = { at: next.history.length - 1, left: from.left, opener: from.opener };
  return { ...next, scroll: top, places: [...(next.places ?? []), place] };
}

/** The place step that Back would undo now, if the last step was one. */
export function placeBehind(session: PlaySession): PlayPlace | null {
  return session.places?.find((place) => place.at === session.history.length - 1) ?? null;
}

/** Put a frame on top of the stack. Ignored when it is already the top one, or the stack is full. */
export function openOverlay(session: PlaySession, overlay: PlayOverlay): PlaySession {
  const stack = session.overlays ?? [];
  if (stack[stack.length - 1]?.frameId === overlay.frameId || stack.length >= MAX_PLAY_OVERLAYS) return session;
  return step(session, session.current, [...stack, overlay]);
}

/** Close the top overlay; nothing to do when none is open. */
export function closeOverlay(session: PlaySession): PlaySession {
  const stack = session.overlays ?? [];
  if (stack.length === 0) return session;
  return step(session, session.current, stack.slice(0, -1));
}

export function canGoBack(session: PlaySession): boolean {
  return session.history.length > 0;
}

/** Undo the last step: the previous frame with the overlays and variant values it had. */
export function goBack(session: PlaySession): PlaySession {
  const previous = session.history[session.history.length - 1];
  if (previous === undefined) return session;
  const next: PlaySession = { ...session, current: previous, history: session.history.slice(0, -1) };
  if (session.places) next.places = session.places.filter((place) => place.at < next.history.length);
  if (session.scrollHistory) {
    next.scroll = session.scrollHistory[session.scrollHistory.length - 1] ?? 0;
    next.scrollHistory = session.scrollHistory.slice(0, -1);
  }
  if (session.overlayHistory) {
    next.overlays = session.overlayHistory[session.overlayHistory.length - 1] ?? [];
    next.overlayHistory = session.overlayHistory.slice(0, -1);
  }
  if (session.variantHistory) {
    next.variants = session.variantHistory[session.variantHistory.length - 1] ?? {};
    next.variantHistory = session.variantHistory.slice(0, -1);
  }
  return next;
}

export function canReset(session: PlaySession): boolean {
  return session.current !== session.start || session.history.length > 0;
}

/** Back to the start frame of this session with an empty history, no overlays and the document's variants. */
export function resetPlay(session: PlaySession): PlaySession {
  return startPlay(session.start);
}

/** Route of the preview, optionally on a frame. */
export function playPath(projectId: string, frameId?: string | null): string {
  const base = `/p/${encodeURIComponent(projectId)}/play`;
  return frameId ? `${base}?frame=${encodeURIComponent(frameId)}` : base;
}

/**
 * Where "End preview" and Escape go: the place the preview was opened from, passed in the router
 * state. Only a path inside the same project is accepted; anything else falls back to Plan.
 */
export function safeReturnPath(state: unknown, projectId: string): string {
  const fallback = `/p/${encodeURIComponent(projectId)}/plan`;
  const value = (state as { returnTo?: unknown } | null)?.returnTo;
  if (typeof value !== "string") return fallback;
  const prefix = `/p/${encodeURIComponent(projectId)}/`;
  if (!value.startsWith(prefix) || value.startsWith("//") || /[\\\r\n]/.test(value)) return fallback;
  if (value.startsWith(`${prefix}play`)) return fallback;
  return value;
}
