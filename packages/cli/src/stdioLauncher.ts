// Node stdio launcher for external MCP servers — M3-08.01 (CLI / desktop only).
// A browser cannot start processes; this is the only place a stdio server is spawned.
// Security: no shell (argv array), an allowlisted environment (no inherited tokens or keys),
// stderr discarded, one process per connection, killed on close.
import { spawn } from "node:child_process";
import type { StdioChannel, StdioLauncher, StdioSpec } from "@layouthero/mcp-client";

/** A server that sends more than this without a line break is stopped before it fills the memory. */
export const MAX_LINE_CHARS = 4 * 1024 * 1024;
const SAFE_ENV_KEYS = ["PATH", "LANG", "LC_ALL", "TZ", "LAYOUTHERO_ENGINE_WASM"];

export function safeChildEnv(source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of SAFE_ENV_KEYS) {
    const value = source[key];
    if (typeof value === "string") env[key] = value;
  }
  return env;
}

/** Reject specs that could not be a plain executable + argv (empty, NUL, newline). */
export function assertSafeSpec(spec: StdioSpec): void {
  const bad = (s: string) => s.length === 0 || /[\0\r\n]/.test(s);
  if (bad(spec.command) || spec.command.length > 512) throw new Error("STDIO_SPEC_INVALID: bad command");
  if (spec.args.length > 64 || spec.args.some((a) => /[\0\r\n]/.test(a) || a.length > 2048)) {
    throw new Error("STDIO_SPEC_INVALID: bad arguments");
  }
}

async function* boundedLines(chunks: AsyncIterable<string>, tooLong: () => void): AsyncGenerator<string> {
  let rest = "";
  for await (const chunk of chunks) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) yield line.replace(/\r$/, "");
    if (rest.length > MAX_LINE_CHARS) return tooLong();
  }
  if (rest) yield rest;
}

export const nodeStdioLauncher: StdioLauncher = async (spec: StdioSpec): Promise<StdioChannel> => {
  assertSafeSpec(spec);
  const child = spawn(spec.command, spec.args, {
    shell: false,
    stdio: ["pipe", "pipe", "ignore"],
    env: safeChildEnv(),
    windowsHide: true,
  });
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", () => resolve());
    child.once("error", (e) => reject(new Error(`STDIO_SPAWN_FAILED: ${(e as NodeJS.ErrnoException).code ?? "error"}`)));
  });
  child.stdout.setEncoding("utf-8");
  child.stdin.on("error", () => undefined);
  return {
    send: (line) => void child.stdin.write(`${line}\n`),
    lines: boundedLines(child.stdout, () => child.kill("SIGKILL")),
    close: () => {
      child.stdin.end();
      child.kill("SIGTERM");
    },
  };
};
