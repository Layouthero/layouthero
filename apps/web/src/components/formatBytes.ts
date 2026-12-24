import { localeTag, type LocaleId } from "../i18n/format.ts";
import { onePiece } from "../i18n/index.ts";

export function formatBytes(bytes: number, locale: LocaleId): string {
  // From 1000 of one unit it is written in the next one: "1 MB" beside "1,1 MB", not "1005 KB".
  const [value, unit] = bytes < 1000 ? [bytes, "B"] : bytes < 1000 * 1024 ? [bytes / 1024, "KB"] : bytes < 1000 * 1024 ** 2 ? [bytes / 1024 ** 2, "MB"] : [bytes / 1024 ** 3, "GB"];
  return onePiece(`${new Intl.NumberFormat(localeTag(locale), { maximumFractionDigits: unit === "B" || value >= 100 ? 0 : 1 }).format(value)} ${unit}`);
}
