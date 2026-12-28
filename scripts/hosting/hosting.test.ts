// The folder for a static host: settings, sums, and the check of a running address.
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EVERYWHERE, HASHED, headersFile, PINNED_FONTS, prepare, vercelConfig } from "./prepare.mjs";
import { smoke } from "./smoke.mjs";

const work = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-hosting-"));
const dist = path.join(work, "dist");
const out = path.join(work, "out");
const POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'">`;
const FILES: Record<string, string> = {
  "index.html": `${POLICY}<div id="root"></div>`,
  "lh_adapter.wasm": "\0asm",
  "THIRD-PARTY-NOTICES.txt": "notices",
  "assets/index-abc.js": "app()",
};
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
// The emoji font is not in Git: a small file stands for it, and prepare is told its sum.
const FONT = { path: "fonts/emoji-test.ttf", sha256: sha("emoji font") };
const CJK = { path: "fonts/cjk-test.otf", sha256: sha("japanese font") };
const FONTS = [FONT, CJK];
FILES[FONT.path] = "emoji font";
FILES[CJK.path] = "japanese font";

type Change = (name: string, headers: Record<string, string>, body: string) => { status?: number; body?: string } | void;

/** Serves the folder as Vercel reads vercel.json: a file first, then the rewrite; every header rule that fits. */
async function serve(change: Change = () => {}) {
  const config = JSON.parse(fs.readFileSync(path.join(out, "site/vercel.json"), "utf8")) as ReturnType<typeof vercelConfig>;
  const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".txt": "text/plain" };
  const fits = (source: string, url: string) => new RegExp(`^${source}$`).test(url);
  const server = http.createServer((request, response) => {
    const url = request.url === "/" ? "/index.html" : request.url!;
    const headers: Record<string, string> = {};
    for (const rule of config.headers) if (fits(rule.source, request.url!)) for (const { key, value } of rule.headers) headers[key.toLowerCase()] = value;
    const rewrite = config.rewrites.find((rule) => fits(rule.source, url))?.destination;
    const file = [url, rewrite].find((name) => name && fs.existsSync(path.join(out, "site", name)));
    let body = file ? fs.readFileSync(path.join(out, "site", file), "utf8") : "";
    headers["content-type"] = types[path.extname(file ?? "")] ?? "text/plain";
    const changed = change(url, headers, body);
    body = changed?.body ?? body;
    response.writeHead(changed?.status ?? (file ? 200 : 404), headers).end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => new Promise((done) => server.close(done)) };
}
async function problemsWith(change?: Change) {
  const { base, stop } = await serve(change);
  try {
    return await smoke(base);
  } finally {
    await stop();
  }
}

beforeAll(() => {
  // As the build: the fetched fonts are not in the offline list.
  const precache = Object.entries(FILES).filter(([name]) => !name.startsWith("fonts/")).map(([name, text]) => ({ url: `/${name}`, digest: sha(text) }));
  for (const [name, text] of [...Object.entries(FILES), ["sw.js", `const PRECACHE = ${JSON.stringify(precache)};\n`]] as [string, string][]) {
    fs.mkdirSync(path.dirname(path.join(dist, name)), { recursive: true });
    fs.writeFileSync(path.join(dist, name), text);
  }
  prepare({ dist, out, fonts: FONTS });
});
afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

