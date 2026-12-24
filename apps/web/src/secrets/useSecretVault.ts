import * as React from "react";
import { VaultError, getSecretVault, type SecretVault, type VaultState } from "./vault.ts";

export interface UseSecretVault {
  vault: SecretVault;
  state: VaultState;
  /** False until the persisted state has been read once. */
  ready: boolean;
  /** IndexedDB is unavailable: the vault cannot be used (there is no plaintext fallback). */
  unavailable: boolean;
}

export function useSecretVault(): UseSecretVault {
  const vault = getSecretVault();
  const [unavailable, setUnavailable] = React.useState(false);
  React.useSyncExternalStore(
    React.useCallback((listener) => vault.subscribe(listener), [vault]),
    () => vault.getVersion(),
    () => 0,
  );
  React.useEffect(() => {
    let alive = true;
    vault.refresh().catch((cause) => {
      if (alive && cause instanceof VaultError && cause.code === "STORAGE") setUnavailable(true);
    });
    return () => {
      alive = false;
    };
  }, [vault]);
  return { vault, state: vault.getState(), ready: vault.isInitialised(), unavailable };
}
