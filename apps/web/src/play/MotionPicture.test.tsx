// The next frame of a moving picture is read between two drawings, so that a drawing finds it ready.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MotionPicture, type MotionOptions } from "./MotionPicture.tsx";

const box = (width: number, height: number) => ({ left: 0, top: 0, right: width, bottom: height, x: 0, y: 0, width, height, toJSON: () => ({}) });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box(400, 300) as DOMRect);
  // jsdom has no canvas: only what is asked of the engine counts here.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function shown(ends: number[]) {
  const draw = vi.fn((region: { width: number; height: number }, _frames: Record<string, number>) => ({ rgba: new Uint8Array(region.width * region.height * 4), ended: {} as Record<string, number> }));
  const dispose = vi.fn();
  let paint: (elapsed: number) => void = () => {};
  const motion = {
    prepare: () => Promise.resolve({ width: 400, height: 300, timing: new Map([["gif", { ends, loopCount: 0 }]]), scene: { bounds: { gif: [{ x: 10, y: 10, width: 100, height: 100, rotation: 0 }] }, halo: 0, draw, dispose } }),
    register: (next: (elapsed: number) => void) => ((paint = next), () => {}),
  } as unknown as MotionOptions;
  const view = render(
    <div className="lh-play-viewport"><div><MotionPicture motion={motion} frameId="home" scale={1} variants={{}} version={1}><i /></MotionPicture></div></div>,
  );
  await act(async () => {});
  return { view, draw, dispose, paint: (elapsed: number) => paint(elapsed), read: () => draw.mock.calls.map(([region, frames]) => [region.width, region.height, frames]) };
}

it("reads the next frame once, after the drawing, and none that would start the loop again", async () => {
  const { paint, draw, read } = await shown([100, 200, 300]);
  paint(0);
  expect(draw).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(read()).toEqual([[1, 1, { gif: 1 }]]);
  paint(50); // The same frame of the picture still shows.
  vi.runAllTimers();
  expect(draw).toHaveBeenCalledTimes(1);
  paint(120);
  vi.runAllTimers();
  expect(read().at(-1)).toEqual([1, 1, { gif: 2 }]);
  paint(220);
  vi.runAllTimers();
  expect(draw).toHaveBeenCalledTimes(2);
});

it("asks nothing of a screen that was left", async () => {
  const { view, paint, draw, dispose } = await shown([100, 200]);
  paint(0);
  view.unmount();
  vi.runAllTimers();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(draw).not.toHaveBeenCalled();
});

it("moves nothing over the picture of the state before; what is prepared meanwhile starts with the new one", async () => {
  const dispose = vi.fn();
  const register = vi.fn(() => () => {});
  const prepare = vi.fn(() => Promise.resolve({ width: 400, height: 300, timing: new Map(), scene: { bounds: {}, halo: 0, draw: vi.fn(), dispose } }));
  const motion = { prepare, register } as unknown as MotionOptions;
  const picture = (state: string, pending: boolean) => (
    <div className="lh-play-viewport"><div>
      <MotionPicture motion={motion} frameId="home" scale={1} variants={{ lamp: { state } }} version={1} pending={pending}><i /></MotionPicture>
    </div></div>
  );
  const view = render(picture("off", false));
  await act(async () => {});
  expect(register).toHaveBeenCalledTimes(1);
  view.rerender(picture("on", true));
  await act(async () => {});
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(register).toHaveBeenCalledTimes(1);
  expect(view.container.querySelector(".lh-play-motions")).toBeNull();
  view.rerender(picture("on", false));
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(register).toHaveBeenCalledTimes(2);
});