describe("the folder for a static host", () => {
  it("sends the same security headers as the own server", () => {
    const nginx = fs.readFileSync(path.resolve(import.meta.dirname, "../../docker/nginx.conf"), "utf8");
    for (const [name, value] of Object.entries(EVERYWHERE)) {
      expect(nginx).toContain(`add_header ${name} "${value}" always;`);
      expect(headersFile()).toContain(`  ${name}: ${value}`);
    }
  });

  it("lists the sums of the app's files and leaves the settings of the hosts out of the offline list", () => {
    const sums = fs.readFileSync(path.join(out, "SHA256SUMS"), "utf8");
    expect(sums).toContain(`${sha(FILES["index.html"]!)}  site/index.html`);
    expect(sums).not.toMatch(/vercel\.json|_headers|_redirects/);
    expect(fs.readFileSync(path.join(out, "site/sw.js"), "utf8")).not.toMatch(/vercel\.json|_headers|_redirects/);
  });

  it("refuses a build without one of the pinned fonts", () => {
    expect(PINNED_FONTS.map((font) => font.path.replace(/-[0-9a-f]{16}/, ""))).toEqual(["fonts/emoji.ttf", "fonts/cjk-ja-400.otf", "fonts/cjk-ja-700.otf", "fonts/cjk-ko-400.otf", "fonts/cjk-ko-700.otf", "fonts/cjk-zh-Hans-400.otf", "fonts/cjk-zh-Hans-700.otf", "fonts/cjk-zh-Hant-400.otf", "fonts/cjk-zh-Hant-700.otf"]);
    // Without fonts of its own prepare asks for the pinned ones, which this build does not have.
    expect(() => prepare({ dist, out: path.join(work, "pinned") })).toThrow("fetch-emoji-font.mts");
    expect(() => prepare({ dist, out: path.join(work, "changed"), fonts: [FONT, { ...CJK, sha256: sha("another file") }] })).toThrow("cjk-test.otf is not the pinned file");
    expect(() => prepare({ dist, out: path.join(work, "without"), fonts: [FONT, { ...CJK, path: "fonts/absent.otf" }] })).toThrow("absent.otf is missing: run node scripts/fonts/fetch-emoji-font.mts");
  });

  it("lets the browser keep the fonts, whose names say their version, on every kind of host", async () => {
    const nginx = fs.readFileSync(path.resolve(import.meta.dirname, "../../docker/nginx.conf"), "utf8");
    const block = /location \/fonts\/ \{([^}]*)\}/.exec(nginx)?.[1] ?? "";
    expect(block).toContain('add_header Cache-Control "public, immutable";');
    expect(block).toContain("try_files $uri =404;");
    for (const [name, value] of Object.entries(EVERYWHERE)) expect(block).toContain(`add_header ${name} "${value}" always;`);
    expect(headersFile()).toContain(`/fonts/*\n  ! Cache-Control\n  Cache-Control: ${HASHED["Cache-Control"]}\n`);
    const { base, stop } = await serve();
    try {
      const kept = await fetch(`${base}/${CJK.path}`);
      expect([kept.status, kept.headers.get("cache-control")]).toEqual([200, HASHED["Cache-Control"]]);
      // A missing font is a missing file, not the page of the app.
      const absent = await fetch(`${base}/fonts/absent.otf`);
      expect([absent.status, await absent.text()]).toEqual([404, ""]);
    } finally {
      await stop();
    }
  });

  it("does not write over a folder with files, and needs a whole build", () => {
    expect(() => prepare({ dist, out, fonts: FONTS })).toThrow("is not empty");
    expect(() => prepare({ dist: path.join(work, "nothing"), out: path.join(work, "other") })).toThrow("build the engine and the app first");
  });
});

describe("the check of a running address", () => {
  it("finds nothing wrong when the settings are used", async () => {
    expect(await problemsWith()).toEqual([]);
  });

  it("says what is wrong", async () => {
    const at = (wanted: string, change: Change): Change => (name, headers, body) => (name === wanted ? change(name, headers, body) : undefined);
    expect(await problemsWith(at("/lh_adapter.wasm", () => ({ status: 404 })))).toEqual(["/lh_adapter.wasm: 404"]);
    expect(await problemsWith(at("/assets/index-abc.js", (_name, _headers, body) => ({ body: `${body}//host` })))).toEqual(["/assets/index-abc.js: other content than the build"]);
    expect(await problemsWith(at("/settings", () => ({ status: 404, body: "" })))).toEqual(["/settings: another answer than the page of the app (404)"]);
    expect(await problemsWith(at("/sw.js", (_name, headers) => void (headers["cache-control"] = "max-age=3600")))).toEqual(["/sw.js: is kept by the browser, updates would come late"]);
    expect(await problemsWith((_name, headers) => void delete headers["x-frame-options"])).toEqual(['/: x-frame-options is ""']);
    const bare = FILES["index.html"]!.replace(POLICY, "");
    expect(await problemsWith((_name, headers) => (headers["content-type"] === "text/html" ? { body: bare } : undefined))).toEqual([
      "/: the page does not say which scripts may run (Content-Security-Policy)",
      "/index.html: other content than the build",
    ]);
  });
});
