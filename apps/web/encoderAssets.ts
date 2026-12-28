// Used by the build and the development server only (vite.config.ts), never by the app.
//
// V5-F14: the WebAssembly of the JPG, WebP and AVIF encoders. Each file is served under /assets/encoders/ with the
// hash of its content in its name. The offline worker does not take them in with the app: it keeps each one when it
// is first used. `virtual:lh-encoders` gives the app their addresses.
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

const ID = "virtual:lh-encoders";
const PREFIX = "assets/encoders/";

export function encoderFiles(webDir: string): Record<"jpg" | "webp" | "avif", string> {
  const built = path.resolve(webDir, "../../target/wasm32-unknown-unknown/encoders");
  const webp = createRequire(path.resolve(webDir, "../../packages/export/package.json")).resolve("@jsquash/webp/codec/enc/webp_enc.wasm");
  return { jpg: path.join(built, "lh_encode_jpg.wasm"), webp, avif: path.join(built, "lh_encode_avif.wasm") };
}

export function encoderAssets(webDir: string, { emit }: { emit: boolean }): Plugin {
  const files = encoderFiles(webDir);
  const named = () =>
    Object.entries(files).map(([name, file]) => {
      const source = fs.existsSync(file) ? fs.readFileSync(file) : null;
      const hash = source ? crypto.createHash("sha256").update(source).digest("hex").slice(0, 12) : "missing";
      return { name, source, file, fileName: `${PREFIX}${path.basename(file, ".wasm")}-${hash}.wasm` };
    });
  return {
    name: "layouthero-encoders",
    enforce: "pre",
    resolveId: (id) => (id === ID ? `\0${ID}` : null),
    load(id) {
      if (id !== `\0${ID}`) return null;
      return `export default ${JSON.stringify(Object.fromEntries(named().map((item) => [item.name, `/${item.fileName}`])))};`;
    },
    // The glue of libwebp names its file beside itself, which would put a second copy into the app. It is given
    // the module instead, so the name is never used.
    transform(code, id) {
      if (!id.split("?")[0]!.endsWith("@jsquash/webp/codec/enc/webp_enc.js")) return null;
      const beside = 'new URL("webp_enc.wasm",import.meta.url)';
      if (!code.includes(beside)) this.error("The libwebp glue no longer names its file as expected: look at it again.");
      return { code: code.replace(beside, '({href:"webp_enc.wasm"})'), map: null };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0] ?? "";
        const found = url.startsWith(`/${PREFIX}`) ? named().find((item) => `/${item.fileName}` === url && item.source) : undefined;
        if (!found) return next();
        res.setHeader("Content-Type", "application/wasm");
        res.end(found.source);
      });
    },
    generateBundle() {
      if (!emit) return;
      for (const item of named()) {
        if (item.source) this.emitFile({ type: "asset", fileName: item.fileName, source: item.source });
        else this.warn(`Missing ${item.file}: ${item.name.toUpperCase()} pictures cannot be exported until it is built.`);
      }
    },
  };
}
