// What the checks of the sixth assessment share: the built app, a page with its settings, and measures of what is drawn.
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { afterAll, beforeAll } from "vitest";
import { serveApp } from "../test/browserApp.ts";

export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
export const NAME = "01 · Landing page";

export interface Look { locale?: "pl" | "en"; theme?: "light" | "dark"; rtl?: boolean; preferences?: object }

/** One served app and one Chromium for a file of checks. */
export function useApp() {
  const held = {} as { app: Awaited<ReturnType<typeof serveApp>>; browser: Browser };
  beforeAll(async () => {
    held.app = await serveApp();
    held.browser = await chromium.launch({ headless: true });
  }, 300_000);
  afterAll(async () => {
    await held.browser?.close();
    await held.app?.close();
  });
  const on = async (options: BrowserContextOptions, look: Look, visit: (page: Page) => Promise<void>): Promise<void> => {
    const context = await held.browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "pl-PL", reducedMotion: "reduce", colorScheme: look.theme ?? "light", ...options });
    context.setDefaultTimeout(15_000);
    // Nothing outside this machine is asked.
    await context.route("**/*", (route) => (new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort()));
    await context.addInitScript((given) => {
      if (localStorage.getItem("a6")) return;
      localStorage.setItem("a6", "1");
      localStorage.setItem("layouthero:locale-v1", given.locale ?? "pl");
      if (given.rtl) localStorage.setItem("layouthero:layout-stress-v1", "1");
      localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: given.theme ?? "light", ...given.preferences }));
    }, look);
    try {
      await visit(await context.newPage());
    } finally {
      await context.close();
    }
  };
  return { on, base: () => held.app.base };
}

export const box = async (part: Locator) => (await part.boundingBox())!;

/** Names and quantities that are not drawn from left to right as one piece, and arrows that do not point the way of the page. */
export function turned(page: Page, names: string[]): Promise<string[]> {
  return page.evaluate((wanted) => {
    const found: string[] = [];
    const quote = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp([...wanted.map(quote), String.raw`\d+(?:[.,]\d+)?(?:[\s\u2066-\u2069]*×[\s\u2066-\u2069]*\d+)+(?:\s?px)?`, String.raw`\d+(?:[.,]\d+)?[\s\u2069]*(?:px|KB|MB|GB|%|ms)(?![a-z])`].join("|"), "gu");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const parent = node.parentElement!;
      if (parent.closest("script,style,option,pre,code") || !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      for (const match of node.data.matchAll(pattern)) {
        const at: DOMRect[] = [];
        for (let i = match.index; i < match.index + match[0].length; i++) {
          if (/[\s\u2066-\u2069]/u.test(node.data[i]!)) continue;
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width > 0) at.push(rect);
        }
        if (at.some((rect, i) => i > 0 && Math.abs(rect.top - at[i - 1]!.top) < 3 && rect.left < at[i - 1]!.left)) found.push(`${match[0].replace(/[\u2066-\u2069]/gu, "")} in "${parent.closest("[class]")?.className}"`);
      }
    }
    if (document.documentElement.dir === "rtl")
      for (const arrow of document.querySelectorAll(".lucide-arrow-left, .lucide-arrow-right, .lucide-chevron-left, .lucide-chevron-right"))
        if (arrow.checkVisibility() && new DOMMatrix(getComputedStyle(arrow).transform).a > 0) found.push(`${arrow.getAttribute("class")} in "${arrow.parentElement!.className}"`);
    return [...new Set(found)];
  }, names);
}

/** Review with its result: the first check has ended, and so has the one a click starts. Only then nothing moves. */
export async function audited(page: Page): Promise<void> {
  await page.getByRole("heading", { level: 1 }).waitFor();
  if ((await page.locator(".lh-finding-row").count()) === 0) await page.getByRole("button", { name: /Uruchom audyt|Run audit|Run the audit/ }).first().click();
  await page.locator(".lh-finding-row").first().waitFor();
  await page.getByTestId("quality-loading").waitFor({ state: "detached" });
}
