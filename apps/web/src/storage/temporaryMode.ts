export const TEMPORARY_MODE_STORAGE_KEY = "layouthero:temporary-mode";

export function isTemporaryModeEnabled(): boolean {
  try {
    if (typeof sessionStorage === "undefined") return false;
    return sessionStorage.getItem(TEMPORARY_MODE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTemporaryModeEnabled(enabled: boolean): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (enabled) sessionStorage.setItem(TEMPORARY_MODE_STORAGE_KEY, "1");
    else sessionStorage.removeItem(TEMPORARY_MODE_STORAGE_KEY);
  } catch {
    // Temporary mode requires sessionStorage; without it the flag stays off.
  }
}
