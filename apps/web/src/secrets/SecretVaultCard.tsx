// Settings: passphrase vault for API keys (D16). Lists labels only; values are never shown.
import * as React from "react";
import { Button } from "../components/Button.tsx";
import { DotState } from "../components/DotState.tsx";
import { useI18n } from "../i18n/index.ts";
import { VaultUnlockPrompt, vaultErrorText } from "./VaultUnlockPrompt.tsx";
import { useSecretVault } from "./useSecretVault.ts";
import {
  VAULT_AUTO_LOCK_MS,
  VAULT_DELETE_CONFIRMATION,
  VAULT_MIN_PASSPHRASE_LENGTH,
  type VaultSecretInfo,
} from "./vault.ts";

type Notice = { kind: "ok" | "error"; text: string } | null;

function Field({
  id,
  label,
  type = "text",
  value,
  onChange,
  autoComplete,
  hint,
}: {
  id: string;
  label: string;
  type?: "text" | "password";
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  hint?: string;
}) {
  return (
    <div className="lh-inspector-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="lh-inspector-input"
        type={type}
        value={value}
        autoComplete={autoComplete ?? "off"}
        spellCheck={false}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {hint ? (
        <p id={`${id}-hint`} className="lh-inspector-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const SecretVaultCard: React.FC = () => {
  const { t, locale } = useI18n();
  const { vault, state, ready, unavailable } = useSecretVault();
  const [notice, setNotice] = React.useState<Notice>(null);
  const [busy, setBusy] = React.useState(false);
  const [secrets, setSecrets] = React.useState<VaultSecretInfo[]>([]);
  const [newPass, setNewPass] = React.useState("");
  const [newPassConfirm, setNewPassConfirm] = React.useState("");
  const [addLabel, setAddLabel] = React.useState("");
  const [addValue, setAddValue] = React.useState("");
  const [replacing, setReplacing] = React.useState<string | null>(null);
  const [replaceValue, setReplaceValue] = React.useState("");
  const [curPass, setCurPass] = React.useState("");
  const [chgPass, setChgPass] = React.useState("");
  const [chgConfirm, setChgConfirm] = React.useState("");
  const [deleteWord, setDeleteWord] = React.useState("");
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const version = vault.getVersion();

  // Sensitive field values leave React state the moment the vault locks.
  React.useEffect(() => {
    if (state !== "unlocked") {
      setAddValue("");
      setReplaceValue("");
      setReplacing(null);
      setCurPass("");
      setChgPass("");
      setChgConfirm("");
    }
  }, [state]);

  React.useEffect(() => {
    if (state !== "unlocked") {
      setSecrets([]);
      return undefined;
    }
    let alive = true;
    vault
      .list()
      .then((rows) => {
        if (alive) setSecrets(rows);
      })
      .catch(() => {
        if (alive) setSecrets([]);
      });
    return () => {
      alive = false;
    };
  }, [vault, state, version]);

  const run = async (action: () => Promise<void>, okText?: string, word?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      if (okText) setNotice({ kind: "ok", text: okText });
      return true;
    } catch (cause) {
      setNotice({ kind: "error", text: vaultErrorText(t, cause, word) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const statusText = t(`vault.state.${state}` as const);

  return (
    <article className="lh-setting-card" aria-labelledby="vault-heading" data-testid="secret-vault">
      <div className="lh-setting-card-head">
        <h2 id="vault-heading">
          {t("vault.title")}
        </h2>
        <DotState tone={unavailable ? "bad" : state === "unlocked" ? "good" : "plain"} data-testid="vault-state" data-state={state}>
          {ready || unavailable ? statusText : "…"}
        </DotState>
      </div>
      <p className="lh-setting-lead">{t("vault.lead")}</p>

      {unavailable && (
        <div role="alert" className="lh-inspector-status lh-inspector-status--error">
          {t("vault.error.STORAGE")}
        </div>
      )}

      {ready && !unavailable && state === "absent" && (
        <form
          className="lh-local-form lh-form-grid"
          data-testid="vault-create"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await vault.create(newPass, newPassConfirm);
              setNewPass("");
              setNewPassConfirm("");
            });
          }}
        >
          <h3>{t("vault.create.title")}</h3>
          <p role="note" className="lh-inspector-status lh-inspector-status--warning" data-testid="vault-no-recovery">
            {t("vault.create.warning")}
          </p>
          <Field
            id="vault-new-pass"
            label={t("vault.passphrase")}
            type="password"
            autoComplete="new-password"
            value={newPass}
            onChange={setNewPass}
            hint={t("vault.create.hint", { min: VAULT_MIN_PASSPHRASE_LENGTH })}
          />
          <Field
            id="vault-new-pass-confirm"
            label={t("vault.create.confirm")}
            type="password"
            autoComplete="new-password"
            value={newPassConfirm}
            onChange={setNewPassConfirm}
          />
          <Button type="submit" variant="primary" size="compact" disabled={busy}>
            {t("vault.create.submit")}
          </Button>
        </form>
      )}

      {ready && !unavailable && state === "locked" && (
        <>
          <VaultUnlockPrompt />
          <p className="lh-hint">{t("vault.unlock.autoLock", { minutes: VAULT_AUTO_LOCK_MS / 60000 })}</p>
        </>
      )}

      {state === "unlocked" && (
        <>
          <div className="lh-connection-lock">
            <Button variant="ghost" size="compact" onClick={() => vault.lock()}>
              {t("vault.lock")}
            </Button>
            <p className="lh-hint">{t("vault.unlock.autoLock", { minutes: VAULT_AUTO_LOCK_MS / 60000 })}</p>
          </div>

          <h3>{t("vault.secrets.title")}</h3>
          <p className="lh-hint">{t("vault.secrets.valueNever")}</p>
          {secrets.length === 0 ? (
            <p data-testid="vault-empty" className="lh-hint">
              {t("vault.secrets.empty")}
            </p>
          ) : (
            <ul className="lh-settings-list" data-testid="vault-secrets">
              {secrets.map((entry) => (
                <li key={entry.id} data-testid="vault-secret" className="lh-setting-card-head">
                  <span>{entry.label}</span>
                  {replacing === entry.id ? (
                    <form
                      className="lh-local-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void run(async () => {
                          await vault.replace(entry.id, replaceValue);
                          setReplacing(null);
                          setReplaceValue("");
                        });
                      }}
                    >
                      <Field
                        id={`vault-replace-${entry.id}`}
                        label={t("vault.secrets.replaceValue", { label: entry.label })}
                        type="password"
                        value={replaceValue}
                        onChange={setReplaceValue}
                      />
                      <Button type="submit" variant="primary" size="compact" disabled={busy}>
                        {t("vault.secrets.replaceSave")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="compact"
                        onClick={() => {
                          setReplacing(null);
                          setReplaceValue("");
                        }}
                      >
                        {t("vault.secrets.cancel")}
                      </Button>
                    </form>
                  ) : (
                    <span className="lh-editor-actions">
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-label={t("vault.secrets.replaceAria", { label: entry.label })}
                        onClick={() => {
                          setReplacing(entry.id);
                          setReplaceValue("");
                        }}
                      >
                        {t("vault.secrets.replace")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="compact"
                        aria-label={t("vault.secrets.deleteAria", { label: entry.label })}
                        disabled={busy}
                        onClick={() => void run(() => vault.remove(entry.id))}
                      >
                        {t("vault.secrets.delete")}
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          <form
            className="lh-local-form lh-form-grid"
            data-testid="vault-add"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await vault.add(addLabel, addValue);
                setAddLabel("");
                setAddValue("");
              });
            }}
          >
            <Field id="vault-add-label" label={t("vault.secrets.addLabel")} value={addLabel} onChange={setAddLabel} />
            <Field id="vault-add-value" label={t("vault.secrets.addValue")} type="password" value={addValue} onChange={setAddValue} />
            <Button type="submit" variant="primary" size="compact" disabled={busy}>
              {t("vault.secrets.add")}
            </Button>
          </form>

          <form
            className="lh-local-form lh-form-grid lh-local-section"
            data-testid="vault-change"
            onSubmit={(event) => {
              event.preventDefault();
              void run(
                async () => {
                  await vault.changePassphrase(curPass, chgPass, chgConfirm);
                  setCurPass("");
                  setChgPass("");
                  setChgConfirm("");
                },
                t("vault.change.done"),
              );
            }}
          >
            <h3>{t("vault.change.title")}</h3>
            <Field id="vault-cur-pass" label={t("vault.change.current")} type="password" autoComplete="current-password" value={curPass} onChange={setCurPass} />
            <Field
              id="vault-chg-pass"
              label={t("vault.change.next")}
              type="password"
              autoComplete="new-password"
              value={chgPass}
              onChange={setChgPass}
              hint={t("vault.create.hint", { min: VAULT_MIN_PASSPHRASE_LENGTH })}
            />
            <Field id="vault-chg-confirm" label={t("vault.change.confirm")} type="password" autoComplete="new-password" value={chgConfirm} onChange={setChgConfirm} />
            <Button type="submit" variant="ghost" size="compact" disabled={busy}>
              {t("vault.change.submit")}
            </Button>
          </form>
        </>
      )}

      {(state === "locked" || state === "unlocked") && (
        <section className="lh-local-section" data-testid="vault-delete">
          <h3>{t("vault.delete.title")}</h3>
          <p className="lh-hint">{t("vault.delete.body", { word: VAULT_DELETE_CONFIRMATION[locale] })}</p>
          {!deleteOpen ? (
            <Button variant="danger" size="compact" onClick={() => setDeleteOpen(true)}>
              {t("vault.delete.title")}
            </Button>
          ) : (
            <form
              className="lh-local-form"
              onSubmit={(event) => {
                event.preventDefault();
                void run(
                  async () => {
                    await vault.destroy(deleteWord, locale);
                    setDeleteWord("");
                    setDeleteOpen(false);
                  },
                  t("vault.delete.done"),
                  VAULT_DELETE_CONFIRMATION[locale],
                );
              }}
            >
              <Field id="vault-delete-word" label={t("vault.delete.confirmLabel")} value={deleteWord} onChange={setDeleteWord} />
              <Button type="submit" variant="danger" size="compact" disabled={busy}>
                {t("vault.delete.submit")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="compact"
                onClick={() => {
                  setDeleteOpen(false);
                  setDeleteWord("");
                }}
              >
                {t("vault.secrets.cancel")}
              </Button>
            </form>
          )}
        </section>
      )}

      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          data-testid="vault-notice"
          className={`lh-inspector-status${notice.kind === "error" ? " lh-inspector-status--error" : ""}`}
        >
          {notice.text}
        </div>
      )}
    </article>
  );
};
