import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { LookPicture } from "./framePreview.ts";
import { useLookRegion, type DrawLook } from "./useLookRegion.ts";

const picture = (width: number): LookPicture => ({ src: `data:${width}`, x: 0, y: 0, width: 1, height: 1, pictureWidth: width, pictureHeight: width, opaque: true });

describe("useLookRegion", () => {
  it("never shows a part drawn for another width, and none once the look has ended", async () => {
    const asked: Array<(value: LookPicture) => void> = [];
    const drawRegion: DrawLook = () => new Promise((resolve) => asked.push(resolve));
    const { result, rerender } = renderHook(
      ({ shownWidth, looks }: { shownWidth: number; looks: Record<string, string> }) =>
        useLookRegion({ drawRegion, frameId: "screen", looks, variants: {}, shownWidth, documentKey: 1 }),
      { initialProps: { shownWidth: 600, looks: { "ctl/": "hover" } as Record<string, string> } },
    );
    await act(async () => asked[0]!(picture(600)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(result.current?.pictureWidth).toBe(600);
    // The window changed: the part of 600 px would lie in the wrong place on a picture of 800.
    rerender({ shownWidth: 800, looks: { "ctl/": "hover" } });
    expect(result.current).toBeNull();
    await act(async () => asked[1]!(picture(800)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(result.current?.pictureWidth).toBe(800);
    rerender({ shownWidth: 800, looks: {} });
    expect(result.current).toBeNull();
  });

  it("says of an older request that nobody waits for it, so it is not drawn when its turn comes", () => {
    const unwanted: Array<() => boolean> = [];
    const drawRegion: DrawLook = (_frame, _looks, _variants, _width, stale) => {
      unwanted.push(stale);
      return new Promise(() => undefined);
    };
    const { rerender, unmount } = renderHook(
      ({ looks }: { looks: Record<string, string> }) => useLookRegion({ drawRegion, frameId: "screen", looks, variants: {}, shownWidth: 600, documentKey: 1 }),
      { initialProps: { looks: { "one/": "hover" } as Record<string, string> } },
    );
    expect(unwanted.map((stale) => stale())).toEqual([false]);
    rerender({ looks: { "two/": "hover" } });
    expect(unwanted.map((stale) => stale())).toEqual([true, false]);
    unmount();
    expect(unwanted.map((stale) => stale())).toEqual([true, true]);
  });
});
