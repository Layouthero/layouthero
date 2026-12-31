/**
 * @vitest-environment jsdom
 *
 * Controls over the rendered frame: a button is a <button>, a link an <a role="link">, and the
 * flags go out as the pointer and the keys move. A control inside another holds the outer one's
 * hover and pressed; a prototype link on the same instance is the same element.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComponentSet, PlayControl } from "@layouthero/core";
import { HotspotOverlay, HOVER_GRACE_MS, type PlayControlOverlay } from "./HotspotOverlay.tsx";
import type { PlayHotspot } from "./hotspots.ts";

afterEach(() => cleanup());

const set = { id: { value: "set-1" }, name: "Button", axes: [{ id: { value: "axis-1" }, name: "State", values: ["rest", "hover", "focus"], states: { hover: "hover", focus: "focus" } }, { id: { value: "axis-2" }, name: "Size", values: ["small", "large"] }], members: [
  { component_id: { value: "comp-rest" }, values: ["rest", "small"] },
  { component_id: { value: "comp-hover" }, values: ["hover", "small"] },
  { component_id: { value: "comp-focus" }, values: ["focus", "small"] },
  { component_id: { value: "comp-large" }, values: ["rest", "large"] },
] } as unknown as ComponentSet;

function control(over: Partial<PlayControl> = {}): PlayControl {
  return {
    instanceId: "inst-1",
    path: [],
    componentId: "comp-rest",
    name: "Continue",
    role: "button",
    values: ["rest", "small"],
    set,
    disabled: false,
    ...over,
  } as unknown as PlayControl;
}

function entry(controlOver: Partial<PlayControl> = {}, rect = { x: 0, y: 0, width: 50, height: 50 }): PlayControlOverlay {
  return { control: control(controlOver), rect };
}

const pointerEvent = (kind: string, pointerType: string, init: MouseEventInit = {}) => Object.assign(new MouseEvent(kind, { bubbles: true, ...init }), { pointerType });

it("a button is a <button> and a link is an <a role=link>", () => {
  const onFlags = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry(), entry({ instanceId: "inst-2", role: "link" })]}
      onControlFlags={onFlags}
    />,
  );
  const button = screen.getByTestId("play-control-inst-1/");
  expect(button.tagName).toBe("BUTTON");
  expect(button.getAttribute("type")).toBe("button");
  const link = screen.getByTestId("play-control-inst-2/");
  expect(link.tagName).toBe("A");
  expect(link.getAttribute("role")).toBe("link");
  expect(link.tabIndex).toBe(0);
});

it("a disabled button is disabled and a disabled link is aria-disabled and out of the tab order", () => {
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry({ disabled: true }), entry({ instanceId: "inst-2", role: "link", disabled: true })]}
    />,
  );
  expect((screen.getByTestId("play-control-inst-1/") as HTMLButtonElement).disabled).toBe(true);
  const link = screen.getByTestId("play-control-inst-2/");
  expect(link.getAttribute("aria-disabled")).toBe("true");
  expect(link.tabIndex).toBe(-1);
});

it("a mouse hover sets hovered, a finger does not; press sets pressed until release", () => {
  const onFlags = vi.fn();
  render(
    <HotspotOverlay frameId="f" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />,
  );
  const place = screen.getByTestId("play-control-inst-1/");
  fireEvent(place, pointerEvent("pointerover", "touch"));
  expect(onFlags).not.toHaveBeenCalled();
  fireEvent(place, pointerEvent("pointerover", "mouse"));
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-1" }), expect.objectContaining({ hovered: true }));
  fireEvent(place, pointerEvent("pointerdown", "mouse", { button: 0 }));
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: true }));
  fireEvent(place, pointerEvent("pointerup", "mouse"));
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: false }));
});

it("Space presses a button until keyup and Enter activates a link on keyup", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onFlags = vi.fn();
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
      onControlFlags={onFlags}
    />,
  );
  const link = screen.getByTestId("play-control-inst-2/");
  fireEvent.keyDown(link, { key: "Enter" });
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: true }));
  expect(onActivate).not.toHaveBeenCalled();
  fireEvent.keyUp(link, { key: "Enter" });
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: false }));
  expect(onActivate).toHaveBeenCalledTimes(1);
});

it("Space presses a button until keyup", () => {
  const onFlags = vi.fn();
  render(<HotspotOverlay frameId="f" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />);
  const place = screen.getByTestId("play-control-inst-1/");
  fireEvent.keyDown(place, { key: " " });
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: true }));
  fireEvent.keyUp(place, { key: " " });
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: false }));
});

it("hovering an inner control holds the outer one's hover", () => {
  const onFlags = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry(), entry({ instanceId: "inst-1", path: ["inner"] })]}
      onControlFlags={onFlags}
    />,
  );
  fireEvent(screen.getByTestId("play-control-inst-1/inner"), pointerEvent("pointerover", "mouse"));
  expect(onFlags).toHaveBeenCalledWith(expect.objectContaining({ path: [] }), expect.objectContaining({ hovered: true }));
});

it("a button with a prototype link is not stopped from clicking by itself", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2" })]}
    />,
  );
  const place = screen.getByTestId("play-control-inst-2/");
  // The browser clicks a button on Enter and Space by itself: the key handlers must not prevent the default.
  expect(fireEvent.keyDown(place, { key: "Enter" })).toBe(true);
  expect(fireEvent.keyUp(place, { key: "Enter" })).toBe(true);
  expect(fireEvent.keyDown(place, { key: " " })).toBe(true);
  expect(fireEvent.keyUp(place, { key: " " })).toBe(true);
});

it("a control that disappears while pressed comes back at rest", () => {
  const onFlags = vi.fn();
  const withControls = (controls: PlayControlOverlay[]) => (
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={controls}
      onControlFlags={onFlags}
    />
  );
  const { rerender } = render(withControls([entry()]));
  const place = screen.getByTestId("play-control-inst-1/");
  fireEvent(place, pointerEvent("pointerdown", "mouse", { button: 0 }));
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-1" }), expect.objectContaining({ pressed: true }));
  // The press hides the control: the browser sends no pointer up for a gone element, so the
  // pressed flag must be dropped and said so.
  rerender(withControls([]));
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-1" }), expect.objectContaining({ pressed: false, hovered: false, focused: false }));
  // It comes back with nobody on it: the rest look, not the pressed one.
  onFlags.mockClear();
  rerender(withControls([entry()]));
  expect(onFlags).not.toHaveBeenCalled();
  const back = screen.getByTestId("play-control-inst-1/");
  fireEvent(back, pointerEvent("pointerup", "mouse"));
  // A release on the returned control says rest, never the pressed look that was held.
  expect(onFlags.mock.calls.every(([, flags]) => !flags.pressed)).toBe(true);
});

it("a variant change keeps the held flags and re-emits them with the new values", () => {
  const onFlags = vi.fn();
  const renderWith = (values: string[]) =>
    render(
      <HotspotOverlay
        frameId="f"
        hotspots={[]}
        frameWidth={100}
        frameHeight={100}
        onActivate={vi.fn()}
        controls={[entry({ values })]}
        onControlFlags={onFlags}
      />,
    );
  const { rerender } = renderWith(["rest", "small"]);
  const place = screen.getByTestId("play-control-inst-1/");
  fireEvent(place, pointerEvent("pointerover", "mouse"));
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ values: ["rest", "small"] }), expect.objectContaining({ hovered: true }));
  // The variant changes under the resting pointer: the hover holds, and the look is worked
  // out again from the flag and the control's new values.
  onFlags.mockClear();
  rerender(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry({ values: ["rest", "large"] })]}
      onControlFlags={onFlags}
    />,
  );
  expect(onFlags).toHaveBeenCalledWith(expect.objectContaining({ values: ["rest", "large"] }), expect.objectContaining({ hovered: true }));
  // The same holds for a Space press held through another variant change.
  fireEvent.keyDown(place, { key: " " });
  onFlags.mockClear();
  rerender(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry({ values: ["rest", "medium"] })]}
      onControlFlags={onFlags}
    />,
  );
  expect(onFlags).toHaveBeenCalledWith(expect.objectContaining({ values: ["rest", "medium"] }), expect.objectContaining({ pressed: true }));
});

it("a press on a control does not take the focus look from the next control on Tab", () => {
  const onFlags = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry(), entry({ instanceId: "inst-2" })]}
      onControlFlags={onFlags}
    />,
  );
  const first = screen.getByTestId("play-control-inst-1/");
  const second = screen.getByTestId("play-control-inst-2/");
  const realMatches = Element.prototype.matches;
  // jsdom never matches :focus-visible; Tab focus would.
  Element.prototype.matches = function (selector: string) {
    return selector === ":focus-visible" ? true : realMatches.call(this, selector);
  };
  try {
    // A press on the first control marks pointer focus; the press ends, so the mark goes with it.
    fireEvent(first, pointerEvent("pointerdown", "mouse", { button: 0 }));
    fireEvent(first, pointerEvent("pointerup", "mouse"));
    onFlags.mockClear();
    fireEvent.focus(second);
    expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-2" }), expect.objectContaining({ focused: true }));
  } finally {
    Element.prototype.matches = realMatches;
  }
});

it("a link whose Enter keydown is cut by a blur does not open on the later keyup", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
    />,
  );
  const link = screen.getByTestId("play-control-inst-2/");
  fireEvent.keyDown(link, { key: "Enter" });
  fireEvent.blur(link);
  fireEvent.keyUp(link, { key: "Enter" });
  expect(onActivate).not.toHaveBeenCalled();
});

it("a link whose Enter keydown is cut by a frame change does not open on the later keyup", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  const { rerender } = render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
    />,
  );
  const link = screen.getByTestId("play-control-inst-2/");
  fireEvent.keyDown(link, { key: "Enter" });
  rerender(
    <HotspotOverlay
      frameId="g"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
    />,
  );
  fireEvent.keyUp(link, { key: "Enter" });
  expect(onActivate).not.toHaveBeenCalled();
});

it("a link whose Enter keydown is cut by the window losing focus does not open on the later keyup", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
    />,
  );
  const link = screen.getByTestId("play-control-inst-2/");
  fireEvent.keyDown(link, { key: "Enter" });
  fireEvent(window, new Event("blur"));
  fireEvent.keyUp(link, { key: "Enter" });
  expect(onActivate).not.toHaveBeenCalled();
});

it("a keyup with no keydown on this control does not activate a link", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
    />,
  );
  const link = screen.getByTestId("play-control-inst-2/");
  // Focus came back to the link while Enter was held elsewhere: the keyup lands here, but the
  // keydown happened on another control, so it must not open the link again.
  fireEvent.keyUp(link, { key: "Enter" });
  expect(onActivate).not.toHaveBeenCalled();
});

it("Enter on a link activates once, however long it is held", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2", role: "link" })]}
    />,
  );
  const link = screen.getByTestId("play-control-inst-2/");
  fireEvent.keyDown(link, { key: "Enter" });
  fireEvent.keyDown(link, { key: "Enter", repeat: true });
  fireEvent.keyDown(link, { key: "Enter", repeat: true });
  expect(onActivate).not.toHaveBeenCalled();
  fireEvent.keyUp(link, { key: "Enter" });
  expect(onActivate).toHaveBeenCalledTimes(1);
});

it("blur clears focus and pressed in one step, from the flags as they are now", () => {
  const onFlags = vi.fn();
  render(<HotspotOverlay frameId="f" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />);
  const place = screen.getByTestId("play-control-inst-1/");
  Object.defineProperty(place, "matches", { value: () => true, configurable: true });
  fireEvent.focus(place);
  fireEvent(place, pointerEvent("pointerdown", "mouse", { button: 0 }));
  fireEvent.blur(place);
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-1" }), expect.objectContaining({ focused: false, pressed: false }));
});

it("hovering the outer control does not hover the one inside it", () => {
  const onFlags = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry(), entry({ instanceId: "inst-1", path: ["inner"] })]}
      onControlFlags={onFlags}
    />,
  );
  fireEvent(screen.getByTestId("play-control-inst-1/"), pointerEvent("pointerover", "mouse"));
  expect(onFlags).toHaveBeenCalledWith(expect.objectContaining({ path: [] }), expect.objectContaining({ hovered: true }));
  expect(onFlags).not.toHaveBeenCalledWith(expect.objectContaining({ path: ["inner"] }), expect.objectContaining({ hovered: true }));
});

it("leaving the frame ends its flags, so the picture goes back to rest", () => {
  const onFlags = vi.fn();
  const view = render(
    <HotspotOverlay frameId="f1" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />,
  );
  fireEvent(screen.getByTestId("play-control-inst-1/"), pointerEvent("pointerover", "mouse"));
  fireEvent(screen.getByTestId("play-control-inst-1/"), pointerEvent("pointerdown", "mouse", { button: 0 }));
  view.rerender(<HotspotOverlay frameId="f2" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />);
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-1" }), expect.objectContaining({ hovered: false, pressed: false, focused: false }));
});

it("the window losing focus ends the flags too", () => {
  const onFlags = vi.fn();
  render(<HotspotOverlay frameId="f" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />);
  fireEvent(screen.getByTestId("play-control-inst-1/"), pointerEvent("pointerdown", "mouse", { button: 0 }));
  fireEvent(window, new Event("blur"));
  expect(onFlags).toHaveBeenLastCalledWith(expect.objectContaining({ instanceId: "inst-1" }), expect.objectContaining({ pressed: false }));
});

it("pressed ends when the pointer is let go anywhere, and on cancel", () => {
  const onFlags = vi.fn();
  render(<HotspotOverlay frameId="f" hotspots={[]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} onControlFlags={onFlags} />);
  const place = screen.getByTestId("play-control-inst-1/");
  fireEvent(place, pointerEvent("pointerdown", "mouse", { button: 0 }));
  fireEvent(window, pointerEvent("pointerup", "mouse", { button: 0 }));
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: false }));
  fireEvent(place, pointerEvent("pointerdown", "mouse", { button: 0 }));
  fireEvent(place, pointerEvent("pointercancel", "mouse", { button: 2 }));
  expect(onFlags).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ pressed: false }));
});

it("two links on one control both work and the element carries both", async () => {
  const click = { linkId: "click", nodeId: "inst-1", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const hover = { linkId: "hover", nodeId: "inst-1", nodeName: "Continue", trigger: "hover", action: "navigate", targetName: "Three", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay frameId="f" hotspots={[click, hover]} frameWidth={100} frameHeight={100} onActivate={onActivate} controls={[entry()]} />,
  );
  const place = screen.getByTestId("play-control-inst-1/");
  expect(place.getAttribute("data-link-openers")).toBe("click hover");
  await new Promise((resolve) => setTimeout(resolve, HOVER_GRACE_MS + 20));
  fireEvent(place, pointerEvent("pointerover", "mouse"));
  expect(onActivate).toHaveBeenCalledTimes(1);
  expect(onActivate.mock.calls[0]![0]).toMatchObject({ linkId: "hover" });
  fireEvent.click(place);
  expect(onActivate).toHaveBeenCalledTimes(2);
  expect(onActivate.mock.calls[1]![0]).toMatchObject({ linkId: "click" });
});

it("a broken link on a control says what is wrong beside the place", () => {
  const hotspot = { linkId: "l", nodeId: "inst-1", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Gone", blocked: true, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  render(
    <HotspotOverlay frameId="f" hotspots={[hotspot]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} />,
  );
  const broken = screen.getByTestId("play-control-inst-1/").nextElementSibling;
  expect(broken?.className).toBe("lh-play-note");
  expect(broken?.textContent).toBe(screen.getByTestId("play-control-inst-1/").getAttribute("aria-label"));
});

it("a prototype link on the same instance is one element, in layer order", () => {
  const hotspot = { linkId: "l", nodeId: "inst-2", nodeName: "Continue", trigger: "click", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;
  const onActivate = vi.fn();
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={100}
      onActivate={onActivate}
      controls={[entry({ instanceId: "inst-2" }), entry({ instanceId: "inst-1" }, { x: 60, y: 0, width: 20, height: 20 })]}
      orderOf={(nodeId) => (nodeId === "inst-1" ? 0 : 1)}
    />,
  );
  expect(screen.getAllByTestId(/^play-control-/)).toHaveLength(2);
  const places = [...screen.getByTestId("play-hotspots").children];
  expect(places[0]!.getAttribute("data-testid")).toBe("play-control-inst-1/");
  expect(places[1]!.getAttribute("data-testid")).toBe("play-control-inst-2/");
  fireEvent.click(screen.getByTestId("play-control-inst-2/"));
  expect(onActivate).toHaveBeenCalledTimes(1);
});

it("leaves out our own marks only for the very control that is drawn with a look", () => {
  render(
    <HotspotOverlay
      frameId="f"
      hotspots={[]}
      frameWidth={100}
      frameHeight={100}
      onActivate={vi.fn()}
      controls={[entry(), entry({ instanceId: "inst-2", componentId: "comp-large", values: ["rest", "large"] })]}
    />,
  );
  // The set has a hover and a focus look, but only for the small size.
  const [small, large] = [screen.getByTestId("play-control-inst-1/"), screen.getByTestId("play-control-inst-2/")];
  for (const element of [small, large]) {
    element.matches = (selector: string) => selector === ":focus-visible" || Element.prototype.matches.call(element, selector);
    fireEvent(element, pointerEvent("pointerover", "mouse"));
    fireEvent.focus(element);
  }
  expect([small.dataset.ownLook, small.dataset.focusLook]).toEqual(["true", "true"]);
  expect([large.dataset.ownLook, large.dataset.focusLook]).toEqual([undefined, undefined]);
});

/** A frame of 100 px that a hover made 80 px narrower or 140 px wider, in the middle of its window. */
function grownScene(width: number, drawn: { x: number; y: number; width: number; height: number }) {
  const box = (left: number, size: number) => ({ left, top: 0, width: size, height: 50, right: left + size, bottom: 50, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  let shown = 100;
  const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("lh-play-viewport") ? box(0, 200) : box((200 - shown) / 2, shown);
  });
  const rest = { x: 60, y: 0, width: 40, height: 20 };
  const view = (grown: boolean) => (
    <div className="lh-play-viewport">
      <HotspotOverlay
        frameId="f"
        hotspots={[]}
        frameWidth={grown ? width : 100}
        frameHeight={50}
        grown={grown}
        onActivate={vi.fn()}
        controls={[grown ? { ...entry({}, drawn), restRect: rest } : entry({}, rest)]}
      />
    </div>
  );
  const { rerender } = render(view(false));
  return {
    spy,
    button: () => screen.getByTestId("play-control-inst-1/"),
    grow: () => {
      shown = width;
      rerender(view(true));
    },
  };
}

