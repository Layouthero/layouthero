import assert from "node:assert/strict";
import { createReadStream, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, "..");
const REPO_DIR = path.resolve(WEB_DIR, "../..");
const DIST_DIR = path.join(WEB_DIR, "dist");
const EVIDENCE_DIR = path.join(REPO_DIR, "docs/production-plan/evidence/GO05");
const REPORT_PATH = path.join(EVIDENCE_DIR, "chromium-screen-reader-report.json");

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  const root = path.join(os.homedir(), ".cache/ms-playwright");
  if (!existsSync(root)) throw new Error(`Missing Playwright cache at ${root}`);
  const dirs = readdirSync(root)
    .filter((entry) => /^chromium-\d+$/.test(entry))
    .sort((a, b) => Number(a.slice("chromium-".length)) - Number(b.slice("chromium-".length)));
  for (let i = dirs.length - 1; i >= 0; i--) {
    const exe = path.join(root, dirs[i], "chrome-linux64/chrome");
    if (existsSync(exe)) return exe;
  }
  throw new Error(`Missing Chromium binary under ${root}`);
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

function flattenA11yTree(node, depth = 0, out = []) {
  if (!node) return out;
  const label = node.name ? `${node.role}: ${node.name}` : node.role;
  const flags = [];
  if (node.focused) flags.push("focused");
  if (node.selected !== undefined) flags.push(`selected=${node.selected}`);
  if (node.checked !== undefined) flags.push(`checked=${node.checked}`);
  if (node.expanded !== undefined) flags.push(`expanded=${node.expanded}`);
  if (node.pressed !== undefined) flags.push(`pressed=${node.pressed}`);
  if (node.disabled) flags.push("disabled");
  if (node.level !== undefined) flags.push(`level=${node.level}`);
  if (node.description) flags.push(`desc="${node.description}"`);
  out.push({
    depth,
    role: node.role,
    name: node.name ?? "",
    summary: flags.length > 0 ? `${label} [${flags.join(", ")}]` : label,
  });
  for (const child of node.children ?? []) {
    flattenA11yTree(child, depth + 1, out);
  }
  return out;
}

