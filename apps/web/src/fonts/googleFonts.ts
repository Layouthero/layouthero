// V5-E02: Google Fonts. The list of families ships with the program and is read when the picker opens. A file is
// downloaded from one fixed commit of github.com/google/fonts, only after the person agreed, and never again: from
// then on it is a file of the project like any other.
import { FONT_LIMITS } from "@layouthero/core";
import { authorizeFontDownload } from "../secrets/outboundGate.ts";

export const GOOGLE_FONTS_HOST = "raw.githubusercontent.com";
const AGREED_KEY = "layouthero:google-fonts-consent-v1";
const TIMEOUT_MS = 60_000;

export type GoogleCategory = "sans-serif" | "serif" | "display" | "handwriting" | "monospace";

export interface GoogleFace {
  weight: number;
  italic: boolean;
  file: string;
  /** Where the file stands in the repository. */
  path: string;
}

export interface GoogleFamily {
  /** Folder of the family in the repository; unique. */
  id: string;
  name: string;
  category: GoogleCategory;
  license: string;
  scripts: string[];
  faces: GoogleFace[];
  /** One file holds many styles. */
  variable: boolean;
  /** The weights of a variable family that has a weight axis; a variable one without it is drawn at its default only. */
  weightRange?: [number, number];
}

export interface GoogleFonts {
  commit: string;
  categories: GoogleCategory[];
  families: GoogleFamily[];
}

/** A family as the shipped list writes it; see scripts/v5-e02/build-google-fonts-list.mts. */
type Row = [number, string, string, number, number[], [number, number, string][], [number, number]?];

interface Listed {
  commit: string;
  licenses: string[];
  folders: string[];
  categories: string[];
  scripts: string[];
  families: unknown[];
}

export function readGoogleFonts(listed: Listed): GoogleFonts {
  const categories = listed.categories as GoogleCategory[];
  const families = (listed.families as Row[]).map(([license, slug, name, category, scripts, files, range]): GoogleFamily => ({
    id: slug,
    name,
    category: categories[category]!,
    license: listed.licenses[license]!,
    scripts: scripts.map((index) => listed.scripts[index]!),
    faces: files.map(([weight, italic, file]) => ({ weight, italic: italic === 1, file, path: `${listed.folders[license]}/${slug}/${file}` })),
    // The repository names the axes of a variable file in brackets.
    variable: files.some(([, , file]) => file.includes("[")),
    ...(range ? { weightRange: range } : {}),
  }));
  return { commit: listed.commit, categories, families };
}

let loading: Promise<GoogleFonts> | null = null;

/** The list is a file of the app of its own, read the first time the picker opens. */
export function loadGoogleFonts(): Promise<GoogleFonts> {
  loading ??= import("./googleFonts.json").then((module) => readGoogleFonts(module.default as unknown as Listed));
  // A list that could not be read is asked for again the next time.
  loading.catch(() => (loading = null));
  return loading;
}

/** Families whose name holds `query`; the ones that begin with it first. */
export function searchFamilies(families: readonly GoogleFamily[], query: string, category: GoogleCategory | ""): GoogleFamily[] {
  const wanted = query.trim().toLowerCase();
  const found = families.filter((family) => (!category || family.category === category) && family.name.toLowerCase().includes(wanted));
  if (!wanted) return found;
  const begins = (family: GoogleFamily) => (family.name.toLowerCase().startsWith(wanted) ? 0 : 1);
  return found.sort((a, b) => begins(a) - begins(b));
}

export function googleFontUrl(commit: string, path: string): string {
  return `https://${GOOGLE_FONTS_HOST}/google/fonts/${commit}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function googleFontsAgreed(): boolean {
  try {
    return window.localStorage.getItem(AGREED_KEY) === "yes";
  } catch {
    return false;
  }
}

export function setGoogleFontsAgreed(agreed: boolean): void {
  try {
    if (agreed) window.localStorage.setItem(AGREED_KEY, "yes");
    else window.localStorage.removeItem(AGREED_KEY);
  } catch {
    // Storage is closed to the page: the agreement cannot be kept, so there is none.
  }
}

export type FontDownload =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "not_agreed" | "offline" | "too_large" | "busy" | "failed" };

/** The body, or null as soon as it is longer than a font file may be. */
async function readUpTo(response: Response, max: number): Promise<Uint8Array | null> {
  if (Number(response.headers.get("content-length")) > max) return null;
  const reader = response.body?.getReader();
  if (!reader) {
    const all = new Uint8Array(await response.arrayBuffer());
    return all.byteLength > max ? null : all;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}

const offline = (): boolean => navigator.onLine === false;

/** Nothing of the person or of the project goes with the request: no cookie, no address of the page. */
export async function downloadGoogleFont(commit: string, path: string): Promise<FontDownload> {
  const url = googleFontUrl(commit, path);
  if (!authorizeFontDownload(url, googleFontsAgreed()).ok) return { ok: false, reason: "not_agreed" };
  if (offline()) return { ok: false, reason: "offline" };
  try {
    const response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The host limits how much one address may ask for in a while; a server error passes too.
    if (response.status === 429 || response.status >= 500) return { ok: false, reason: "busy" };
    if (!response.ok) return { ok: false, reason: "failed" };
    const bytes = await readUpTo(response, FONT_LIMITS.maxFileBytes);
    return bytes ? { ok: true, bytes } : { ok: false, reason: "too_large" };
  } catch {
    return { ok: false, reason: offline() ? "offline" : "failed" };
  }
}
