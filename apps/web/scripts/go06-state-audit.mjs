import assert from "node:assert/strict";
import { createReadStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "..");
const REPO_DIR = path.resolve(WEB_DIR, "../..");
const DIST_DIR = path.join(WEB_DIR, "dist");
const EVIDENCE_DIR = path.join(REPO_DIR, "docs/production-plan/evidence/GO06");
const REPORT_PATH = path.join(EVIDENCE_DIR, "state-audit-report.json");
const SCANNER_VERSION = "lh-a11y-scanner@1.0.0";

function findChromium() {
  // The browser this Playwright version installs, on every OS; CHROMIUM_PATH overrides it.
  return process.env.CHROMIUM_PATH || chromium.executablePath();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function startStaticServer(port, dir) {
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
  };
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", `http://${req.headers.host}`);
      let rel = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, "");
      if (!rel) rel = "index.html";
      const filePath = path.resolve(dir, rel);
      if (filePath !== dir && !filePath.startsWith(`${dir}${path.sep}`)) {
        res.statusCode = 403;
        res.end("forbidden");
        return;
      }
      if (!existsSync(filePath)) {
        if (rel === "favicon.svg" || rel === "favicon.ico") {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (!reqUrl.pathname.includes(".")) {
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          createReadStream(path.join(dir, "index.html")).pipe(res);
          return;
        }
        res.statusCode = 404;
        res.end("not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.setHeader("Content-Type", mime[ext] || "application/octet-stream");
      createReadStream(filePath).pipe(res);
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function auditCurrentScreenInBrowser(page, screenName, theme) {
  await page.evaluate((t) => {
    // Collapsed sections are opened and measured: inside a closed <details> Chromium skips style
    // updates, which once reported two dark-theme buttons at 1.11:1 with the light theme's colours.
    document.querySelectorAll("details:not([open])").forEach((d) => d.setAttribute("open", ""));
    if (t === "dark") document.body.classList.add("dark");
    else document.body.classList.remove("dark");
  }, theme);
  // Wait for CSS color transitions (--motion-panel: 220ms) to settle after theme switch
  await page.waitForTimeout(260);

  const domAudit = await page.evaluate(() => {
    function parseRgb(str) {
      const m = str.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] !== undefined ? Number(m[4]) : 1 };
    }
    function over(fg, bg) {
      if (fg.a >= 1) return fg;
      const a = fg.a;
      return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
    }
    function lum(c) {
      const ch = (v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
    }
    function ratio(fg, bg) {
      const l1 = lum(over(fg, bg));
      const l2 = lum(bg);
      return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
    }
    function resolveBackground(el) {
      const stack = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const c = parseRgb(getComputedStyle(cur).backgroundColor);
        if (c && c.a > 0) stack.push(c);
        cur = cur.parentElement;
      }
      const rootFallback = document.body.classList.contains("dark")
        ? { r: 21, g: 24, b: 36, a: 1 }
        : { r: 237, g: 240, b: 246, a: 1 };
      let bg = rootFallback;
      for (let i = stack.length - 1; i >= 0; i--) {
        bg = over(stack[i], bg);
      }
      return bg;
    }
    // Opacity fades a whole group, its own background included, towards what lies behind the group.
    function renderedColors(el, color) {
      let group = null;
      let opacity = 1;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const own = Number.parseFloat(getComputedStyle(cur).opacity);
        if (own < 1) {
          opacity *= own;
          group = cur;
        }
      }
      const inner = resolveBackground(el);
      const text = over(color, inner);
      if (!group) return { fg: text, bg: inner };
      const behind = resolveBackground(group.parentElement ?? group);
      return { fg: over({ ...text, a: opacity }, behind), bg: over({ ...inner, a: opacity }, behind) };
    }
    function isHidden(el) {
      let cur = el;
      while (cur && cur.nodeType === 1) {
        if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") return true;
        const st = getComputedStyle(cur);
        if (st.display === "none" || st.visibility === "hidden") return true;
        cur = cur.parentElement;
      }
      return false;
    }
    function isSrOnlyClipped(el) {
      const st = getComputedStyle(el);
      return st.position === "absolute" && (st.width === "1px" || st.height === "1px");
    }
    function accName(el) {
      const aria = el.getAttribute("aria-label")?.trim();
      if (aria) return aria;
      const lb = el.getAttribute("aria-labelledby")?.trim();
      if (lb) {
        const t = lb
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
          .filter(Boolean)
          .join(" ");
        if (t) return t;
      }
      if (el.id) {
        const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (label?.textContent?.trim()) return label.textContent.trim();
      }
      const parentLabel = el.closest("label");
      if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();
      return (el.textContent ?? el.getAttribute("title") ?? "").trim();
    }

    const findings = [];
    const suppressedFindings = [];

    const main = document.querySelector('main, [role="main"]');
    if (!main) {
      findings.push({ ruleId: "landmark-main", severity: "high", message: "Missing <main> landmark" });
    }

    // Headings inside <main>
    const mainHeadings = Array.from((main ?? document.body).querySelectorAll("h1, h2, h3, h4, h5, h6"))
      .filter((el) => !isHidden(el));
    let prev = 0;
    let h1Count = 0;
    for (const h of mainHeadings) {
      const lvl = Number(h.tagName.slice(1));
      if (lvl === 1) h1Count += 1;
      if (prev > 0 && lvl > prev + 1) {
        findings.push({
          ruleId: "heading-order",
          severity: "high",
          message: `Main heading skip h${prev} -> h${lvl}: ${h.textContent?.trim()}`,
        });
      }
      prev = lvl;
    }
    if (h1Count === 0) {
      findings.push({ ruleId: "page-has-h1", severity: "high", message: "Missing h1 inside <main>" });
    }

    // Interactive names & form labels
    for (const el of Array.from(document.querySelectorAll("button, a[href], summary, [role='tab'], [role='radio'], [role='treeitem']"))) {
      if (isHidden(el)) continue;
      if (!accName(el)) {
        findings.push({
          ruleId: "interactive-name",
          severity: "critical",
          message: `Missing accessible name on ${el.tagName.toLowerCase()}`,
        });
      }
    }
    for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
      if (isHidden(el)) continue;
      const t = (el.getAttribute("type") ?? "text").toLowerCase();
      if (el.tagName === "INPUT" && ["hidden", "button", "submit", "reset"].includes(t)) continue;
      if (!accName(el)) {
        findings.push({
          ruleId: "form-label",
          severity: "critical",
          message: `Missing label on ${el.tagName.toLowerCase()}#${el.id}`,
        });
      }
    }

    // Dialogs & ARIA tabs
    for (const dialog of Array.from(document.querySelectorAll('[role="dialog"]'))) {
      if (isHidden(dialog)) continue;
      if (!accName(dialog)) {
        findings.push({
          ruleId: "dialog-name",
          severity: "high",
          message: "Modal dialog missing accessible name.",
        });
      }
    }
    for (const tablist of Array.from(document.querySelectorAll('[role="tablist"]'))) {
      if (isHidden(tablist)) continue;
      for (const tab of Array.from(tablist.querySelectorAll('[role="tab"]'))) {
        const controls = tab.getAttribute("aria-controls");
        if (controls && !document.getElementById(controls)) {
          findings.push({
            ruleId: "aria-tabs",
            severity: "high",
            message: `Tab aria-controls references missing #${controls}`,
          });
        }
      }
    }

    // Canvas fallback suppression record
    const canvas = document.querySelector('[role="application"] canvas, canvas[data-testid="canvas-element"]');
    if (canvas && document.querySelector('[role="tree"], aside[aria-label="Layers"]')) {
      suppressedFindings.push({
        ruleId: "canvas-non-dom-content",
        disposition: "false-positive-justified",
        reason: "Canvas 2D surface paired with LayerTree role=tree + live selection summary",
      });
    }

    const activeModals = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).filter(
      (el) => !isHidden(el),
    );
    const activeModal = activeModals.length > 0 ? activeModals[activeModals.length - 1] : null;
    const isObscuredByModal = (el) => Boolean(activeModal && !activeModal.contains(el));

    // Computed contrast check across all visible leaf text elements
    let checkedElements = 0;
    let lowestTextRatio = 99;
    let lowestTextLabel = "";
    const textCandidates = Array.from(
      document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, a, button, label, span, dt, dd, li, code, td, th, legend, summary"),
    ).filter((el) =>
      Array.from(el.childNodes).some((n) => n.nodeType === 3 && Boolean(n.textContent?.trim())),
    );
    for (const el of textCandidates) {
      if (isHidden(el) || isSrOnlyClipped(el) || isObscuredByModal(el)) continue;
      const text = (el.textContent ?? "").trim();
      if (!text) continue;
      const st = getComputedStyle(el);
      let effectiveOpacity = 1;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        effectiveOpacity *= Number.parseFloat(getComputedStyle(cur).opacity) || 0;
      }
      if (effectiveOpacity === 0) continue;
      const fgRaw = parseRgb(st.color);
      if (!fgRaw || fgRaw.a === 0) continue;
      const { fg, bg } = renderedColors(el, fgRaw);
      const fontSize = Number.parseFloat(st.fontSize) || 14;
      const fontWeight = Number.parseInt(st.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.67 && fontWeight >= 700);
      const minRequired = isLarge ? 3.0 : 4.5;
      const cr = ratio(fg, bg);
      checkedElements += 1;

      const isDisabled = Boolean(el.closest("button:disabled, input:disabled, select:disabled, textarea:disabled, [aria-disabled='true']"));
      if (cr < lowestTextRatio && !isDisabled) {
        lowestTextRatio = cr;
        lowestTextLabel = `${el.tagName.toLowerCase()}(${text.slice(0, 24)})`;
      }
      if (cr < minRequired) {
        if (isDisabled) {
          suppressedFindings.push({
            ruleId: "color-contrast",
            disposition: "false-positive-justified",
            control: text.slice(0, 30),
            ratio: cr,
            requiredRatio: minRequired,
            foreground: `rgb(${Math.round(fg.r)}, ${Math.round(fg.g)}, ${Math.round(fg.b)})`,
            background: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
            inactive: el.closest("[aria-disabled='true']") ? "aria-disabled" : "disabled",
            reason: `Disabled control "${text.slice(0, 30)}" (${cr}:1) exempt under WCAG 2.2 SC 1.4.3`,
          });
        } else {
          findings.push({
            ruleId: "color-contrast",
            severity: cr < 3.0 ? "critical" : "high",
            message: `Contrast ${cr}:1 < ${minRequired}:1 on ${el.tagName.toLowerCase()} "${text.slice(0, 35)}" (${st.color} on rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)}))`,
          });
        }
      }
    }

    const scrollOverflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
    return {
      title: document.title,
      checkedElements,
      lowestTextRatio,
      lowestTextLabel,
      scrollOverflowPx,
      findings,
      suppressedFindings,
    };
  });

  // Keyboard focus outline check on first main focusable control
  const focusCheck = await page.evaluate(() => {
    const target = document.querySelector("main button:not(:disabled), main a[href], main input:not(:disabled)") || document.querySelector("a[href], button:not(:disabled)");
    if (!target) return { checked: false, hasOutline: false };
    return { checked: true, tag: target.tagName.toLowerCase(), text: (target.textContent ?? "").trim().slice(0, 30) };
  });

  let outlineStyle = "none";
  let outlineWidth = "0px";
  let hasFocusIndicator = false;
  if (focusCheck.checked) {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press("Tab");
    const focusedStyle = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const st = getComputedStyle(el);
      const hasOutline = st.outlineStyle !== "none" && Number.parseFloat(st.outlineWidth) > 0;
      const hasBoxShadow = st.boxShadow !== "none" && st.boxShadow !== "";
      return {
        tag: el.tagName.toLowerCase(),
        outlineStyle: st.outlineStyle,
        outlineWidth: st.outlineWidth,
        boxShadow: st.boxShadow,
        hasIndicator: hasOutline || hasBoxShadow,
        matchesFocusVisible: el.matches(":focus-visible"),
      };
    });
    if (focusedStyle) {
      outlineStyle = focusedStyle.outlineStyle;
      outlineWidth = focusedStyle.outlineWidth;
      hasFocusIndicator = focusedStyle.hasIndicator;
    }
  }

  const criticalCount = domAudit.findings.filter((f) => f.severity === "critical").length;
  const highCount = domAudit.findings.filter((f) => f.severity === "high").length;

  return {
    screen: screenName,
    theme,
    title: domAudit.title,
    checkedElements: domAudit.checkedElements,
    lowestTextRatio: domAudit.lowestTextRatio,
    lowestTextLabel: domAudit.lowestTextLabel,
    scrollOverflowPx: domAudit.scrollOverflowPx,
    focusOutline: { outlineStyle, outlineWidth, hasFocusIndicator },
    suppressedFindings: domAudit.suppressedFindings,
    criticalCount,
    highCount,
    findings: domAudit.findings,
    pass:
      criticalCount === 0 &&
      highCount === 0 &&
      domAudit.scrollOverflowPx <= 1 &&
      (!focusCheck.checked || hasFocusIndicator),
  };
}

