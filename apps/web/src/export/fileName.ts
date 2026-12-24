/**
 * The name of a downloaded file made from the title of a project. Letters of every script stay, so
 * "Northstar — płatności" is "Northstar-płatności" and not a row of underscores; what a file system or
 * a shell would trip over becomes one hyphen.
 */
export function projectFileName(title: string, fallback = "project"): string {
  const name = title
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-")
    .replace(/-*([._])-*/g, "$1")
    .replace(/-{2,}/g, "-");
  // 80 characters leave room for the suffix within the 255 bytes most file systems allow.
  return Array.from(name).slice(0, 80).join("").replace(/^[-._]+|[-._]+$/g, "") || fallback;
}
