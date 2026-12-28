/**
 * @vitest-environment jsdom
 *
 * Redraws cost: while one picture is in flight, a newer request replaces it instead of drawing
 * beside it, and a combination already drawn (a look back at rest) comes from the cache.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useFrameRaster } from "./useFrameRaster.ts";
import type { FrameRasterResult } from "./framePreview.ts";

afterEach(() => cleanup());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolveFn) => {
    resolve = resolveFn;
  });
  return { promise, resolve };
}

const ok = (tag: string): FrameRasterResult =>
  ({ ok: true, raster: { frameId: "f", src: tag, width: 10, height: 10, scale: 1 } }) as unknown as FrameRasterResult;

it("keeps only the newest request while a draw is in flight", async () => {
  const first = deferred<FrameRasterResult>();
  const second = deferred<FrameRasterResult>();
  const draw1 = vi.fn(() => first.promise);
  const draw2 = vi.fn(() => second.promise);
  const { result, rerender } = renderHook(
    ({ draw }) => useFrameRaster("f", draw, draw === draw1 ? "one" : "two"),
    { initialProps: { draw: draw1 } },
  );
  rerender({ draw: draw2 });
  expect(draw1).toHaveBeenCalledTimes(1);
  expect(draw2).not.toHaveBeenCalled();
  await act(async () => {
    first.resolve(ok("one"));
  });
  expect(draw2).toHaveBeenCalledTimes(1);
  await act(async () => {
    second.resolve(ok("two"));
  });
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("two");
});

it("a new drawing function forgets the cache: the same key draws again", async () => {
  const draw1 = vi.fn(async () => ok("first"));
  const draw2 = vi.fn(async () => ok("second"));
  const { result, rerender } = renderHook(({ draw }) => useFrameRaster("f", draw, "same"), { initialProps: { draw: draw1 } });
  await act(async () => {});
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("first");
  rerender({ draw: draw2 });
  await act(async () => {});
  expect(draw2).toHaveBeenCalledTimes(1);
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("second");
});

it("a picture that settles while a newer request waits is still shown, then the newer one", async () => {
  const first = deferred<FrameRasterResult>();
  const second = deferred<FrameRasterResult>();
  const draw1 = vi.fn(() => first.promise);
  const draw2 = vi.fn(() => second.promise);
  const { result, rerender } = renderHook(
    ({ draw }) => useFrameRaster("f", draw, draw === draw1 ? "one" : "two"),
    { initialProps: { draw: draw1 } },
  );
  rerender({ draw: draw2 });
  await act(async () => {
    first.resolve(ok("one"));
  });
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("one");
  expect(draw2).toHaveBeenCalledTimes(1);
  await act(async () => {
    second.resolve(ok("two"));
  });
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("two");
});

it("a combination drawn before comes from the cache, without drawing", async () => {
  const draw = vi.fn(async () => ok("rest"));
  const { result, rerender } = renderHook(({ key }) => useFrameRaster("f", draw, key), { initialProps: { key: "rest" } });
  await act(async () => {});
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("rest");
  rerender({ key: "hover" });
  await act(async () => {});
  expect(draw).toHaveBeenCalledTimes(2);
  rerender({ key: "rest" });
  await act(async () => {});
  expect(draw).toHaveBeenCalledTimes(2);
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("rest");
});

it("another combination of the same drawing function is pending until its picture stands", async () => {
  const waiting = { rest: deferred<FrameRasterResult>(), on: deferred<FrameRasterResult>() };
  let key: keyof typeof waiting = "rest";
  const draw = vi.fn(() => waiting[key].promise);
  const { result, rerender } = renderHook(({ cacheKey }) => useFrameRaster("f", draw, cacheKey), { initialProps: { cacheKey: "rest" } });
  expect(result.current.pending).toBe(true);
  await act(async () => waiting.rest.resolve(ok("rest")));
  expect(result.current.pending).toBe(false);

  key = "on";
  rerender({ cacheKey: "on" });
  await act(async () => {});
  // The old picture stays on the screen, and says that it is the old one.
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("rest");
  expect(result.current.pending).toBe(true);
  await act(async () => waiting.on.resolve(ok("on")));
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("on");
  expect(result.current.pending).toBe(false);

  // From the cache it stands at once.
  rerender({ cacheKey: "rest" });
  await act(async () => {});
  expect(result.current.result?.ok && result.current.result.raster.src).toBe("rest");
  expect(result.current.pending).toBe(false);
});
