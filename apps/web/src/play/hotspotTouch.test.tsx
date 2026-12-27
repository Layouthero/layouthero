/**
 * @vitest-environment jsdom
 *
 * A link that opens when the pointer comes over it: a finger comes over whatever it touches, also to scroll the page.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HOVER_GRACE_MS, HotspotOverlay } from "./HotspotOverlay.tsx";
import type { PlayHotspot } from "./hotspots.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const hotspot = { linkId: "l", nodeId: "n", nodeName: "Card", trigger: "hover", action: "navigate", targetName: "Two", blocked: false, rect: { x: 0, y: 0, width: 50, height: 50 } } as unknown as PlayHotspot;

function overlay() {
  const onActivate = vi.fn();
  render(<HotspotOverlay frameId="f" hotspots={[hotspot]} frameWidth={100} frameHeight={100} onActivate={onActivate} />);
  act(() => void vi.advanceTimersByTime(HOVER_GRACE_MS + 1));
  const place = screen.getByTestId("play-hotspot-l");
  const comes = (pointerType: string) => fireEvent(place, Object.assign(new MouseEvent("pointerover", { bubbles: true }), { pointerType }));
  return { onActivate, place, comes };
}

it("a mouse and a pen open the link by coming over it", () => {
  for (const pointer of ["mouse", "pen"]) {
    const { onActivate, comes } = overlay();
    comes(pointer);
    expect(onActivate).toHaveBeenCalledTimes(1);
    cleanup();
  }
});

it("a finger that begins to scroll on the link does not open it; a tap does, once", () => {
  const { onActivate, place, comes } = overlay();
  comes("touch");
  expect(onActivate).not.toHaveBeenCalled();
  fireEvent.click(place);
  expect(onActivate).toHaveBeenCalledTimes(1);
});
