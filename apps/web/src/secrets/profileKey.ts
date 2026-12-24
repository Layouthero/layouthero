// Resolve the API key of an AI profile from the vault. The key is returned to the caller for one
// request and is never cached, logged or put into an error.
import { VaultError, getSecretVault, type SecretVault } from "./vault.ts";

export type ProfileKeyResult =
  | { ok: true; key: string | undefined }
  | { ok: false; kind: "vault_locked" | "key_missing" };

export const KEY_REF_PATTERN = /^sec-[A-Za-z0-9-]{8,64}$/;

export async function resolveProfileApiKey(
  keyRef: string | undefined,
  vault: SecretVault = getSecretVault(),
): Promise<ProfileKeyResult> {
  if (!keyRef) return { ok: true, key: undefined };
  if (!vault.isInitialised()) {
    try {
      await vault.refresh();
    } catch {
      return { ok: false, kind: "vault_locked" };
    }
  }
  if (vault.getState() !== "unlocked") return { ok: false, kind: "vault_locked" };
  try {
    return { ok: true, key: await vault.reveal(keyRef) };
  } catch (cause) {
    if (cause instanceof VaultError && cause.code === "LOCKED") return { ok: false, kind: "vault_locked" };
    return { ok: false, kind: "key_missing" };
  }
}