it.each([
  // The frame shrinks from 100 to 80: it moves 10 px right. The pointer at rest was on 110 to 150 of the window.
  ["shrinks", 80, { x: 40, y: 0, width: 30, height: 20 }, 110, 150],
  ["grows", 140, { x: 60, y: 0, width: 70, height: 20 }, 110, 160],
])("a control in a frame that %s stays where the pointer found it", (_, width, drawn, from, to) => {
  const scene = grownScene(width, drawn);
  fireEvent(scene.button(), pointerEvent("pointerover", "mouse"));
  scene.grow();
  const { left, width: across } = scene.button().style;
  const corner = (200 - width) / 2;
  expect(corner + (parseFloat(left) / 100) * width).toBeLessThanOrEqual(from);
  expect(corner + ((parseFloat(left) + parseFloat(across)) / 100) * width).toBeGreaterThanOrEqual(to - 0.001);
  expect(scene.button().style.zIndex).toBe("1");
  scene.spy.mockRestore();
});

it("holds a control above a hotspot that is drawn later, as long as the pointer is on it", () => {
  const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 100, height: 50, right: 100, bottom: 50, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  const hotspot = { nodeId: "over", linkId: "link-over", rect: { x: 30, y: 0, width: 60, height: 50 }, trigger: "click", action: "navigate", blocked: false, label: "Over", name: "Over", targetName: "Two" } as unknown as PlayHotspot;
  const paint: Record<string, number> = { "inst-1": 4, over: 9 };
  const view = (grown: boolean) => (
    <HotspotOverlay
      frameId="f"
      hotspots={[hotspot]}
      frameWidth={100}
      frameHeight={50}
      grown={grown}
      onActivate={vi.fn()}
      controls={[grown ? { ...entry(), restRect: { x: 0, y: 0, width: 50, height: 50 } } : entry()]}
      paintOrderOf={(nodeId) => paint[nodeId]!}
    />
  );
  const { rerender, container } = render(view(false));
  const button = screen.getByTestId("play-control-inst-1/");
  const over = [...container.querySelectorAll<HTMLElement>(".lh-play-hotspot")].find((element) => element !== button)!;
  expect([button.style.zIndex, over.style.zIndex]).toEqual(["4", "9"]);
  fireEvent(button, pointerEvent("pointerover", "mouse"));
  rerender(view(true));
  expect(Number(screen.getByTestId("play-control-inst-1/").style.zIndex)).toBeGreaterThan(9);
  spy.mockRestore();
});

it("a link after a delay does not name the control or mark it as something that opens", () => {
  const link = (over: Partial<PlayHotspot>) => ({ linkId: "late", nodeId: "inst-1", nodeName: "Continue", trigger: "after_delay", action: "open_overlay", targetName: "Two", blocked: true, rect: { x: 0, y: 0, width: 50, height: 50 }, ...over }) as unknown as PlayHotspot;
  const { unmount } = render(<HotspotOverlay frameId="f" hotspots={[link({})]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} />);
  const alone = screen.getByRole("button", { name: "Continue" });
  for (const name of ["aria-haspopup", "data-link-openers", "data-link-opener", "data-trigger", "data-blocked"]) expect(alone.getAttribute(name)).toBeNull();
  unmount();
  render(<HotspotOverlay frameId="f" hotspots={[link({}), link({ linkId: "press", trigger: "click", action: "navigate", blocked: false })]} frameWidth={100} frameHeight={100} onActivate={vi.fn()} controls={[entry()]} />);
  const both = screen.getByTestId("play-control-inst-1/");
  expect(both.getAttribute("data-link-openers")).toBe("press");
  expect(both.getAttribute("data-trigger")).toBe("click");
});
