// V5-E03: the emoji font of the build, read when a document first asks for it: from this thread, from the
// cache that outlives updates, else from the app's own address. Nothing else is asked, and a file that is
// not the pinned one is not used.
import { EMOJI_FONT, EMOJI_FONT_FILE } from "@layouthero/core";
import { keepEmojiFont, keptEmojiFont } from "@layouthero/renderer";

/** Not named after a version of the app, so an update keeps it. */
export const EMOJI_CACHE = "layouthero-fonts";
export const EMOJI_FONT_PATH = `/fonts/${EMOJI_FONT_FILE}`;
/** A fetch that has not delivered the file by then counts as failed: an export or Play waits for it. */
export const EMOJI_FETCH_LIMIT_MS = 20_000;

async function pinned(response: Response): Promise<Uint8Array | null> {
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== EMOJI_FONT.bytes) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex === EMOJI_FONT.sha256 ? bytes : null;
}

async function read(): Promise<boolean> {
  // A browser may refuse the cache (private windows); the font is then read again in the next visit.
  const cache = await globalThis.caches?.open(EMOJI_CACHE).catch(() => undefined);
  const stored = await cache?.match(EMOJI_FONT_PATH).catch(() => undefined);
  let bytes = stored ? await pinned(stored) : null;
  if (!bytes) {
    const limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), EMOJI_FETCH_LIMIT_MS);
    let copy: Response;
    try {
      const response = await fetch(EMOJI_FONT_PATH, { credentials: "same-origin", signal: limit.signal });
      copy = response.clone();
      bytes = await pinned(response);
    } finally {
      clearTimeout(timer);
    }
    if (!bytes) return false;
    await cache?.put(EMOJI_FONT_PATH, copy).catch(() => {});
  }
  keepEmojiFont(EMOJI_FONT.sha256, bytes);
  return true;
}

export type EmojiFontState = "idle" | "loading" | "failed";

let reading: Promise<boolean> | null = null;
let state: EmojiFontState = "idle";
const listeners = new Set<() => void>();

/** Where the reading of this thread stands: what a report of a missing font means. */
export const emojiFontState = (): EmojiFontState => state;

export function onEmojiFontState(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function say(next: EmojiFontState): void {
  state = next;
  listeners.forEach((listener) => listener());
}

const again = () => void ensureEmojiFont();

/**
 * Resolves to whether renderers of this thread have the font now. A failure is tried again at the next
 * call, and once by itself when the computer is online again.
 */
export function ensureEmojiFont(): Promise<boolean> {
  if (keptEmojiFont()) return Promise.resolve(true);
  if (!reading) {
    say("loading");
    reading = read()
      .catch(() => false)
      .then((found) => {
        if (!found) {
          reading = null;
          globalThis.addEventListener?.("online", again, { once: true });
        }
        say(found ? "idle" : "failed");
        return found;
      });
  }
  return reading;
}
