import { afterEach, describe, expect, it, vi } from "vitest";
import { openSystemClipboardText } from "./clipboardSession.ts";

class Item {
  constructor(readonly data: Record<string, Promise<Blob>>) {}
}
const withClipboard = (clipboard: Partial<Clipboard>) => vi.stubGlobal("navigator", { clipboard });

describe("a copy whose text comes later", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("begins at once, inside the key press, as Safari asks, and then waits for the text", async () => {
    let taken = "";
    const write = vi.fn(async ([item]: ClipboardItems) => {
      taken = await (await (item as unknown as Item).data["text/plain"]!).text();
    });
    const writeText = vi.fn();
    vi.stubGlobal("ClipboardItem", Item);
    withClipboard({ write, writeText });
    const copy = openSystemClipboardText();
    expect(write).toHaveBeenCalledTimes(1);
    expect(await copy.give("layers")).toBe(true);
    expect(taken).toBe("layers");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("tries the plain way when the first is refused, and says so when both are", async () => {
    vi.stubGlobal("ClipboardItem", Item);
    const write = vi.fn(async () => { throw new Error("refused"); });
    const writeText = vi.fn(async () => undefined);
    withClipboard({ write, writeText });
    expect(await openSystemClipboardText().give("layers")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("layers");
    withClipboard({ write, writeText: write });
    expect(await openSystemClipboardText().give("layers")).toBe(false);
  });

  it("leaves the clipboard as it was when there is nothing to copy", async () => {
    vi.stubGlobal("ClipboardItem", Item);
    const ends: string[] = [];
    withClipboard({ write: vi.fn(([item]: ClipboardItems) => (item as unknown as Item).data["text/plain"]!.then(() => { ends.push("written"); }, () => { ends.push("kept"); })) });
    openSystemClipboardText().giveUp();
    await vi.waitFor(() => expect(ends).toEqual(["kept"]));
  });
});
