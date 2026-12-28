// A document names the SHA-256 of the pictures that move; the list is a fact about the asset,
// not about one use of it, so swapping a picture, an override or a fill needs nothing more.
// Mirrors `animated_pictures.rs` in the Rust core.

/** A document that keeps pictures that move (`images.animated.1`). */
export const ANIMATED_PICTURES_FEATURE = "images.animated.1";

/** The most pictures that may be named. */
export const MAX_ANIMATED_PICTURES = 1_000;

const SHA256 = /^[0-9a-f]{64}$/;

/** Whether `value` is a SHA-256 hex string, as a file writes it. */
export const isSha256Hex = (value: unknown): value is string => typeof value === "string" && SHA256.test(value);

/** Why `document.animated_pictures` cannot be taken, or null. An absent key is fine. */
export function animatedPicturesError(value: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return "animated_pictures must be an array";
  if (value.length === 0) return "animated_pictures must not be empty";
  if (value.length > MAX_ANIMATED_PICTURES) return `animated_pictures has more than ${MAX_ANIMATED_PICTURES.toLocaleString("en-US")} pictures`;
  for (const entry of value) {
    if (!isSha256Hex(entry)) return "animated_pictures holds a value that is no SHA-256";
  }
  for (let i = 1; i < value.length; i += 1) {
    if ((value[i - 1] as string) >= (value[i] as string)) return "animated_pictures must be sorted, without doubles";
  }
  return null;
}

/** The entries of `value` sorted and without doubles; only for a list that `animatedPicturesError` accepts. */
export const normalizedAnimatedPictures = (value: readonly string[]): string[] => [...new Set(value)].sort();

/** Whether a raw document, or a library release in it, names pictures that move. */
export function documentUsesAnimatedPictures(document: { animated_pictures?: unknown; library?: unknown }): boolean {
  const names = (one: unknown): boolean => {
    const list = (one as { animated_pictures?: unknown } | null | undefined)?.animated_pictures;
    return Array.isArray(list) && list.length > 0;
  };
  const releases = (document.library as { releases?: unknown } | null | undefined)?.releases;
  return names(document) || (Array.isArray(releases) && releases.some(names));
}
