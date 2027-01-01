import { describe, expect, it } from "vitest";
import {
  MAX_PLAY_HISTORY,
  MAX_PLAY_OVERLAYS,
  closeOverlay,
  openOverlay,
  canGoBack,
  canReset,
  goBack,
  goTo,
  goToPlace,
  placeBehind,
  playableFrames,
  playPath,
  resetPlay,
  resolveTransitions,
  safeReturnPath,
  scrollTopForLayer,
  setScroll,
  setVariant,
  startPlay,
} from "./playNavigation.ts";
import { playBrief } from "./playFixture.test.util.ts";

const brief = playBrief({ home: "fa", detail: "fb", ghost: "f-gone" });
const known = ["fa", "fb"];

describe("resolveTransitions", () => {
  it("lists outgoing transitions of the frame's screen with action text and target screen", () => {
    const rows = resolveTransitions(brief, "fa", known);
    expect(rows.map((row) => row.actionId)).toEqual(["act-open", "act-ghost", "act-none", "act-dangling"]);
    const open = rows[0]!;
    expect(open).toMatchObject({ action: "Otwórz szczegóły", targetScreenName: "Szczegóły", targetFrameId: "fb", blocked: null });
  });

  it("blocks a target whose frame no longer exists with MISSING_FRAME", () => {
    const ghost = resolveTransitions(brief, "fa", known).find((row) => row.actionId === "act-ghost")!;
    expect(ghost).toMatchObject({ blocked: "MISSING_FRAME", issueCode: "MISSING_FRAME", targetFrameId: null, targetScreenName: "Usunięty" });
  });

  it("blocks a target screen without a frame", () => {
    const none = resolveTransitions(brief, "fa", known).find((row) => row.actionId === "act-none")!;
    expect(none).toMatchObject({ blocked: "NO_FRAME", targetFrameId: null, targetScreenName: "Bez ramki" });
  });

  it("blocks a transition to a state that is not in the brief with DANGLING_TRANSITION", () => {
    const dangling = resolveTransitions(brief, "fa", known).find((row) => row.actionId === "act-dangling")!;
    expect(dangling).toMatchObject({ blocked: "DANGLING_TRANSITION", issueCode: "DANGLING_TRANSITION", targetScreenName: null, targetFrameId: null });
  });

  it("follows a cycle without looping: detail leads back to home", () => {
    const rows = resolveTransitions(brief, "fb", known);
    expect(rows.map((row) => [row.actionId, row.targetFrameId])).toEqual([["act-back", "fa"]]);
  });

  it("returns nothing for a frame that no screen links to", () => {
    expect(resolveTransitions(brief, "fz", [...known, "fz"])).toEqual([]);
  });

  it("does not invent transitions: only brief actions appear", () => {
    const empty = { ...brief, actions: [] };
    expect(resolveTransitions(empty, "fa", known)).toEqual([]);
  });
});

describe("playableFrames", () => {
  it("lists linked frames that exist, once each, in screen order", () => {
    expect(playableFrames(brief, known).map((entry) => entry.frameId)).toEqual(["fa", "fb"]);
    expect(playableFrames(brief, ["fb"]).map((entry) => entry.frameId)).toEqual(["fb"]);
  });
  it("is empty when no screen is linked", () => {
    expect(playableFrames(playBrief({ home: null, detail: null, ghost: null }), known)).toEqual([]);
  });
});

