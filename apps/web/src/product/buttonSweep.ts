// M6-12.01, GO07: click every enabled button of a route and report the ones that change nothing a
// person could notice. Used by routeProof.browser.test.ts.
import type { Page } from "playwright";

const BUTTONS = "button, [role=button], [role=tab], [role=menuitem], summary";

interface Watch {
  lhAmbient: Set<Node>;
  lhArmed: boolean;
  lhChanges: number;
  lhBefore: string;
}

export interface SweepResult {
  clicked: string[];
  disabled: string[];
  dead: string[];
  /** Listed on first load and gone on a later one, so not clicked. */
  unreached: string[];
}

/** Buttons that can be clicked, named; an already selected toggle or tab is left out. */
async function listButtons(page: Page): Promise<{ key: string; index: number; disabled: boolean }[]> {
  return page.evaluate((selector) => {
    const seen = new Map<string, number>();
    const found: { key: string; index: number; disabled: boolean }[] = [];
    document.querySelectorAll<HTMLElement>(selector).forEach((el, index) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (box.width <= 2 || box.height <= 2 || style.visibility === "hidden" || el.closest("[inert], [hidden], details:not([open]) > :not(summary)")) return;
      if (["aria-pressed", "aria-selected", "aria-checked"].some((name) => el.getAttribute(name) === "true") || el.hasAttribute("aria-current")) return;
      const name = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || el.getAttribute("data-testid") || "?").trim().replace(/\s+/g, " ")
        // Generated file names carry the project's random id.
        .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<id>")
        .slice(0, 60);
      // Repeated row actions are one control: the second occurrence is enough to see it is per row.
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      if (count > 1) return;
      const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";
      found.push({ key: name, index, disabled });
    });
    return found;
  }, BUTTONS);
}

/** Until nothing on the page changed for half a second: what still loads would count as changing on its own. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    const done = () => {
      observer.disconnect();
      clearTimeout(limit);
      resolve();
    };
    let quiet = setTimeout(done, 500);
    const limit = setTimeout(done, 15_000);
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, 500);
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  }));
}

async function clickHasEffect(page: Page, index: number): Promise<boolean> {
  let outside = false;
  const notice = () => {
    outside = true;
  };
  const onDialog = (dialog: import("playwright").Dialog) => {
    notice();
    void dialog.dismiss();
  };
  page.on("dialog", onDialog);
  page.on("filechooser", notice);
  page.on("download", notice);
  page.on("popup", notice);
  const url = page.url();
  try {
    const target = page.locator(BUTTONS).nth(index);
    await target.scrollIntoViewIfNeeded();
    await target.focus();
    await page.waitForTimeout(150);
    // What changes on its own (timers, status) is measured first and then not counted.
    await page.evaluate(() => {
      const w = window as unknown as Watch;
      const snapshot = () => JSON.stringify([Object.entries(localStorage), scrollX, scrollY, document.getElementById("main")?.scrollTop]);
      w.lhAmbient = new Set();
      w.lhChanges = 0;
      w.lhArmed = false;
      w.lhBefore = snapshot();
      new MutationObserver((records) => {
        for (const r of records) {
          if (r.target instanceof Element && r.target.closest("[role=tooltip]")) continue;
          if (!w.lhArmed) w.lhAmbient.add(r.target);
          else if (!w.lhAmbient.has(r.target)) w.lhChanges++;
        }
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    });
    await page.waitForTimeout(350);
    await page.evaluate(() => {
      (window as unknown as Watch).lhArmed = true;
    });
    await target.click({ timeout: 3_000 });
    // A slow machine starts a download or a dialog later than a fast one.
    for (const deadline = Date.now() + 3_000; ; ) {
      await page.waitForTimeout(100);
      if (outside || page.url() !== url) return true;
      const changed = await page.evaluate((selector) => {
        const w = window as unknown as Watch;
        const snapshot = JSON.stringify([Object.entries(localStorage), scrollX, scrollY, document.getElementById("main")?.scrollTop]);
        const focused = document.activeElement;
        // Focus moving to something other than a button is an effect (a field, a section heading).
        return w.lhChanges > 0 || snapshot !== w.lhBefore || (!!focused && focused !== document.body && !focused.matches(selector));
      }, BUTTONS);
      if (changed) return true;
      if (Date.now() > deadline) return false;
    }
  } finally {
    page.off("dialog", onDialog);
    page.off("filechooser", notice);
    page.off("download", notice);
    page.off("popup", notice);
  }
}

/**
 * `open` gives the route in a fresh profile each time, so one click cannot hide or change the next.
 * `skip` names controls already covered on an earlier route (the shared header).
 */
export async function sweepButtons(
  open: () => Promise<{ page: Page; close: () => Promise<void> }>,
  skip: ReadonlySet<string> = new Set(),
): Promise<SweepResult> {
  const result: SweepResult = { clicked: [], disabled: [], dead: [], unreached: [] };
  const first = await open();
  await settle(first.page);
  const buttons = await listButtons(first.page);
  await first.close();
  for (const button of buttons) {
    if (skip.has(button.key)) continue;
    if (button.disabled) {
      result.disabled.push(button.key);
      continue;
    }
    const view = await open();
    try {
      await settle(view.page);
      const current = (await listButtons(view.page)).find((b) => b.key === button.key);
      if (!current || current.disabled) {
        result.unreached.push(button.key);
        continue;
      }
      const effect = await clickHasEffect(view.page, current.index);
      result.clicked.push(button.key);
      if (!effect) result.dead.push(button.key);
    } catch (error) {
      result.dead.push(`${button.key} (could not be clicked: ${String(error).split("\n")[0]!.slice(0, 120)})`);
    } finally {
      await view.close();
    }
  }
  return result;
}
