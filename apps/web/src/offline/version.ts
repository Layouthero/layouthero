export const APP_VERSION_META_NAME = "lh-app-version";
export const APP_VERSION_DEV = "dev";

export function readAppVersion(doc?: Document | null): string {
  try {
    const target = doc ?? (typeof document !== "undefined" ? document : null);
    const meta = target?.querySelector(`meta[name="${APP_VERSION_META_NAME}"]`);
    const value = meta?.getAttribute("content")?.trim();
    return value && value.length > 0 ? value : APP_VERSION_DEV;
  } catch {
    return APP_VERSION_DEV;
  }
}

export function versionedAssetUrl(url: string, version: string): string {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}v=${encodeURIComponent(version)}`;
}