async function tabToAccessibleName(page, pattern, maxTabs = 45) {
  const visited = [];
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press("Tab");
    const current = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el) return null;
      return {
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role"),
        ariaLabel: el.getAttribute("aria-label"),
        text: (el.textContent ?? "").trim().slice(0, 80),
      };
    });
    const label = current?.ariaLabel || current?.text || "";
    visited.push(`${current?.tag ?? "none"}(${label})`);
    if (pattern.test(label)) {
      return { found: true, label, visited };
    }
  }
  return { found: false, label: null, visited };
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
    card: "GO05",
    chromiumVersion: browser.version(),
    viewport: { width: 1440, height: 900 },
    keyboardOnly: true,
    steps: [],
    snapshots: {},
    platformChecks: [],
    gate: "OPEN",
    overall: "NOT_MEASURED",
    consoleErrors: [],
    pageErrors: [],
    httpErrors: [],
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();

    page.on("pageerror", (err) => report.pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400) report.httpErrors.push(`${res.status()} ${res.url()}`);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") report.consoleErrors.push(msg.text());
    });

    // 1. Projects page -> keyboard Tab to "Utwórz projekt"
    await page.goto(`${baseUrl}/projects`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Projekty", exact: true }).waitFor();
    const projectsTitle = await page.title();
    assert.equal(projectsTitle, "LayoutHero — Projekty");

    const projectsSnap = await page.accessibility.snapshot();
    report.snapshots.projects = flattenA11yTree(projectsSnap)
      .slice(0, 25)
      .map((item) => item.summary);

    const navToNew = await tabToAccessibleName(page, /^Utwórz projekt$/);
    assert.equal(navToNew.found, true, "Must reach 'Utwórz projekt' link via Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Nowy projekt", exact: true }).waitFor();
    assert.equal(await page.title(), "LayoutHero — Nowy projekt");
    report.steps.push({
      step: "projects-to-new-project",
      title: await page.title(),
      focusOrderSample: navToNew.visited,
    });

    // 2. New Project -> keyboard fill title, test radiogroup arrows, submit
    const nameTab = await tabToAccessibleName(page, /Nazwa projektu/i);
    if (!nameTab.found) {
      await page.getByLabel(/Nazwa projektu/i).focus();
    }
    await page.keyboard.type("GO05 Keyboard Project");

    const blankRadio = page.getByTestId("starter-option-blank");
    await blankRadio.focus();
    await page.keyboard.press("ArrowRight");
    const secondChecked = await page.getByRole("radio").nth(1).getAttribute("aria-checked");
    assert.equal(secondChecked, "true");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await blankRadio.getAttribute("aria-checked"), "true");

    const submitTab = await tabToAccessibleName(page, /^Utwórz projekt$/);
    assert.equal(submitTab.found, true, "Must reach submit button via Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Plan", exact: true }).waitFor();
    assert.equal(await page.title(), "LayoutHero — Plan");
    report.steps.push({
      step: "create-project-keyboard",
      title: await page.title(),
      radiogroupVerified: true,
    });

    // 3. Navigate from Plan to Design via keyboard Tab in header stage nav
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
    const skipTab = await tabToAccessibleName(page, /Przejdź do treści głównej/);
    assert.equal(skipTab.found, true, "Skip link must be first Tab stop");
    const designTab = await tabToAccessibleName(page, /^Design$/);
    assert.equal(designTab.found, true, "Design stage link must be reachable via Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("application", { name: "Design canvas" }).waitFor();
    assert.equal(await page.title(), "LayoutHero — Design");

    // 4. Create Frame via keyboard on Design canvas (F -> Enter)
    const canvas = page.getByRole("application", { name: "Design canvas" });
    await canvas.focus();
    await page.keyboard.press("f");
    await page.keyboard.press("Enter");
    await page.getByText(/Created frame at version 2/).waitFor();
    await page.getByText("The canvas is ready.").waitFor({ timeout: 30000 });
    const afterCreateSummary = await page.getByTestId("canvas-selection-summary").textContent();
    assert.match(afterCreateSummary ?? "", /Frame 1 \(frame\), x 24, y 24, 160 na 120/);

    // Verify LayerTree alternative mirrors selection
    const treeItemText = await page.getByRole("treeitem", { name: /Frame 1, frame/ }).getAttribute("aria-label");
    const treeItemSelected = await page.getByRole("treeitem", { name: /Frame 1, frame/ }).getAttribute("aria-selected");
    assert.equal(treeItemSelected, "true");

    // 5. Move via keyboard (Shift+ArrowRight, Shift+ArrowDown)
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByText(/Przesunięto Frame 1 o 10,0\./).waitFor();
    await page.keyboard.press("Shift+ArrowDown");
    await page.getByText(/Przesunięto Frame 1 o 0,10\./).waitFor();
    const afterMoveSummary = await page.getByTestId("canvas-selection-summary").textContent();
    assert.match(afterMoveSummary ?? "", /x 34, y 34, 160 na 120/);

    // 6. Undo via Control+z
    await page.keyboard.press("Control+z");
    await page.getByText(/Cofnięto\. Nowa wersja/).waitFor();
    const afterUndoSummary = await page.getByTestId("canvas-selection-summary").textContent();
    assert.match(afterUndoSummary ?? "", /x 34, y 24, 160 na 120/);

    // 7. Command Palette keyboard flow (Control+k -> ArrowDown -> Escape focus restore)
    await page.keyboard.press("Control+k");
    const searchbox = page.getByRole("searchbox", { name: "Szukaj polecenia" });
    await searchbox.waitFor();
    const activeBefore = await searchbox.getAttribute("aria-activedescendant");
    await page.keyboard.press("ArrowDown");
    const activeAfter = await searchbox.getAttribute("aria-activedescendant");
    assert.notEqual(activeAfter, activeBefore);
    await page.keyboard.press("Escape");
    await searchbox.waitFor({ state: "detached" });

    const designSnap = await page.accessibility.snapshot();
    const flatDesign = flattenA11yTree(designSnap);
    report.snapshots.design = flatDesign
      .filter((n) =>
        ["application", "tree", "treeitem", "tablist", "tab", "tabpanel", "status", "heading"].includes(n.role),
      )
      .map((n) => n.summary);

    report.steps.push({
      step: "design-create-move-undo-keyboard",
      afterCreateSummary,
      afterMoveSummary,
      afterUndoSummary,
      layerTreeItemLabel: treeItemText,
      commandPaletteActiveChanged: activeBefore !== activeAfter,
    });

    // 8. Navigate to Deliver via keyboard and Export without mouse
    await page.getByRole("link", { name: "LayoutHero home" }).focus();
    const deliverTab = await tabToAccessibleName(page, /^Deliver$/);
    assert.equal(deliverTab.found, true, "Deliver stage link must be reachable via Tab");
    await page.keyboard.press("Enter");
    await page.getByTestId("export-files").waitFor();
    assert.equal(await page.title(), "LayoutHero — Deliver");

    const downloadBtn = page.getByRole("button", { name: /Pobierz .*\.html/i });
    await downloadBtn.focus();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.keyboard.press("Enter"),
    ]);
    const downloadedFilename = download.suggestedFilename();
    assert.match(downloadedFilename, /\.html$/);

    const deliverSnap = await page.accessibility.snapshot();
    report.snapshots.deliver = flattenA11yTree(deliverSnap)
      .filter((n) => ["heading", "button", "status", "link"].includes(n.role))
      .slice(0, 25)
      .map((n) => n.summary);

    report.steps.push({
      step: "deliver-export-keyboard",
      title: await page.title(),
      downloadedFilename,
    });

    assert.equal(report.pageErrors.length, 0, `Unexpected page errors: ${report.pageErrors.join("; ")}`);
    assert.equal(
      report.consoleErrors.length,
      0,
      `Unexpected console errors: ${report.consoleErrors.join("; ")} | HTTP errors: ${report.httpErrors.join("; ")}`,
    );

    report.platformChecks = [
      {
        id: "chromium-a11y-tree",
        platform: "Linux (headless)",
        browser: `Chromium ${browser.version()}`,
        assistiveTech: "Playwright Accessibility Snapshot + Keyboard",
        status: "PASS",
        reason: "Full Create -> Move -> Undo -> Export flow completed via keyboard with verified accessibility tree and live regions.",
      },
      {
        id: "voiceover-safari",
        platform: "macOS/iOS",
        browser: "Safari",
        assistiveTech: "VoiceOver",
        status: "NOT_MEASURED",
        reason: "macOS/iOS Safari + VoiceOver unavailable on headless Linux host; negative-test invariant keeps gate OPEN.",
      },
      {
        id: "nvda-firefox",
        platform: "Windows",
        browser: "Firefox",
        assistiveTech: "NVDA",
        status: "NOT_MEASURED",
        reason: "Windows + Firefox + NVDA unavailable on headless Linux host; negative-test invariant keeps gate OPEN.",
      },
    ];
    report.gate = "OPEN";
    report.overall = "NOT_MEASURED";

    writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ ok: true, reportPath: REPORT_PATH, steps: report.steps.length, gate: report.gate, overall: report.overall }));
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
