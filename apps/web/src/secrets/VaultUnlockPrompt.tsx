import * as React from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import type { MessageKey } from "../i18n/index.ts";
import { useSecretVault } from "./useSecretVault.ts";
import { VAULT_MAX_LABEL_LENGTH, VAULT_MIN_PASSPHRASE_LENGTH, VaultError } from "./vault.ts";

export function vaultErrorText(
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
  cause: unknown,
  word?: string,
): string {
  const code = cause instanceof VaultError ? cause.code : "STORAGE";
  return t(`vault.error.${code}` as MessageKey, { min: VAULT_MIN_PASSPHRASE_LENGTH, maxLabel: VAULT_MAX_LABEL_LENGTH, word: word ?? "" });
}

/** Inline prompt shown where an AI feature needs a key and the vault is locked. */
export const VaultUnlockPrompt: React.FC<{ onUnlocked?: () => void }> = ({ onUnlocked }) => {
  const { t } = useI18n();
  const { vault, state, unavailable } = useSecretVault();
  const inRouter = useInRouterContext();
  const [passphrase, setPassphrase] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const inputId = React.useId();

  if (state === "unlocked") {
    return (
      <p role="status" data-testid="vault-prompt-unlocked" className="lh-inspector-hint">
        {t("vault.prompt.unlocked")}
      </p>
    );
  }
  if (state === "absent" || unavailable) {
    return (
      <p data-testid="vault-prompt-absent" className="lh-inspector-hint">
        {unavailable ? t("vault.error.STORAGE") : t("vault.prompt.absent")}{" "}
        {inRouter ? <Link to="/settings/connections#keys">{t("nav.settings")}</Link> : null}
      </p>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await vault.unlock(passphrase);
      setPassphrase("");
      onUnlocked?.();
    } catch (cause) {
      setError(vaultErrorText(t, cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="lh-local-form lh-form-grid" data-testid="vault-prompt" onSubmit={submit}>
      <p className="lh-inspector-hint">{t("vault.prompt.lead")}</p>
      <div className="lh-inspector-field">
        <label htmlFor={inputId}>{t("vault.passphrase")}</label>
        <input
          id={inputId}
          className="lh-inspector-input"
          type="password"
          autoComplete="current-password"
          value={passphrase}
          onChange={(event) => setPassphrase(event.currentTarget.value)}
        />
      </div>
      <Button type="submit" variant="primary" size="compact" disabled={busy || passphrase.length === 0}>
        {t("vault.unlock.submit")}
      </Button>
      {error && (
        <div role="alert" data-testid="vault-prompt-error" className="lh-inspector-status lh-inspector-status--error">
          {error}
        </div>
      )}
    </form>
  );
};
