#!/usr/bin/env node
// Asks a running address whether it serves the whole app as it was built. Changes nothing.
//   node scripts/hosting/smoke.mjs https://app.example.com
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The list of things that are wrong; empty when the address is ready. */
export async function smoke(base) {
  const problems = [];
  const get = async (name) => {
    const response = await fetch(new URL(name, base));
    return { response, bytes: Buffer.from(await response.arrayBuffer()) };
  };
  const header = (response, name, wanted, where) => {
    const value = response.headers.get(name) ?? "";
    if (!wanted.test(value)) problems.push(`${where}: ${name} is "${value}"`);
  };

  const page = await get("/");
  const html = page.bytes.toString("utf8");
  if (!page.response.ok || !html.includes('id="root"')) return [`${base}: the page of the app is not here (${page.response.status})`];
  header(page.response, "content-type", /^text\/html/, "/");
  header(page.response, "x-content-type-options", /^nosniff$/, "/");
  header(page.response, "x-frame-options", /^DENY$/i, "/");
  header(page.response, "referrer-policy", /^no-referrer$/, "/");
  if (!/http-equiv="Content-Security-Policy" content="[^"]*script-src 'self' 'wasm-unsafe-eval'/.test(html)) problems.push("/: the page does not say which scripts may run (Content-Security-Policy)");
  if (/immutable|max-age=[1-9]\d{3,}/.test(page.response.headers.get("cache-control") ?? "")) problems.push("/: the page is kept too long, a new version would not arrive");

  // An address inside the app is opened directly, for example from a bookmark.
  const inside = await get("/settings");
  if (!inside.response.ok || sha(inside.bytes) !== sha(page.bytes)) problems.push(`/settings: another answer than the page of the app (${inside.response.status})`);

  const worker = await get("/sw.js");
  header(worker.response, "content-type", /javascript/, "/sw.js");
  if (/immutable|max-age=[1-9]/.test(worker.response.headers.get("cache-control") ?? "")) problems.push("/sw.js: is kept by the browser, updates would come late");
  const list = /const PRECACHE = (\[.*?\]);/s.exec(worker.bytes.toString("utf8"))?.[1];
  if (!list) return [...problems, "/sw.js: the offline worker is not here"];

  // Every file of the build with the content it was built with. A host that rewrites pages or scripts is found here.
  for (const { url, digest } of JSON.parse(list)) {
    const { response, bytes } = await get(url);
    if (!response.ok) problems.push(`${url}: ${response.status}`);
    else if (sha(bytes) !== digest) problems.push(`${url}: other content than the build`);
    if (url.endsWith(".wasm")) header(response, "content-type", /^application\/wasm/, url);
    if (url.startsWith("/assets/")) header(response, "cache-control", /immutable/, url);
    else if (/immutable/.test(response.headers.get("cache-control") ?? "")) problems.push(`${url}: kept forever, although its name does not change with its content`);
  }
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  if (!base) {
    console.error("usage: smoke.mjs <address of the app>");
    process.exit(2);
  }
  const problems = await smoke(base);
  console.log(problems.length === 0 ? `ready: ${base}` : `not ready: ${base}\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(problems.length === 0 ? 0 : 1);
}
