#!/usr/bin/env node
// Makes a folder that a static host can serve from the built app (apps/web/dist).
//   node scripts/hosting/prepare.mjs --out <folder> [--dist apps/web/dist]
// The folder holds the app and the settings of three kinds of hosts:
//   site/vercel.json                 Vercel: vercel deploy --prod (run inside site/)
//   site/_headers, site/_redirects   Cloudflare Pages and Netlify
//   nginx.conf                       own server (the same file as in the Docker image)
// The settings are added after the build on purpose: the offline worker asks for every file of the build, and a host
// does not serve its own settings files, so a worker that knew them would never install.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CJK_FONTS, cjkFontFile } from "../../packages/core/src/cjkFont.ts";
import { EMOJI_FONT, EMOJI_FONT_FILE } from "../../packages/core/src/emojiFont.ts";

/** The files of the build that are not in Git: without one the app cannot draw those letters. */
export const PINNED_FONTS = [
  { path: `fonts/${EMOJI_FONT_FILE}`, sha256: EMOJI_FONT.sha256 },
  ...CJK_FONTS.map((font) => ({ path: `fonts/${cjkFontFile(font)}`, sha256: font.sha256 })),
];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** For every answer. The same set as in docker/nginx.conf; hosting.test.ts compares them. */
export const EVERYWHERE = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};
/** Only the files in assets/ and fonts/ have the hash or the version of their content in the name. */
export const HASHED = { "Cache-Control": "public, max-age=31536000, immutable" };
/** Everything else keeps its name in a new version, so the browser has to ask. */
export const NAMED = { "Cache-Control": "no-cache" };

const pairs = (headers) => Object.entries(headers).map(([key, value]) => ({ key, value }));

export function vercelConfig() {
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    framework: null,
    buildCommand: null,
    installCommand: null,
    outputDirectory: ".",
    cleanUrls: false,
    // A file that exists is served first. A missing file of an old version or a missing font stays a 404 and does not become the page.
    rewrites: [{ source: "/((?!assets/|fonts/).*)", destination: "/index.html" }],
    headers: [
      { source: "/(.*)", headers: pairs(EVERYWHERE) },
      { source: "/assets/(.*)", headers: pairs(HASHED) },
      { source: "/fonts/(.*)", headers: pairs(HASHED) },
      { source: "/((?!assets/|fonts/).*)", headers: pairs(NAMED) },
    ],
  };
}

export function headersFile() {
  const lines = (headers) => Object.entries(headers).map(([key, value]) => `  ${key}: ${value}`);
  // Hosts of this kind join the values of two rules that fit, so "no-cache" is taken off again for /assets/ and /fonts/.
  const kept = ["/assets/*", "/fonts/*"].flatMap((folder) => [folder, "  ! Cache-Control", ...lines(HASHED)]);
  return ["/*", ...lines(EVERYWHERE), ...lines(NAMED), ...kept, ""].join("\n");
}

export function prepare({ dist, out, fonts = PINNED_FONTS }) {
  for (const file of ["index.html", "sw.js", "lh_adapter.wasm", "THIRD-PARTY-NOTICES.txt"]) {
    if (!fs.existsSync(path.join(dist, file))) throw new Error(`${path.join(dist, file)} is missing: build the engine and the app first`);
  }
  // Without them the app cannot draw color emoji, Chinese, Japanese or Korean, and a document that asks for them shows boxes.
  for (const font of fonts) {
    const file = path.join(dist, font.path);
    if (!fs.existsSync(file)) throw new Error(`${file} is missing: run node scripts/fonts/fetch-emoji-font.mts, then build the app again`);
    if (createHash("sha256").update(fs.readFileSync(file)).digest("hex") !== font.sha256) throw new Error(`${file} is not the pinned file: run node scripts/fonts/fetch-emoji-font.mts, then build the app again`);
  }
  if (fs.existsSync(out) && fs.readdirSync(out).length > 0) throw new Error(`${out} is not empty`);
  const site = path.join(out, "site");
  fs.cpSync(dist, site, { recursive: true });
  const sums = fs
    .readdirSync(site, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort()
    .map((file) => `${createHash("sha256").update(fs.readFileSync(file)).digest("hex")}  site/${path.relative(site, file).split(path.sep).join("/")}`);
  fs.writeFileSync(path.join(site, "vercel.json"), `${JSON.stringify(vercelConfig(), null, 2)}\n`);
  fs.writeFileSync(path.join(site, "_headers"), headersFile());
  fs.writeFileSync(path.join(site, "_redirects"), "/* /index.html 200\n");
  fs.copyFileSync(path.join(ROOT, "docker/nginx.conf"), path.join(out, "nginx.conf"));
  fs.writeFileSync(path.join(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
  return { site, files: sums.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const option = (name, otherwise) => {
    const at = process.argv.indexOf(`--${name}`);
    return at > 0 ? process.argv[at + 1] : otherwise;
  };
  const out = option("out");
  if (!out) {
    console.error("usage: prepare.mjs --out <empty folder> [--dist apps/web/dist]");
    process.exit(2);
  }
  const { site, files } = prepare({ dist: path.resolve(option("dist", path.join(ROOT, "apps/web/dist"))), out: path.resolve(out) });
  console.log(`${files} files of the app in ${site}`);
}