async function run() {
  if (!existsSync(path.join(DIST_DIR, "index.html"))) {
    throw new Error(`Missing ${path.join(DIST_DIR, "index.html")}. Run 'pnpm --filter web run build' first.`);
  }
  mkdirSync(EVIDENCE_DIR, { recursive: true });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startStaticServer(port, DIST_DIR);
  const executablePath = findChromium();
  const browser = await chromium.launch({ headless: true, executablePath });

  const report = {
    card: "GO06",
    scanner: SCANNER_VERSION,
    chromiumVersion: browser.version(),
    desktopAudits: [],
    zoomAndResponsiveAudits: [],
    reducedMotionCheck: null,
    consoleErrors: [],
    pageErrors: [],
    httpErrors: [],
    pass: false,
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on("pageerror", (err) => report.pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400) report.httpErrors.push(`${res.status()} ${res.url()}`);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") report.consoleErrors.push(msg.text());
    });

    // 0. Audit empty /projects state first
    await page.goto(`${baseUrl}/projects`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Projekty", level: 1 }).waitFor();
    report.desktopAudits.push(
      await auditCurrentScreenInBrowser(page, "Projects(empty)", "light"),
      await auditCurrentScreenInBrowser(page, "Projects(empty)", "dark"),
    );
    await page.evaluate(() => document.body.classList.remove("dark"));

    // 1. Seed a real project on /projects/new so workspace routes load real data
    await page.goto(`${baseUrl}/projects/new`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Nowy projekt", level: 1 }).waitFor();

    // Capture NewProject audit (includes a real disabled "Create project" button for contrast false-alarm evidence)
    const newProjectLight = await auditCurrentScreenInBrowser(page, "NewProject", "light");
    const newProjectDark = await auditCurrentScreenInBrowser(page, "NewProject", "dark");
    report.desktopAudits.push(newProjectLight, newProjectDark);
    await page.evaluate(() => document.body.classList.remove("dark"));

    await page.getByLabel("Nazwa projektu").fill("GO06 Audit Project");
    await page.getByRole("button", { name: "Utwórz projekt" }).click();
    await page.waitForURL(/\/p\/[^/]+\/design\//);
    const projectMatch = page.url().match(/\/p\/([^/]+)\//);
    assert.ok(projectMatch, `Expected projectId in URL ${page.url()}`);
    const projectId = projectMatch[1];
    const pageId = /\/design\/([^/?]+)/.exec(page.url())[1];

    const routes = [
      { name: "Projects", path: "/projects", heading: "Projekty" },
      { name: "Plan", path: `/p/${projectId}/plan`, heading: "Plan" },
      { name: "Explore", path: `/p/${projectId}/explore`, heading: "Explore" },
      { name: "Design", path: `/p/${projectId}/design/${pageId}`, heading: "Design" },
      { name: "Review", path: `/p/${projectId}/review`, heading: "Review" },
      { name: "Deliver", path: `/p/${projectId}/deliver`, heading: "Deliver" },
      { name: "Connections", path: "/settings/connections", heading: "Połączenia" },
      { name: "Preferences", path: "/settings/preferences", heading: "Ustawienia" },
    ];

    for (const r of routes) {
      await page.goto(`${baseUrl}${r.path}`, { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: r.heading, level: 1 }).waitFor();
      if (r.name === "Design") {
        // Add one node so canvas + LayerTree are populated and wait for WASM canvas
        await page.getByRole("application", { name: "Płótno projektu" }).focus();
        await page.keyboard.press("f");
        await page.keyboard.press("Enter");
        await page.getByRole("treeitem").first().waitFor();
        await page.getByText("Płótno gotowe.").waitFor({ timeout: 30000 });
      }
      for (const theme of ["light", "dark"]) {
        const res = await auditCurrentScreenInBrowser(page, r.name, theme);
        report.desktopAudits.push(res);
      }
      if (r.name === "Design") {
        // Also audit Library tab and CommandPalette modal state
        await page.getByRole("tab", { name: "Biblioteka" }).click();
        await page.getByTestId("library-panel").waitFor();
        report.desktopAudits.push(await auditCurrentScreenInBrowser(page, "Design(LibraryTab)", "light"));
        await page.getByRole("tab", { name: "Warstwy" }).click();
        await page.keyboard.press("Control+k");
        await page.getByRole("searchbox", { name: "Szukaj polecenia" }).waitFor();
        report.desktopAudits.push(await auditCurrentScreenInBrowser(page, "Design(CommandPalette)", "light"));
        await page.keyboard.press("Escape");
      }
      if (r.name === "Plan") {
        // Also audit HelpDrawer dialog state
        await page.getByRole("button", { name: "Otwórz pomoc i skróty" }).click();
        await page.getByRole("dialog", { name: "Pomoc i skróty klawiszowe" }).waitFor();
        report.desktopAudits.push(await auditCurrentScreenInBrowser(page, "Plan(HelpDrawer)", "light"));
        await page.keyboard.press("Escape");
      }
      await page.evaluate(() => document.body.classList.remove("dark"));
    }

    // 200% Zoom (720x450 CSS viewport) & Tablet (768x1024) & Mobile (390x844) checks across all release routes
    const allResponsivePaths = [
      { name: "NewProject", path: "/projects/new", heading: "Nowy projekt" },
      ...routes,
    ];
    const viewports = [
      { label: "zoom-200pct", width: 720, height: 450, paths: allResponsivePaths },
      { label: "tablet-768", width: 768, height: 1024, paths: allResponsivePaths },
      { label: "mobile-390", width: 390, height: 844, paths: allResponsivePaths },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const p of vp.paths) {
        await page.goto(`${baseUrl}${p.path}`, { waitUntil: "networkidle" });
        await page.getByRole("heading", { name: p.heading, level: 1 }).waitFor();
        const audit = await auditCurrentScreenInBrowser(page, `${p.name}@${vp.label}`, "light");
        report.zoomAndResponsiveAudits.push(audit);
      }
    }

    // prefers-reduced-motion check
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${baseUrl}/projects`, { waitUntil: "networkidle" });
    await page.waitForTimeout(50);
    report.reducedMotionCheck = await page.evaluate(() => {
      const matches = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const btn = document.querySelector(".lh-button, button, a.lh-skip-link");
      const st = btn ? getComputedStyle(btn) : null;
      return {
        mediaMatches: matches,
        sampleSelector: btn ? btn.tagName.toLowerCase() : "none",
        transitionDuration: st?.transitionDuration ?? "n/a",
        animationDuration: st?.animationDuration ?? "n/a",
      };
    });

    assert.equal(report.reducedMotionCheck.mediaMatches, true);
    assert.ok(
      ["0.01ms", "1e-05s", "0s"].includes(report.reducedMotionCheck.transitionDuration),
      `Unexpected transitionDuration under reduced motion: ${report.reducedMotionCheck.transitionDuration}`,
    );

    const desktopFailures = report.desktopAudits.filter((a) => !a.pass);
    const zoomFailures = report.zoomAndResponsiveAudits.filter((a) => !a.pass);
    assert.equal(
      desktopFailures.length,
      0,
      `Desktop a11y audit failures: ${JSON.stringify(desktopFailures.map((f) => ({ screen: f.screen, theme: f.theme, findings: f.findings, overflow: f.scrollOverflowPx })))}`,
    );
    assert.equal(
      zoomFailures.length,
      0,
      `Zoom/responsive audit failures: ${JSON.stringify(zoomFailures.map((f) => ({ screen: f.screen, findings: f.findings, overflow: f.scrollOverflowPx })))}`,
    );
    assert.equal(report.pageErrors.length, 0, `Page errors: ${report.pageErrors.join("; ")}`);
    assert.equal(
      report.consoleErrors.length,
      0,
      `Console errors: ${report.consoleErrors.join("; ")} | HTTP: ${report.httpErrors.join("; ")}`,
    );

    report.pass = true;
    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(
      JSON.stringify({
        ok: true,
        scanner: SCANNER_VERSION,
        desktopAudits: report.desktopAudits.length,
        zoomAndResponsiveAudits: report.zoomAndResponsiveAudits.length,
        reducedMotionTransition: report.reducedMotionCheck.transitionDuration,
        reportPath: REPORT_PATH,
      }),
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
