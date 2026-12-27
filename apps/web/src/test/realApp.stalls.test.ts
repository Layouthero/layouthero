import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vitest";
import { withNamedStalls } from "./realApp.ts";

const context = (newPage: () => Promise<unknown>, close: () => Promise<void>) => ({ newPage, close }) as unknown as BrowserContext;
const never = () => new Promise<never>(() => undefined);

describe("a browser that stands still", () => {
  it("is named with the step it stopped at", async () => {
    const stuck = withNamedStalls(context(never, never), "firefox", 20);
    await expect(stuck.newPage()).rejects.toThrow("firefox did not open a page in 0.02 s");
    await expect(stuck.close()).rejects.toThrow("firefox did not close its pages in 0.02 s");
  });

  it("changes nothing for a browser that answers, also with a fault of its own", async () => {
    const page = {};
    const well = withNamedStalls(context(async () => page, async () => undefined), "firefox", 1000);
    expect(await well.newPage()).toBe(page);
    await well.close();
    const broken = withNamedStalls(context(async () => Promise.reject(new Error("crashed")), never), "firefox", 1000);
    await expect(broken.newPage()).rejects.toThrow("crashed");
  });
});
