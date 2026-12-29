// V5-F11: "matching layers in other screens" as the editor runs it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { documentOf, layer } from "../test/realDoc.ts";
import { setLocale } from "../i18n/index.ts";
import { useSmartSelection } from "./useSmartSelection.ts";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const screens = () =>
  documentOf("Screens", [[
    layer("frame", "Screen 1", [0, 0, 100, 100]),
    layer("rect", "Card", [10, 10, 20, 20], { inside: "Screen 1" }),
    layer("rect", "Only", [50, 10, 20, 20], { inside: "Screen 1" }),
    layer("frame", "Screen 2", [200, 0, 100, 100]),
    layer("rect", "Card 2", [10, 10, 20, 20], { inside: "Screen 2", name: "Card" }),
  ]]);

function hook(chosen: (ids: string[]) => string[]) {
  const document = screens();
  const page = document.manifest.pages[0]!;
  const ids = page.nodes.filter((node) => node.name === "Card").map((node) => node.id.value);
  const notify = vi.fn<(message: string) => void>();
  const setSelection = vi.fn();
  const view = renderHook(() => useSmartSelection({ document, pageId: page.id.value, selection: chosen(ids), setSelection, notify }));
  return { view, ids, notify, setSelection };
}

describe("V5-F11 matching layers in other screens", () => {
  it("gives the same answer when it is asked again with all of them chosen", () => {
    const { view, notify, setSelection, ids } = hook((ids) => ids);
    act(() => view.result.current.run("select-matching"));
    expect(notify).toHaveBeenLastCalledWith(expect.stringContaining("2 of 2 screens"));
    expect(setSelection).toHaveBeenLastCalledWith(ids);
  });

  it("says that there are none when only one screen has the layer", () => {
    const { view, notify, setSelection } = hook(() => ["Only"]);
    act(() => view.result.current.run("select-matching"));
    expect(notify).toHaveBeenLastCalledWith(expect.stringMatching(/no counterparts/i));
    expect(setSelection).not.toHaveBeenCalled();
  });
});
