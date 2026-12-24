// M5-02.01 without Docker: docker/ready.sh against the real production build served locally.
// nginx itself, the image and a broken nginx config are checked by selfhost-drill.mjs on Linux.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dist = path.join(root, "apps/web/dist");
const built = ["index.html", "lh_adapter.wasm", "sw.js"].every((file) => existsSync(path.join(dist, file)));
if (!built && process.env.CI) throw new Error("apps/web/dist is incomplete: build the WASM and the web app first");

const servers: http.Server[] = [];
afterAll(() => {
  for (const server of servers) server.close();
});

/** Serves the build; `missing` answers 404 as nginx does for an absent static file. */
async function serve(missing: string[] = []): Promise<string> {
  const server = http.createServer((req, res) => {
    const name = (req.url ?? "/").slice(1).split("?")[0]!;
    if (name === "healthz") return void res.end("ok");
    if (missing.includes(name) || !existsSync(path.join(dist, name))) {
      res.statusCode = 404;
      return void res.end("not found");
    }
    res.end(readFileSync(path.join(dist, name)));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function ready(url: string): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    execFile("sh", [path.join(root, "docker/ready.sh"), url], (error, _stdout, stderr) =>
      resolve({ code: error ? Number(error.code ?? 1) : 0, stderr }),
    );
  });
}

describe.skipIf(!built)("M5-02.01 self-host readiness", () => {
  it("accepts a complete build", async () => {
    expect(await ready(await serve())).toEqual({ code: 0, stderr: "" });
  });

  it("tells a started server apart from a ready one", async () => {
    for (const [file, reason] of [["index.html", "app page"], ["lh_adapter.wasm", "engine"], ["sw.js", "offline worker"]]) {
      const url = await serve([file!]);
      expect((await fetch(`${url}/healthz`)).ok).toBe(true);
      const result = await ready(url);
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain(reason);
    }
  });

  it("is not ready when nothing answers", async () => {
    expect((await ready("http://127.0.0.1:1")).stderr).toContain("healthz");
  });

  it("keeps the engine in the image: crates in the build context and a build stage for them", () => {
    const ignored = readFileSync(path.join(root, ".dockerignore"), "utf8").split("\n");
    expect(ignored).not.toContain("benchmarks");
    expect(ignored).toContain("!benchmarks/native");
    const dockerfile = readFileSync(path.join(root, "docker/Dockerfile"), "utf8");
    expect(dockerfile).toContain("-p lh-adapter --target wasm32-unknown-unknown");
    expect(dockerfile).toContain("COPY --from=engine");
  });
});