describe("play session", () => {
  it("records history, goes back and resets to the start frame", () => {
    let session = startPlay("fa");
    expect(canGoBack(session)).toBe(false);
    expect(canReset(session)).toBe(false);
    session = goTo(session, "fb");
    expect(session).toMatchObject({ start: "fa", current: "fb", history: ["fa"] });
    expect(canGoBack(session)).toBe(true);
    expect(canReset(session)).toBe(true);
    session = goTo(session, "fc");
    expect(session.history).toEqual(["fa", "fb"]);
    session = goBack(session);
    expect(session).toMatchObject({ current: "fb", history: ["fa"] });
    session = goTo(session, "fc");
    session = resetPlay(session);
    expect(session).toEqual({ start: "fa", current: "fa", history: [] });
  });

  it("Back at the start stays put", () => {
    const session = startPlay("fa");
    expect(goBack(session)).toBe(session);
  });

  it("opening the frame that is already shown does not add history", () => {
    const session = startPlay("fa");
    expect(goTo(session, "fa")).toBe(session);
  });

  it("a cycle keeps every step so Back retraces it", () => {
    let session = startPlay("fa");
    for (const next of ["fb", "fa", "fb"]) session = goTo(session, next);
    expect(session.history).toEqual(["fa", "fb", "fa"]);
    session = goBack(goBack(goBack(session)));
    expect(session).toMatchObject({ current: "fa", history: [] });
  });

  it("caps the history so an endless cycle does not grow without bound", () => {
    let session = startPlay("fa");
    for (let i = 0; i < MAX_PLAY_HISTORY + 50; i += 1) session = goTo(session, i % 2 === 0 ? "fb" : "fa");
    expect(session.history).toHaveLength(MAX_PLAY_HISTORY);
    expect(session.start).toBe("fa");
  });
});

describe("scroll places", () => {
  it("remembers the scroll of the frame left behind and restores it on Back", () => {
    let session = goTo(startPlay("fa"), "fb", 300);
    expect(session.scroll).toBe(0);
    session = setScroll(session, 50);
    session = goTo(session, "fc");
    expect(session.scroll).toBe(0);
    session = goBack(session);
    expect(session).toMatchObject({ current: "fb", scroll: 50 });
    session = goBack(session);
    expect(session).toMatchObject({ current: "fa", scroll: 300 });
  });

  it("keeps the scroll through overlays and variant changes, and Restart clears it", () => {
    const start = setScroll(startPlay("fa"), 120);
    const opened = openOverlay(start, { frameId: "m", linkId: "l", modal: true, position: "center" as const });
    expect(opened.scroll).toBe(120);
    const changed = setVariant(opened, "sw", { state: "on" });
    expect(changed.scroll).toBe(120);
    expect(resetPlay(changed)).toEqual(startPlay("fa"));
  });

  it("a link to a place is one step, and every step keeps its own scroll place", () => {
    let session = goToPlace(startPlay("fa"), [], { top: 40, left: 0, opener: "a" }, 900);
    expect(session).toMatchObject({ current: "fa", history: ["fa"], scroll: 900 });
    expect(placeBehind(session)?.opener).toBe("a");
    session = goTo(session, "fb");
    expect(placeBehind(session)).toBeNull();
    session = openOverlay(session, { frameId: "m", linkId: "l", modal: true, position: "center" as const });
    session = goBack(session);
    session = goBack(session);
    expect(session).toMatchObject({ current: "fa", scroll: 900 });
    expect(placeBehind(session)?.opener).toBe("a");
    session = goBack(session);
    expect(session).toMatchObject({ current: "fa", scroll: 40, history: [] });
    expect(placeBehind(session)).toBeNull();
  });

  it("a place step stays the same step when the oldest ones are forgotten", () => {
    let session = startPlay("fa");
    for (let i = 0; i < MAX_PLAY_HISTORY; i += 1) session = goTo(session, i % 2 === 0 ? "fb" : "fa");
    session = goToPlace(session, [], { top: 0, left: 0, opener: "a" }, 10);
    session = goTo(session, "fb");
    session = goBack(session);
    expect(placeBehind(session)?.opener).toBe("a");
    expect(session.scrollHistory).toHaveLength(session.history.length);
  });

  it("scrolling to the same place changes nothing", () => {
    const session = setScroll(startPlay("fa"), 10);
    expect(setScroll(session, 10)).toBe(session);
    expect(goTo(session, "fa", 15)).toBe(session);
    expect(goBack(goTo(startPlay("fa"), "fb")).scroll).toBeUndefined();
  });

  it("puts the layer's top at the top of the visible area, clamped to the frame", () => {
    expect(scrollTopForLayer(200, 1, 400, 1000)).toBe(200);
    expect(scrollTopForLayer(950, 1, 400, 1000)).toBe(600);
    expect(scrollTopForLayer(50, 2, 400, 200)).toBe(0);
    expect(scrollTopForLayer(100, 0.5, 400, 2000)).toBe(50);
  });
});

