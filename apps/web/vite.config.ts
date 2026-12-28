import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { withContentPolicy } from "./src/contentPolicy.ts";
import { encoderAssets } from "./encoderAssets.ts";
import { resolveSourceOfferUrl } from "./src/sourceOfferBuild.ts";

const webDir = path.dirname(fileURLToPath(import.meta.url));
const wasmPath = path.resolve(
  webDir,
  "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm",
);
const swTemplatePath = path.resolve(webDir, "sw/sw-template.js");

function rustWasmPlugin(): Plugin {
  return {
    name: "layouthero-rust-wasm",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0];
        if (url !== "/lh_adapter.wasm") {
          next();
          return;
        }
        if (!fs.existsSync(wasmPath)) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end("missing lh_adapter.wasm");
          return;
        }
        res.setHeader("Content-Type", "application/wasm");
        fs.createReadStream(wasmPath).pipe(res);
      });
    },
    generateBundle() {
      if (!fs.existsSync(wasmPath)) {
        this.warn(
          `Missing ${wasmPath}. The canvas reports that the Rust WASM artifact is unavailable until it is built.`,
        );
        return;
      }
      this.emitFile({
        type: "asset",
        fileName: "lh_adapter.wasm",
        source: fs.readFileSync(wasmPath),
      });
    },
  };
}

function sha256(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

const HTML_VERSION_PLACEHOLDER = "000000000000";

/**
 * RS14/RS15: emits a versioned service worker whose precache set is the whole
 * build (shell HTML, hashed JS/CSS, WASM and public files) but `fonts/`. Version is derived
 * from the content of the full set so A and B never share a cache.
 */
const ICON_DATA_FILE = /^assets\/(lucide|phosphor)[\w-]*\.json$/;

function offlineServiceWorkerPlugin(): Plugin {
  return {
    name: "layouthero-offline-service-worker",
    apply: "build",
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(webDir, "dist");
      const buildTag = process.env.LH_BUILD_TAG?.trim();
      if (buildTag) {
        // Evidence builds (RS15) use a tag to produce a genuinely different JS payload.
        const tagJs = (dir: string): void => {
          for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) tagJs(full);
            else if (item.name.endsWith(".js") && item.name !== "sw.js") {
              fs.appendFileSync(full, `\n/* LH_BUILD_TAG:${buildTag} */\n`);
            }
          }
        };
        tagJs(outDir);
      }
      const entries: { url: string; digest: string }[] = [];
      const walk = (dir: string): void => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, item.name);
          if (item.isDirectory()) walk(full);
          else {
            const relative = path.relative(outDir, full).split(path.sep).join("/");
            if (relative === "sw.js") continue;
            // V5-F09: the data of the icon sets is read, and kept by the app itself, only when somebody opens
            // the icons; the first load does not fetch 3.6 MB for it.
            if (ICON_DATA_FILE.test(relative)) continue;
            // Fonts fetched on demand are not part of the install: a document asks for them (V5-E03).
            if (relative.startsWith("fonts/")) continue;
            // The picture encoders are not part of the app as installed: each is kept when it is first used.
            if (relative.startsWith("assets/encoders/")) continue;
            entries.push({
              url: `/${relative}`,
              digest: sha256(fs.readFileSync(full)),
            });
          }
        }
      };
      walk(outDir);
      const precache = entries.sort((a, b) => a.url.localeCompare(b.url));
      if (!precache.some((entry) => entry.url === "/lh_adapter.wasm")) {
        this.warn("Offline precache does not include /lh_adapter.wasm (missing WASM artifact).");
      }
      const indexFile = path.join(outDir, "index.html");
      if (!fs.existsSync(indexFile)) {
        this.warn("Offline service worker skipped: missing index.html in build output.");
        return;
      }
      // Version covers the full asset set including the generated index.html.
      const html = fs.readFileSync(indexFile, "utf8");
      const versionSource = HTML_VERSION_PLACEHOLDER;
      const patchedForVersion = html.replace(
        /<meta name="lh-app-version" content="[^"]*" \/>/,
        `<meta name="lh-app-version" content="${versionSource}" />`,
      );
      const withPlaceholder = precache.map((entry) =>
        entry.url === "/index.html"
          ? { url: entry.url, digest: sha256(patchedForVersion) }
          : entry,
      );
      const version = sha256(JSON.stringify(withPlaceholder)).slice(0, 12);
      const finalHtml = html.replace(
        /<meta name="lh-app-version" content="[^"]*" \/>/,
        `<meta name="lh-app-version" content="${version}" />`,
      );
      fs.writeFileSync(indexFile, finalHtml);
      const finalPrecache = precache.map((entry) =>
        entry.url === "/index.html"
          ? { url: entry.url, digest: sha256(finalHtml) }
          : entry,
      );
      const template = fs.readFileSync(swTemplatePath, "utf8");
      const source = template
        .replace("__LH_VERSION__", version)
        .replace("__LH_PRECACHE__", JSON.stringify(finalPrecache));
      fs.writeFileSync(path.join(outDir, "sw.js"), source);
      console.log(
        `offline service worker: version ${version}, ${finalPrecache.length} precached files`,
      );
    },
  };
}

function git(...args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { cwd: webDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
}

/** The policy of the page. In the build only: the development server writes scripts of its own into the page. */
function contentPolicyPlugin(): Plugin {
  return { name: "layouthero-content-policy", apply: "build", transformIndexHtml: { order: "post", handler: withContentPolicy } };
}

/** SE02/D32: bake the source-offer link into production builds (never into dev/test). */
function sourceOfferDefine(command: "build" | "serve"): Record<string, string> {
  if (command !== "build") return {};
  const url = resolveSourceOfferUrl({
    configured: process.env.VITE_SOURCE_OFFER_URL,
    sha: git("rev-parse", "HEAD"),
    dirty: (git("status", "--porcelain", "--untracked-files=no") ?? "x") !== "",
  });
  return url ? { "import.meta.env.VITE_SOURCE_OFFER_URL": JSON.stringify(url) } : {};
}

export default defineConfig(({ command }) => ({
  define: sourceOfferDefine(command),
  plugins: [react(), rustWasmPlugin(), encoderAssets(webDir, { emit: true }), contentPolicyPlugin(), offlineServiceWorkerPlugin()],
  // The export worker takes the glue of an encoder through the same rules.
  worker: { plugins: () => [encoderAssets(webDir, { emit: false })] },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    globals: true,
    // Heavy editor/storage tests do real async work and exceed vitest's 5 s
    // default when the machine is loaded; this is a ceiling, not a delay.
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // `expect.poll` gives up after 1 s by itself. A page that is drawing on a busy computer answers later than that, and
    // the test then fails without having seen anything wrong. A wait ends as soon as the answer is right.
    expect: { poll: { timeout: 15_000 } },
    // Tests that go at the same time inside one file open a page each, beside the files of the other workers.
    maxConcurrency: 3,
    exclude: ["**/src/test/headless-render.test.ts"],
  },
}));
