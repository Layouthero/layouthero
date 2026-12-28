import { describe, expect, it, vi } from "vitest";
import { download } from "./download.mts";

const answers = (...list: Array<Response | Error>) =>
  vi.fn(async () => {
    const next = list.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
const busy = () => new Response("", { status: 503 });
const options = { timeout: 1_000, pause: 0 };

describe("the download of a pinned font", () => {
  it("asks again after a busy server and after a dropped connection", async () => {
    const read = answers(busy(), new Error("terminated"), new Response(new Uint8Array([1, 2, 3])));
    expect(await download("https://example.test/a.otf", "a.otf", { ...options, read })).toEqual(new Uint8Array([1, 2, 3]));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("gives up after four tries, with the last answer in the message", async () => {
    const read = answers(busy(), busy(), busy(), busy(), new Response("late"));
    await expect(download("https://example.test/a.otf", "a.otf", { ...options, read })).rejects.toThrow("a.otf: the download answered 503");
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("does not ask again for a file that is not there", async () => {
    const read = answers(new Response("", { status: 404 }), new Response("late"));
    await expect(download("https://example.test/a.otf", "a.otf", { ...options, read })).rejects.toThrow("a.otf: the download answered 404");
    expect(read).toHaveBeenCalledTimes(1);
  });
});
