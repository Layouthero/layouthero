// V5-F09: the sets come from the app's own address, and what was read once is there without a network.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const text = (url: string): string => {
  // The address of a file in a test carries its name in the source tree.
  const name = /(lucide|phosphor(-[a-z]+)?)\.json/.exec(url)![0];
  return readFileSync(resolve(process.cwd(), "../../packages/core/data/icons", name), "utf8");
};

/** The browser's store of responses, as far as the loader uses it. */
function cacheStore() {
  const kept = new Map<string, string>();
  const address = (request: string | Request) => new URL(typeof request === "string" ? request : request.url, location.href).href;
  const cache = {
    match: async (request: string) => (kept.has(address(request)) ? new Response(kept.get(address(request))) : undefined),
    put: async (request: string, response: Response) => void kept.set(address(request), await response.text()),
    keys: async () => [...kept.keys()].map((url) => new Request(url)),
    delete: async (request: Request) => kept.delete(request.url),
  };
  return { kept, caches: { open: async () => cache } };
}

async function loader(online: boolean, store: ReturnType<typeof cacheStore>) {
  vi.resetModules();
  const fetched: string[] = [];
  vi.stubGlobal("caches", store.caches);
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    if (!online) throw new TypeError("offline");
    return new Response(text(url));
  });
  return { fetched, ...(await import("./iconData.ts")) };
}

afterEach(() => vi.unstubAllGlobals());

describe("loading the icon sets", () => {
  it("offers no set that was never read and has no network", async () => {
    const { loadIcons } = await loader(false, cacheStore());
    await expect(loadIcons()).resolves.toEqual({ sets: [], missing: ["lucide", "phosphor"] });
  });

  it("reads the regular weight and the chosen one, and no other", async () => {
    const { loadIcons, fetched } = await loader(true, cacheStore());
    const { sets, missing } = await loadIcons(["bold"]);
    expect(missing).toEqual([]);
    expect(sets.map((set) => set.id)).toEqual(["lucide", "phosphor"]);
    expect(fetched.map((url) => /[a-z-]+\.json/.exec(url)![0]).sort()).toEqual(["lucide.json", "phosphor-bold.json", "phosphor-regular.json", "phosphor.json"]);
    expect(sets[1]!.path("house", "bold")).toBeTypeOf("string");
    expect(sets[1]!.path("house", "thin")).toBeUndefined();
  });

  it("has what was read once without a network, in a new page too", async () => {
    const store = cacheStore();
    await (await loader(true, store)).loadIcons();
    const later = await loader(false, store);
    const { sets, missing } = await later.loadIcons();
    expect(missing).toEqual([]);
    expect(sets).toHaveLength(2);
    expect(later.fetched).toEqual([]);
  });

  it("does not keep the page a server sends for a missing file", async () => {
    const store = cacheStore();
    vi.resetModules();
    vi.stubGlobal("caches", store.caches);
    vi.stubGlobal("fetch", async () => new Response("<!doctype html>"));
    const { loadIcons } = await import("./iconData.ts");
    await expect(loadIcons()).resolves.toMatchObject({ sets: [] });
    expect(store.kept.size).toBe(0);
  });

  it("removes what an older build kept", async () => {
    const store = cacheStore();
    store.kept.set(new URL("/assets/lucide-old.json", location.href).href, "{}");
    await (await loader(true, store)).loadIcons();
    await vi.waitFor(() => expect([...store.kept.keys()].filter((url) => url.includes("old"))).toEqual([]));
  });
});