describe("routes", () => {
  it("builds the play path with an encoded frame", () => {
    expect(playPath("p1")).toBe("/p/p1/play");
    expect(playPath("p1", "a b")).toBe("/p/p1/play?frame=a%20b");
  });
  it("accepts only a return path inside the same project", () => {
    expect(safeReturnPath({ returnTo: "/p/p1/design/overview?node=n1" }, "p1")).toBe("/p/p1/design/overview?node=n1");
    for (const bad of ["https://evil.example/", "//evil.example", "/p/p2/plan", "/p/p1/play?frame=x", "/p/p1/\\x", undefined, 7]) {
      expect(safeReturnPath({ returnTo: bad }, "p1")).toBe("/p/p1/plan");
    }
    expect(safeReturnPath(null, "p1")).toBe("/p/p1/plan");
  });
});

describe("overlay steps", () => {
  const entry = (frameId: string, linkId = frameId) => ({ frameId, linkId, modal: true, position: "center" as const });

  it("opens, closes and undoes each step, keeping the frame history aligned", () => {
    const start = goTo(startPlay("fa"), "fb");
    const opened = openOverlay(start, entry("m1"));
    const stacked = openOverlay(opened, entry("m2"));
    expect(stacked.overlays?.map((item) => item.frameId)).toEqual(["m1", "m2"]);
    const closed = closeOverlay(stacked);
    expect(closed.overlays?.map((item) => item.frameId)).toEqual(["m1"]);
    expect(goBack(closed).overlays?.map((item) => item.frameId)).toEqual(["m1", "m2"]);
    expect(goBack(goBack(goBack(closed))).overlays).toEqual([]);
    expect(goBack(goBack(goBack(goBack(closed))))).toMatchObject({ current: "fa", history: [] });

    const navigated = goTo(stacked, "fc");
    expect(navigated).toMatchObject({ current: "fc", overlays: [] });
    expect(goBack(navigated).overlays?.map((item) => item.frameId)).toEqual(["m1", "m2"]);
    expect(resetPlay(navigated)).toEqual(startPlay("fa"));
  });

  it("ignores closing nothing, reopening the top frame and going past the depth cap", () => {
    const start = startPlay("fa");
    expect(closeOverlay(start)).toBe(start);
    const opened = openOverlay(start, entry("m1"));
    expect(openOverlay(opened, entry("m1"))).toBe(opened);
    let session = start;
    for (let i = 0; i < MAX_PLAY_OVERLAYS + 3; i += 1) session = openOverlay(session, entry(`f${i}`));
    expect(session.overlays).toHaveLength(MAX_PLAY_OVERLAYS);
  });
});

describe("variant values of a session", () => {
  it("are steps that Back restores and Restart clears, together with overlays", () => {
    const start = startPlay("a");
    const on = setVariant(start, "sw", { state: "on" });
    expect(on.variants).toEqual({ sw: { state: "on" } });
    expect(setVariant(on, "sw", { state: "on" })).toBe(on);
    const large = setVariant(on, "sw", { size: "l" });
    expect(large.variants).toEqual({ sw: { state: "on", size: "l" } });
    const moved = goTo(large, "b");
    expect(moved.variants).toEqual(large.variants);
    expect(goBack(moved)).toEqual(large);
    expect(goBack(goBack(moved))).toEqual(on);
    expect(goBack(goBack(goBack(moved))).variants).toEqual({});
    expect(resetPlay(moved)).toEqual(start);

    const overlay = openOverlay(start, { frameId: "m", linkId: "l", modal: true, position: "center" });
    const changed = setVariant(overlay, "sw", { state: "on" });
    expect(changed.overlays).toEqual(overlay.overlays);
    expect(goBack(changed).overlays).toEqual(overlay.overlays);
    expect(goBack(changed).variants).toEqual({});
  });
});
