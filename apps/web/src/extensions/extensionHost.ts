// M9-01.01: runs an extension's code where it can do nothing by itself. The code is a worker inside a sandboxed frame:
// opaque origin (no storage, cookies or parent page), a policy without network, no DOM, and its own thread, so a
// crash or an endless loop leaves the app alone. Its only way out is one message port, and everything that arrives
// there is hostile input: bounded text, four known calls, each checked against the permissions a person gave.
import { EXTENSION_FRAME_SCRIPT } from "./frameScript.ts";
import { safeJsonParse, type ExtensionPermission, type ProjectSummary } from "@layouthero/platform/src/extensions.ts";

export type ExtensionStopCode = "NOT_RESPONDING" | "CRASHED" | "BAD_MESSAGE" | "TOO_MANY_MESSAGES";
type CallResult = { ok: true; [key: string]: unknown } | { ok: false; code: string };

export interface ExtensionHostOptions {
  source: string;
  /** Asked again on every call, so a permission taken away works at once. */
  can(permission: ExtensionPermission): boolean;
  readProject(): ProjectSummary;
  /** Checks the operations and shows them to the person. It must not change the document. */
  propose(operations: unknown): CallResult;
  onStop(code: ExtensionStopCode): void;
  timeoutMs?: number;
}

export interface ExtensionEntry {
  id: string;
  title: string;
}

export interface RunningExtension {
  panels: ExtensionEntry[];
  commands: ExtensionEntry[];
  run(commandId: string): Promise<{ ok: boolean }>;
  stop(): void;
}

export const EXTENSION_TIMEOUT_MS = 5000;
/** For starting, and again for each command. */
const MAX_MESSAGES = 200;
const MAX_ENTRIES = 10;

/** The worker's side of the port. Written before the extension's code, which only sees `api`. */
const WORKER_BRIDGE = `onmessage = function (start) {
  onmessage = null;
  const port = start.ports[0], waiting = new Map(), commands = new Map();
  let last = 0;
  const send = (message) => port.postMessage(JSON.stringify(message));
  const call = (method, args) => new Promise((resolve) => { waiting.set(++last, resolve); send({ id: last, call: method, args }); });
  port.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.run !== undefined) {
      Promise.resolve().then(() => commands.get(message.run)()).then(() => send({ done: message.id, ok: true }), () => send({ done: message.id, ok: false }));
      return;
    }
    const resolve = waiting.get(message.id);
    waiting.delete(message.id);
    if (resolve) resolve(message.result);
  };
  Promise.resolve().then(() => activate({
    readProject: () => call("readProject", []),
    proposeOperations: (operations, summary) => call("proposeOperations", [operations, summary]),
    addPanel: (panel) => call("addPanel", [{ id: panel.id, title: panel.title }]),
    registerCommand: (command) => { commands.set(command.id, command.run); return call("registerCommand", [{ id: command.id, title: command.title }]); },
  })).then(() => send({ ready: true }), () => send({ ready: false }));
};
`;

function frameDocument(): string {
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return (
    `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'">` +
    `<script nonce="${nonce}">${EXTENSION_FRAME_SCRIPT}</script>`
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entryOf(value: unknown): ExtensionEntry | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.title !== "string") return null;
  const title = value.title.trim();
  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(value.id) || title.length === 0 || title.length > 80) return null;
  return { id: value.id, title };
}

/** Starts the extension; null when it did not start (onStop has said why, unless `signal` ended it). */
export function startExtension(options: ExtensionHostOptions, signal?: AbortSignal): Promise<RunningExtension | null> {
  const timeoutMs = options.timeoutMs ?? EXTENSION_TIMEOUT_MS;
  const panels: ExtensionEntry[] = [];
  const commands: ExtensionEntry[] = [];
  const channel = new MessageChannel();
  const port = channel.port1;
  const frame = document.createElement("iframe");
  let stopped = false;
  let messages = 0;
  let runs = 0;
  let settle: ((ok: boolean) => void) | null = null;
  let timer = 0;

  const end = () => {
    if (stopped) return;
    stopped = true;
    port.close();
    frame.remove(); // Ends the worker, also one in an endless loop.
    settle?.(false);
  };
  const fail = (code: ExtensionStopCode) => {
    if (stopped) return;
    end();
    options.onStop(code);
  };
  /** One thing at a time: starting, or one command. */
  const answer = () =>
    new Promise<boolean>((resolve) => {
      messages = 0;
      timer = window.setTimeout(() => fail("NOT_RESPONDING"), timeoutMs);
      settle = (ok) => {
        window.clearTimeout(timer);
        settle = null;
        resolve(ok);
      };
    });

  const add = (list: ExtensionEntry[], value: unknown): CallResult => {
    const entry = entryOf(value);
    if (!entry || list.length >= MAX_ENTRIES || list.some((item) => item.id === entry.id)) return { ok: false, code: "INVALID_ENTRY" };
    list.push(entry);
    return { ok: true, id: entry.id };
  };
  const allowed = (permission: ExtensionPermission, act: () => CallResult): CallResult =>
    options.can(permission) ? act() : { ok: false, code: "PERMISSION_DENIED" };
  const handleCall = (method: unknown, args: unknown[]): CallResult => {
    switch (method) {
      case "readProject":
        return allowed("project:read", () => ({ ok: true, project: options.readProject() }));
      case "proposeOperations":
        return allowed("project:propose", () => options.propose(args[0]));
      case "addPanel":
        return allowed("ui:panel", () => add(panels, args[0]));
      case "registerCommand":
        return allowed("command:register", () => add(commands, args[0]));
      default:
        return { ok: false, code: "UNKNOWN_CALL" };
    }
  };

  port.onmessage = (event: MessageEvent) => {
    if (stopped) return;
    messages += 1;
    if (messages > MAX_MESSAGES) return fail("TOO_MANY_MESSAGES");
    const parsed = safeJsonParse(event.data);
    if (!parsed.ok || !isRecord(parsed.value)) return fail("BAD_MESSAGE");
    const message = parsed.value;
    if (typeof message.ready === "boolean") {
      if (runs > 0) return;
      if (message.ready) settle?.(true);
      else fail("CRASHED");
    } else if (typeof message.done === "number") {
      if (message.done === runs) settle?.(message.ok === true);
    } else if (typeof message.id === "number" && Array.isArray(message.args)) {
      port.postMessage(JSON.stringify({ id: message.id, result: handleCall(message.call, message.args) }));
    } else fail("BAD_MESSAGE");
  };

  const started = answer();
  signal?.addEventListener("abort", end);
  if (signal?.aborted) end();
  else {
    frame.hidden = true;
    frame.title = "extension";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.srcdoc = frameDocument();
    // The frame has no origin to name. It is ours, just made, and nothing can lead it elsewhere (index.html: frame-src).
    frame.addEventListener("load", () => frame.contentWindow?.postMessage(WORKER_BRIDGE + options.source, "*", [channel.port2]), { once: true });
    document.body.append(frame);
  }

  return started.then((ok) =>
    ok
      ? {
          panels,
          commands,
          stop: end,
          async run(commandId) {
            if (stopped || settle || !options.can("command:register") || !commands.some((item) => item.id === commandId)) return { ok: false };
            runs += 1;
            const finished = answer();
            port.postMessage(JSON.stringify({ run: commandId, id: runs }));
            return { ok: await finished };
          },
        }
      : null,
  );
}
