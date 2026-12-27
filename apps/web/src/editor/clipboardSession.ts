// In-session clipboard fallback and denial-safe system clipboard wrappers.
// ED01 negative path: when the browser denies the system clipboard, the copy
// remains usable inside this session. No network access.
import {
  parseClipboardStyle,
  serializeClipboardStyle,
  type ClipboardPayload,
  type ClipboardStyle,
  type SystemClipboardRawItem,
} from "@layouthero/core";

export interface SessionStructureClipboard {
  payload: ClipboardPayload;
  /** Asset bytes for assets referenced by the payload, when available in this tab. */
  asset_bytes: Record<string, Uint8Array>;
}

let sessionStructure: SessionStructureClipboard | null = null;
let sessionStyle: ClipboardStyle | null = null;
/** The browser refused the newest copy, so the system clipboard holds something older. */
let sessionIsNewer = false;

/** The copy to paste instead of the system clipboard, when that one is known to be older. */
export function newerSessionStructure(): SessionStructureClipboard | null {
  return sessionIsNewer ? sessionStructure : null;
}

/** After a copy: remembers whether the system took it. In another window anything may be copied, so leaving ends it. */
export function noteSystemCopy(accepted: boolean): void {
  sessionIsNewer = !accepted;
  if (!accepted && typeof window !== "undefined") {
    window.addEventListener("blur", () => { sessionIsNewer = false; }, { once: true });
  }
}

export function getSessionStructureClipboard(): SessionStructureClipboard | null {
  return sessionStructure;
}

export function setSessionStructureClipboard(value: SessionStructureClipboard | null): void {
  sessionStructure = value;
}

export function getSessionStyleClipboard(): ClipboardStyle | null {
  return sessionStyle;
}

export function setSessionStyleClipboard(value: ClipboardStyle | null): void {
  sessionStyle = value;
}

/** What a copy under way will give: layers, a style, or null when it came to nothing. */
export type Copied = SessionStructureClipboard | "style" | null;

/** Copies, cuts and the pastes that wait for them, one after another; null when there is none. */
let line: Promise<unknown> | null = null;
let copying: Promise<Copied> | null = null;

/** Whether a copy, a cut or a paste after one has not ended yet, so that the clipboard may still hold something older. */
export function clipboardBusy(): boolean {
  return line !== null;
}

/** What the newest copy will give; null when none is under way. */
export function runningCopy(): Promise<Copied> {
  return copying ?? Promise.resolve(null);
}

/** Runs after everything that was asked for before it, also when that failed. */
export function inClipboardLine<T>(work: () => Promise<T>): Promise<T> {
  const mine = (line ?? Promise.resolve()).then(work);
  const ended = mine.then(() => undefined, () => undefined);
  const kept = ended.then(() => {
    if (line === kept) line = null;
  });
  line = kept;
  return mine;
}

/** A copy in the line: until it has ended, a paste takes what it gives and not what the system still holds. */
export function copyInLine(work: () => Promise<Copied>): void {
  const before = runningCopy();
  const mine = inClipboardLine(work).then((copied) => copied ?? before, () => before);
  copying = mine;
  void mine.then(() => {
    if (copying === mine) copying = null;
  });
}

/** The tabs of this app tell each other of a copied style, so that each pastes the newest one without asking the browser for the clipboard. */
let styleTabs: BroadcastChannel | null = null;

/** Takes over the styles that are copied in the other tabs from now on, for as long as this tab is open. */
export function followStylesOfOtherTabs(): void {
  if (styleTabs || typeof BroadcastChannel !== "function") return;
  styleTabs = new BroadcastChannel("layouthero-copied-style");
  styleTabs.onmessage = (event: MessageEvent<unknown>) => {
    const style = typeof event.data === "string" ? parseClipboardStyle(event.data) : null;
    if (style) sessionStyle = style;
  };
}

/** A style copied here: for this tab and the others. */
export function copySessionStyle(style: ClipboardStyle): void {
  sessionStyle = style;
  followStylesOfOtherTabs();
  styleTabs?.postMessage(serializeClipboardStyle(style));
}

export function resetSessionClipboardForTests(): void {
  styleTabs?.close();
  styleTabs = null;
  line = null;
  copying = null;
  sessionStructure = null;
  sessionStyle = null;
  sessionIsNewer = false;
}

/** Write text to the OS clipboard. Returns false instead of throwing on denial. */
export async function writeSystemClipboardText(text: string): Promise<boolean> {
  try {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== "function") return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface SystemClipboardWrite {
  /** Gives the text; answers whether the system took it. */
  give: (text: string) => Promise<boolean>;
  /** There is nothing to copy: the system clipboard keeps what it has. */
  giveUp: () => void;
}

/**
 * Starts a copy whose text is not ready yet. Safari takes a copy only when it begins in the key press or the click
 * itself: after the first `await` it refuses. So this must be called before one, and the text follows.
 */
export function openSystemClipboardText(): SystemClipboardWrite {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  if (typeof ClipboardItem !== "function" || typeof clipboard?.write !== "function") {
    return { give: writeSystemClipboardText, giveUp: () => undefined };
  }
  let resolve!: (text: Blob) => void;
  let reject!: (reason: Error) => void;
  const text = new Promise<Blob>((yes, no) => { resolve = yes; reject = no; });
  text.catch(() => undefined);
  let written: Promise<boolean>;
  try {
    written = clipboard.write([new ClipboardItem({ "text/plain": text })]).then(() => true, () => false);
  } catch {
    written = Promise.resolve(false);
  }
  return {
    give: async (value) => {
      resolve(new Blob([value], { type: "text/plain" }));
      return (await written) || writeSystemClipboardText(value);
    },
    giveUp: () => reject(new Error("nothing to copy")),
  };
}

/** Read text from the OS clipboard. Returns null instead of throwing on denial. */
export async function readSystemClipboardText(): Promise<string | null> {
  try {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.readText !== "function") return null;
    const text = await clipboard.readText();
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
}

/** What the system clipboard gave: content we can use, nothing that we can use, or no access to it. */
export type SystemClipboardRead =
  | { state: "items"; items: SystemClipboardRawItem[] }
  | { state: "empty" }
  | { state: "refused" };

/**
 * Read text, bitmap and SVG items from the OS clipboard through the async Clipboard API. A refusal and an empty
 * clipboard are different answers: only the first one can be mended by the user.
 */
export async function readSystemClipboardItems(): Promise<SystemClipboardRead> {
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  let answered = false;
  if (typeof clipboard?.read === "function") {
    try {
      const items = await clipboard.read();
      const out: SystemClipboardRawItem[] = [];
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type === "text/plain") {
            const text = await blob.text();
            if (text.length > 0) out.push({ kind: "text", mime: "text/plain", text });
          } else if (type === "image/png" || type === "image/jpeg" || type === "image/svg+xml") {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (bytes.byteLength > 0) out.push({ kind: "file", mime: type, bytes });
          }
        }
      }
      if (out.length > 0) return { state: "items", items: out };
      answered = true;
    } catch {
      // Refused, or a browser that reads text only: ask for the text below.
    }
  }
  if (typeof clipboard?.readText === "function") {
    try {
      const text = await clipboard.readText();
      if (typeof text === "string" && text.length > 0) {
        return { state: "items", items: [{ kind: "text", mime: "text/plain", text }] };
      }
      answered = true;
    } catch {
      // Refused; the answer above still counts when there was one.
    }
  }
  return { state: answered ? "empty" : "refused" };
}
