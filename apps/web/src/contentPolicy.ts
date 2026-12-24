import { createHash } from "node:crypto";
import { EXTENSION_FRAME_SCRIPT } from "./extensions/frameScript.ts";

// Used by the build only (vite.config.ts), never by the app.

/** The script of the export preview, as PREVIEW_CSP in packages/export names it (contentPolicy.test.ts compares them). */
const PREVIEW_BRIDGE_HASH = "'sha256-BBVMSkPF5VXTsZBWPBHoAZC+Cdsj2Igs4yZjFDQyWzM='";

const hash = (script: string) => `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

/** The scripts written into the page itself. */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]!);
}

/**
 * What the built page may load and run. A script that got in with a file somebody sent finds no way to run: only the
 * files of the app, the engine, and the inline scripts named here by their hash do. The two frames written inline
 * (the preview of an export, an extension) inherit this policy and add a stricter one of their own.
 * Connections are open to any address on purpose: a person enters the address of a model or a tool server.
 */
export function contentPolicy(html: string): string {
  const scripts = [...[...inlineScripts(html), EXTENSION_FRAME_SCRIPT].map(hash), PREVIEW_BRIDGE_HASH];
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' ${scripts.join(" ")}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' data: blob: http: https: ws: wss:",
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'self'",
    "base-uri 'self'",
  ].join("; ");
}

const META = /(<meta http-equiv="Content-Security-Policy" content=")[^"]*(")/;

/** The page of the build with the whole policy in the place of the short one, which is all the development server can keep. */
export function withContentPolicy(html: string): string {
  if (!META.test(html)) throw new Error("index.html has no Content-Security-Policy to fill in");
  return html.replace(META, (_all, before: string, after: string) => `${before}${contentPolicy(html)}${after}`);
}
