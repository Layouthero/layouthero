/**
 * The database of this browser was raised from an older version while it held projects. An older app cannot
 * open it any more, so the person is told once. The note is a flag of this browser, never project data.
 */
const KEY = "layouthero:storage-upgraded-v1";
const listeners = new Set<() => void>();

const storage = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

function write(value: string | null): void {
  try {
    if (value === null) storage()?.removeItem(KEY);
    else storage()?.setItem(KEY, value);
  } catch {
    // Without localStorage there is no notice; the projects are not affected.
  }
  for (const listener of listeners) listener();
}

export const noteStorageUpgrade = (): void => write("1");
export const dismissStorageUpgrade = (): void => write(null);

export function storageUpgradePending(): boolean {
  try {
    return storage()?.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function onStorageUpgradeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
