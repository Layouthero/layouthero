/**
 * @vitest-environment jsdom
 *
 * The sharp picture while the frame is drawn for another variant: the old one stays, none is asked for.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FrameRaster } from "./framePreview.ts";
import { useSharpPicture, type DrawExact } from "./useSharpPicture.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const raster = (src: string) => ({ frameId: "f", src, width: 100, height: 50, scale: 2 }) as unknown as FrameRaster;

it("keeps the sharp picture while the next state is drawn, and asks for a new one only when it stands", async () => {
  let state = "off";
  const draw = vi.fn(async () => ({ src: `sharp ${state}`, width: 150, height: 75 })) as unknown as DrawExact & ReturnType<typeof vi.fn>;
  const [off, on] = [raster("off"), raster("on")];
  const { result, rerender } = renderHook(({ picture, pending }) => useSharpPicture(picture, 150, draw, pending), { initialProps: { picture: off, pending: false } });
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(result.current?.src).toBe("sharp off");

  state = "on";
  rerender({ picture: off, pending: true });
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(result.current?.src).toBe("sharp off");
  expect(draw).toHaveBeenCalledTimes(1);

  rerender({ picture: on, pending: false });
  expect(result.current).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(result.current?.src).toBe("sharp on");
  expect(draw).toHaveBeenCalledTimes(2);
});

it("a sharp picture that was asked for before the change is dropped", async () => {
  let finish: (picture: { src: string; width: number; height: number }) => void = () => undefined;
  const draw = vi.fn(() => new Promise((resolve) => (finish = resolve))) as unknown as DrawExact;
  const off = raster("off");
  const { result, rerender } = renderHook(({ pending }) => useSharpPicture(off, 150, draw, pending), { initialProps: { pending: false } });
  await act(() => vi.advanceTimersByTimeAsync(200));
  rerender({ pending: true });
  await act(async () => finish({ src: "drawn too late", width: 150, height: 75 }));
  expect(result.current).toBeNull();
});
