/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { afterPointerRests } from "./pointerRest.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pointer = (type: string) => window.dispatchEvent(new Event(type));

it("runs at its time when nobody touches the pointer", () => {
  const run = vi.fn();
  afterPointerRests(run, 8000);
  vi.advanceTimersByTime(7999);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(run).toHaveBeenCalledTimes(1);
});

it("waits for a press to end and for the pointer to be still", () => {
  const run = vi.fn();
  afterPointerRests(run, 8000);
  vi.advanceTimersByTime(7950);
  pointer("pointerdown");
  vi.advanceTimersByTime(5000);
  expect(run).not.toHaveBeenCalled();
  pointer("pointerup");
  vi.advanceTimersByTime(900);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(400);
  expect(run).toHaveBeenCalledTimes(1);
  pointer("pointermove");
  vi.advanceTimersByTime(9000);
  expect(run).toHaveBeenCalledTimes(1);
});

it("gives a mouse on the tools more time, and does not ask for the place a finger left", () => {
  let mouse = true;
  vi.stubGlobal("matchMedia", () => ({ matches: mouse }));
  vi.spyOn(document, "querySelector").mockReturnValue(document.body);
  const run = vi.fn();
  afterPointerRests(run, 100);
  pointer("pointermove");
  vi.advanceTimersByTime(3900);
  expect(run).not.toHaveBeenCalled();
  vi.advanceTimersByTime(200);
  expect(run).toHaveBeenCalledTimes(1);
  mouse = false;
  const finger = vi.fn();
  afterPointerRests(finger, 100);
  pointer("pointermove");
  vi.advanceTimersByTime(1100);
  expect(finger).toHaveBeenCalledTimes(1);
});

it("can be called off", () => {
  const run = vi.fn();
  afterPointerRests(run, 100)();
  vi.advanceTimersByTime(5000);
  expect(run).not.toHaveBeenCalled();
});
