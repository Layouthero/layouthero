// Settings → Connections: what can be connected and how it stands in one row, under it the form of the chosen one.
import * as React from "react";
import { clsx } from "clsx";
import { useInRouterContext, useLocation } from "react-router-dom";
import { Blocks, Bot, Cpu, History, KeyRound } from "lucide-react";
import {
  ProviderConnectionLog,
  detectLocalModelCapabilities,
  probeOpenAiModels,
  type AiProfileApi,
  type ConnectionLogEntry,
  type LocalModelProfile,
} from "@layouthero/provider";
import { AddForm, AddFormHead, useAddForm } from "../components/AddForm.tsx";
import { Button } from "../components/Button";
import { DotState } from "../components/DotState.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { useI18n } from "../i18n/index.ts";
import {
  OPENAI_ENDPOINT_PRESETS,
  getAiProfilesSnapshot,
  modelAbilities,
  profileApi,
  profileConnection,
  recordAiProfileTest,
  removeAiProfile,
  saveAiProfile,
  setActiveAiProfile,
  toLocalModelProfile,
  useAiProfiles,
  validateAiProfileDraft,
  type AiModelAbilities,
  type SavedAiProfile,
} from "../ai/aiProfiles.ts";
import { AiConnectionState, AiConnectionTag } from "../ai/AiProfileState.tsx";
import { aiConnectionFailure, aiConnectionText, type AiConnectionFailure } from "../ai/aiConnection.ts";
import { AiModelSettingsEditor } from "../ai/AiModelSettingsEditor.tsx";
import { AiMemoryCard, useAiMemoryProjects } from "../ai/AiProjectMemory.tsx";
import { McpApprovalsCard } from "../mcp/McpApprovalsCard.tsx";
import { McpServersCard } from "../mcp/McpServersCard.tsx";
import { useMcpServers } from "../mcp/mcpServers.ts";
import { SecretVaultCard } from "../secrets/SecretVaultCard.tsx";
import { VaultUnlockPrompt, vaultErrorText } from "../secrets/VaultUnlockPrompt.tsx";
import { authorizeOutbound, resolveServiceSecret } from "../secrets/outboundGate.ts";
import { useSecretVault } from "../secrets/useSecretVault.ts";
import { getSecretVault } from "../secrets/vault.ts";
import { SettingsNav } from "./SettingsNav.tsx";

/** What the model can do, as its server said at the last check; else what gives that answer. */
function ModelAbilities({ profile }: { profile: SavedAiProfile }) {
  const { t } = useI18n();
  const found = useAiProfiles().tests?.[profile.id]?.abilities;
  if (!found) {
    return (
      <div className="lh-model-can">
        <h4>{t("conn.model.can")}</h4>
        <p className="lh-hint">{t(profileApi(profile) === "openai-chat" ? "conn.model.canUnsaid" : "conn.model.canLater")}</p>
      </div>
    );
  }
  const yes = (value: boolean) => t(value ? "review.local.cap.textYes" : "review.local.cap.textNo");
  const rows: Array<[string, string]> = [
    ...(found.model ? [[t("review.local.model"), found.model] as [string, string]] : []),
    [t("review.local.cap.text"), yes(found.text)],
    [t("review.local.cap.images"), t(found.images ? "review.local.cap.imagesYes" : "review.local.cap.imagesNo")],
    [t("review.local.cap.context"), found.context ? t("review.local.cap.tokens", { count: found.context }) : t("review.local.cap.unknown")],
    [t("review.local.cap.tools"), found.tools.map((tool) => t(`review.local.tool.${tool}` as const)).join(", ") || yes(false)],
    [t("review.local.cap.streaming"), yes(found.streaming)],
    [t("review.local.cap.cancel"), yes(found.cancel)],
  ];
  return (
    <div className="lh-model-can" data-testid="local-capabilities">
      <h4>{t(`review.local.detected.${found.from}`)}</h4>
      <dl className="lh-capability-list">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function LocalModelConnections({ footer }: { footer?: React.ReactNode }) {
  const { t } = useI18n();
  const [name, setName] = React.useState("");
  const [endpoint, setEndpoint] = React.useState("");
  const [model, setModel] = React.useState("");
  const [allowText, setAllowText] = React.useState("");
  const [api, setApi] = React.useState<AiProfileApi>("layouthero");
  // D16: typed API key. It goes to the vault on submit and is cleared; it is never kept in the profile.
  const [keyInput, setKeyInput] = React.useState("");
  const [needUnlock, setNeedUnlock] = React.useState(false);
  const [preset, setPreset] = React.useState("custom");
  const [models, setModels] = React.useState<string[] | null>(null);
  const [corsHint, setCorsHint] = React.useState(false);
  /** The profile whose card says what the last test found; without one it stands under the form. */
  const [inCard, setInCard] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [errorDetail, setErrorDetail] = React.useState<string | null>(null);
  /** The failed test, to run the same one again. */
  const [again, setAgain] = React.useState<(() => void) | null>(null);
  /** A new profile whose test failed: saved, and not chosen. */
  const [notChosen, setNotChosen] = React.useState(false);
  /** The name of the model that was just added and answered. */
  const [added, setAdded] = React.useState<string | null>(null);
  const profiles = useAiProfiles();
  const adding = useAddForm(profiles.profiles.length);
  const { close: done } = adding;
  const logRef = React.useRef<ProviderConnectionLog | null>(null);
  if (!logRef.current) logRef.current = new ProviderConnectionLog();
  const [logEntries, setLogEntries] = React.useState<ConnectionLogEntry[]>([]);

  const refreshLog = React.useCallback(() => {
    setLogEntries(logRef.current!.list());
  }, []);

  /**
   * Asks the server once. `saved` names the stored profile this is a test of, so its outcome is kept with it;
   * "new" also makes the profile the chosen one, but only when the server answered as it should.
   */
  const detect = React.useCallback(async (nextProfile: LocalModelProfile, nextApi: AiProfileApi = "layouthero", apiKey?: string, saved?: "new" | "known") => {
    setStatus("loading");
    setError(null);
    setErrorDetail(null);
    setCorsHint(false);
    setAgain(null);
    setNotChosen(false);
    setAdded(null);
    const failed = (failure: AiConnectionFailure) => {
      setError(aiConnectionText(t, failure, nextProfile.endpoint));
      setErrorDetail(failure.detail);
      setAgain(() => () => void detect(nextProfile, nextApi, apiKey, saved));
      setStatus("error");
      if (!saved) return;
      recordAiProfileTest(nextProfile.id, { at: new Date().toISOString(), ok: false, reason: failure.reason, ...(failure.status ? { status: failure.status } : {}) });
      setNotChosen(getAiProfilesSnapshot().activeId !== nextProfile.id);
    };
    let abilities: AiModelAbilities | null = null;
    try {
      // SE06/SE11: the probe sends no document data, only (optionally) the key, to the profile's own endpoint.
      const savedRef = apiKey ? getAiProfilesSnapshot().profiles.find((entry) => entry.id === nextProfile.id)?.keyRef : undefined;
      const outbound = authorizeOutbound(
        { kind: "ai", id: nextProfile.id, endpoint: nextProfile.endpoint, ...(savedRef ? { keyRef: savedRef } : {}) },
        apiKey ? ["none", "credentials"] : ["none"],
      );
      if (!outbound.ok) {
        failed({ reason: "outbound_blocked", detail: `${outbound.code}: ${outbound.reason}` });
        return;
      }
      if (nextApi === "openai-chat") {
        // GET /v1/models: the list fills the model picker. No capability panel for this API.
        setModels(await probeOpenAiModels(nextProfile, { log: logRef.current!, ...(apiKey ? { apiKey } : {}) }));
      } else {
        abilities = modelAbilities(await detectLocalModelCapabilities(nextProfile, { log: logRef.current! }), nextProfile.model);
      }
      if (saved) recordAiProfileTest(nextProfile.id, { at: new Date().toISOString(), ok: true, ...(abilities ? { abilities } : {}) }, { choose: saved === "new" });
      if (saved === "new") {
        // The model is in the list now; the form is ready for another one.
        setAdded(nextProfile.name);
        setInCard(nextProfile.id);
        setName("");
        setEndpoint("");
        setModel("");
        setAllowText("");
        setPreset("custom");
        setModels(null);
        done();
      }
      setStatus("ready");
    } catch (cause) {
      const failure = aiConnectionFailure(cause, nextApi, Boolean(apiKey));
      failed(failure);
      // A network error from a server that may be running is most often the browser blocking it (CORS).
      setCorsHint(nextApi === "openai-chat" && failure.reason === "unreachable");
    } finally {
      refreshLog();
    }
  }, [done, refreshLog, t]);

  /** The connection test of a stored profile, with its key from the vault. */
  const testSaved = async (entry: SavedAiProfile) => {
    setAdded(null);
    setModels(null);
    setNeedUnlock(false);
    const nextProfile = toLocalModelProfile(entry);
    setInCard(entry.id);
    const resolved = await resolveServiceSecret({ kind: "ai", id: entry.id, endpoint: entry.endpoint, ...(entry.keyRef ? { keyRef: entry.keyRef } : {}) });
    if (resolved.ok) return detect(nextProfile, profileApi(entry), resolved.key, "known");
    // Nothing was sent, so this is no test of the connection: the state of the profile stays.
    setStatus("error");
    setCorsHint(false);
    setNotChosen(false);
    setError(resolved.kind === "secret_denied" ? t("ai.fail.outbound_blocked") : t(`ai.fail.${resolved.kind}`));
    setErrorDetail(resolved.kind === "secret_denied" ? resolved.reason : null);
    setAgain(() => () => void testSaved(entry));
    setNeedUnlock(resolved.kind === "vault_locked");
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setAdded(null);
    setInCard(null);
    setErrorDetail(null);
    setAgain(null);
    setNotChosen(false);
    setNeedUnlock(false);
    const allowed = allowText
      .split(/[,\s]+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    // D56: the same SSRF policy as before (loopback + explicit allowlist), then persist.
    const draft = validateAiProfileDraft({ name, endpoint, model, allowlist: allowed, api });
    if (!draft.ok) {
      setStatus("error");
      setError(
        draft.error.code === "MODEL_REQUIRED"
          ? t("review.local.modelRequired")
          : draft.error.code === "ENDPOINT_INVALID"
            ? t("review.local.invalidProfile")
            : draft.error.code === "ENDPOINT_NOT_LOOPBACK" || draft.error.code === "ENDPOINT_NOT_ALLOWED"
              ? t("review.local.endpointNotAllowed")
              : draft.error.message,
      );
      // The policy code (e.g. LOCAL_ENDPOINT_NOT_LOOPBACK) stays available behind the technical-details disclosure.
      setErrorDetail(
        draft.error.code === "ENDPOINT_NOT_LOOPBACK" || draft.error.code === "ENDPOINT_NOT_ALLOWED" ? draft.error.message : null,
      );
      return;
    }
    const existingRef = getAiProfilesSnapshot().profiles.find((entry) => entry.id === draft.profile.id)?.keyRef;
    const finish = (keyRef: string | undefined, probeKey: string | undefined) => {
      const toSave = { ...draft.profile, ...(api === "openai-chat" && keyRef ? { keyRef } : {}) };
      if (!(api === "openai-chat" && keyRef)) delete toSave.keyRef;
      // Saved now, chosen only when the test below succeeds.
      const saved = saveAiProfile(toSave, { choose: false });
      if (!saved.ok) {
        setStatus("error");
        setError(t("review.local.tooMany"));
        return;
      }
      void detect(toLocalModelProfile(toSave), api, probeKey, "new");
    };
    const typed = api === "openai-chat" ? keyInput.trim() : "";
    if (!typed) {
      // No new key typed: keep the stored reference. The probe may use the key if the vault is already unlocked.
      if (api === "openai-chat" && existingRef) {
        void resolveServiceSecret({ kind: "ai", id: draft.profile.id, endpoint: draft.profile.endpoint, keyRef: existingRef }).then((resolved) => finish(existingRef, resolved.ok ? resolved.key : undefined));
        return;
      }
      finish(undefined, undefined);
      return;
    }
    // A typed key is stored in the encrypted vault; with the vault locked or absent nothing is saved in plaintext.
    const vault = getSecretVault();
    if (vault.getState() !== "unlocked") {
      setStatus("error");
      setError(t("vault.prompt.lead"));
      setNeedUnlock(true);
      return;
    }
    void (async () => {
      try {
        let keyRef = existingRef;
        if (keyRef && (await vault.has(keyRef))) await vault.replace(keyRef, typed);
        else keyRef = await vault.add(t("review.local.keyName", { name: draft.profile.name }), typed);
        setKeyInput("");
        finish(keyRef, typed);
      } catch (cause) {
        setStatus("error");
        setError(vaultErrorText(t, cause));
      }
    })();
  };

  const fetchModels = () => {
    setErrorDetail(null);
    setAgain(null);
    setNotChosen(false);
    setInCard(null);
    setModels(null);
    // Same SSRF policy as saving; the model name is only a placeholder for the check.
    const draft = validateAiProfileDraft({ name, endpoint, model: model || "probe", api });
    if (!draft.ok) {
      setStatus("error");
      setCorsHint(false);
      setError(
        draft.error.code === "ENDPOINT_INVALID" ? t("review.local.invalidProfile")
        : draft.error.code === "MODEL_REQUIRED" ? t("review.local.modelRequired")
        : `${t("review.local.endpointNotAllowed")} (${draft.error.message.split(":")[0]})`,
      );
      return;
    }
    const existingRef = getAiProfilesSnapshot().profiles.find((entry) => entry.id === draft.profile.id)?.keyRef;
    const typed = api === "openai-chat" ? keyInput.trim() : "";
    void (async () => {
      const resolved = typed ? { ok: true as const, key: typed } : await resolveServiceSecret({ kind: "ai", id: draft.profile.id, endpoint: draft.profile.endpoint, ...(api === "openai-chat" && existingRef ? { keyRef: existingRef } : {}) });
      void detect(toLocalModelProfile(draft.profile), api, resolved.ok ? resolved.key : undefined);
    })();
  };

  // One place at a time: the card of the profile it is about, or the form that was just sent.
  const outcome = (
    <>
      {added ? <p role="status" data-testid="model-added" className="lh-inspector-status lh-inspector-status--done lh-connection-added">{t("conn.model.added", { name: added })}</p> : null}
      {needUnlock && <VaultUnlockPrompt onUnlocked={() => setNeedUnlock(false)} />}
      {status === "loading" && (
        <p role="status" data-testid="local-model-loading" className="lh-inspector-status">
          {t("review.local.detecting")}
        </p>
      )}
      {error && (
        <div role="alert" data-testid="local-model-error" className="lh-inspector-status lh-inspector-status--error">
          {error}
          {notChosen ? <p data-testid="local-not-chosen">{t("ai.conn.notChosen")}</p> : null}
          {again ? (
            <Button variant="ghost" size="compact" onClick={again}>
              {t("ai.conn.again")}
            </Button>
          ) : null}
          {errorDetail ? <TechnicalDetails text={errorDetail} /> : null}
        </div>
      )}
      {corsHint && (
        <p role="note" data-testid="local-cors-hint" className="lh-inspector-hint">
          {t("review.local.corsHint", { origin: typeof window === "undefined" ? "" : window.location.origin })}
        </p>
      )}
      {models && (
        <p data-testid="local-models" className="lh-inspector-hint">
          {models.length > 0
            ? t("review.local.modelsFound", { count: models.length, names: models.join(", ") })
            : t("review.local.modelsNone")}
        </p>
      )}
    </>
  );

  return (
    <article className="lh-setting-card" aria-labelledby="local-model-heading" data-testid="local-model">
      <h2 id="local-model-heading">{t("review.local.title")}</h2>
      <p className="lh-setting-lead">
        {t("review.local.body")}
      </p>
      {profiles.profiles.length > 0 ? <AddFormHead add={adding} title={t("ai.profilesTitle", { count: profiles.profiles.length })} label={t("conn.model.add")} /> : null}
      <AddForm add={adding} title={t("conn.model.add")} testId="add-model">
        <form className="lh-local-form lh-form-grid" onSubmit={submit}>
          <div className={clsx("lh-inspector-field", api === "layouthero" && "lh-inspector-field--wide")}>
            <label htmlFor="local-api">{t("review.local.api")}</label>
            <select
              id="local-api"
              className="lh-inspector-input"
              value={api}
              onChange={(event) => {
                setApi(event.currentTarget.value === "openai-chat" ? "openai-chat" : "layouthero");
                setModels(null);
                setCorsHint(false);
              }}
            >
              <option value="layouthero">{t("review.local.api.layouthero")}</option>
              <option value="openai-chat">{t("review.local.api.openai")}</option>
            </select>
          </div>
          {api === "openai-chat" && (
            <div className="lh-inspector-field">
              <label htmlFor="local-preset">{t("review.local.preset")}</label>
              <select
                id="local-preset"
                className="lh-inspector-input"
                value={preset}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setPreset(next);
                  setModels(null);
                  const found = OPENAI_ENDPOINT_PRESETS.find((entry) => entry.id === next);
                  if (found) setEndpoint(found.endpoint);
                }}
              >
                {OPENAI_ENDPOINT_PRESETS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
                <option value="custom">{t("review.local.preset.custom")}</option>
              </select>
            </div>
          )}
          <div className="lh-inspector-field">
            <label htmlFor="local-name">{t("review.local.profileName")}</label>
            <input
              id="local-name"
              className="lh-inspector-input"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              placeholder={t("review.local.profileNamePlaceholder")}
            />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor="local-endpoint">{t("review.local.endpoint")}</label>
            <input
              id="local-endpoint"
              className="lh-inspector-input"
              value={endpoint}
              onChange={(event) => {
                setEndpoint(event.currentTarget.value);
                setPreset("custom");
                setModels(null);
              }}
              placeholder={t("review.local.endpointPlaceholder")}
            />
          </div>
          {api === "openai-chat" && (
            <div className="lh-inspector-field">
              <label htmlFor="local-api-key">{t("review.local.apiKey")}</label>
              <input
                id="local-api-key"
                className="lh-inspector-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={keyInput}
                aria-describedby="local-api-key-hint"
                onChange={(event) => setKeyInput(event.currentTarget.value)}
              />
              <p id="local-api-key-hint" className="lh-inspector-hint">
                {t("review.local.apiKeyHint")}
              </p>
            </div>
          )}
          {api === "openai-chat" && (
            <div className="lh-inspector-field lh-inspector-field--action">
              <Button type="button" variant="ghost" size="comfortable" disabled={status === "loading"} onClick={fetchModels}>
                {t("review.local.fetchModels")}
              </Button>
            </div>
          )}
          {api === "openai-chat" && models && models.length > 0 && (
            <div className="lh-inspector-field">
              <label htmlFor="local-model-list">{t("review.local.modelList")}</label>
              <select
                id="local-model-list"
                className="lh-inspector-input"
                data-testid="local-model-list"
                value={models.includes(model) ? model : ""}
                onChange={(event) => setModel(event.currentTarget.value)}
              >
                <option value="">{t("review.local.modelListPick")}</option>
                {models.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="lh-inspector-field">
            <label htmlFor="local-model-name">{t("review.local.model")}</label>
            <input
              id="local-model-name"
              className="lh-inspector-input"
              value={model}
              onChange={(event) => setModel(event.currentTarget.value)}
              placeholder={t("review.local.modelPlaceholder")}
            />
          </div>
          <div className={clsx("lh-inspector-field", api === "openai-chat" && models && models.length > 0 && "lh-inspector-field--wide")}>
            <label htmlFor="local-allowlist">{t("review.local.allowlist")}</label>
            <input
              id="local-allowlist"
              className="lh-inspector-input"
              value={allowText}
              onChange={(event) => setAllowText(event.currentTarget.value)}
              placeholder={t("review.local.allowlistPlaceholder")}
            />
          </div>
          <Button type="submit" variant="primary" size="comfortable" disabled={status === "loading"}>
            {t("review.local.add")}
          </Button>
        </form>
      </AddForm>
      {inCard ? null : outcome}
      {profiles.profiles.length > 0 ? (
      <section aria-label={t("ai.profilesTitle", { count: profiles.profiles.length })} data-testid="saved-ai-profiles">
          <ul className="lh-pending-list">
            {profiles.profiles.map((entry) => (
              <li key={entry.id} data-testid={`saved-ai-profile-${entry.id}`} className="lh-profile-row" data-active={profiles.activeId === entry.id ? "true" : undefined}>
                <div className="lh-model-what">
                <div className="lh-mcp-head">
                  <strong>{entry.name}</strong>
                  {profileApi(entry) === "openai-chat" ? <span className="lh-tag">{t("review.local.openaiBadge")}</span> : null}
                  {entry.keyRef ? <span className="lh-tag" data-testid="profile-key-tag">{t("review.local.apiKeyStored")}</span> : null}
                  {profiles.activeId === entry.id ? <DotState tone="chosen">{t("ai.profileActive")}</DotState> : null}
                  <AiConnectionTag profile={entry} />
                </div>
                {/* A model called as its profile is not named twice. */}
                <span className="lh-profile-meta">{entry.model.toLowerCase() === entry.name.trim().toLowerCase() ? null : `${entry.model} · `}{entry.endpoint}</span>
                {inCard === entry.id && (added || error) ? null : <AiConnectionState profile={entry} testId={`profile-connection-${entry.id}`} tag={false} said />}
                <div className="lh-mcp-actions">
                  <Button variant="ghost" size="compact" disabled={status === "loading"} onClick={() => void testSaved(entry)}>
                    {t("ai.conn.test")}{" "}<span className="lh-sr-only">{entry.name}</span>
                  </Button>
                  {profiles.activeId === entry.id ? null : (
                    <Button variant="ghost" size="compact" onClick={() => setActiveAiProfile(entry.id)}>
                      {t("ai.profileUse")}{" "}<span className="lh-sr-only">{entry.name}</span>
                    </Button>
                  )}
                  <Button variant="danger" size="compact" onClick={() => removeAiProfile(entry.id)}>
                    {t("ai.profileRemove")}{" "}<span className="lh-sr-only">{entry.name}</span>
                  </Button>
                </div>
                {inCard === entry.id ? outcome : null}
                </div>
                <ModelAbilities profile={entry} />
                <AiModelSettingsEditor profile={entry} />
              </li>
            ))}
          </ul>
      </section>
      ) : null}
      <details className="lh-local-section lh-connection-fold" data-testid="connection-log-section">
        <summary>{t("review.log.title")}</summary>
        <Button
          variant="ghost"
          size="compact"
          disabled={logEntries.length === 0}
          onClick={() => {
            logRef.current!.clear();
            refreshLog();
          }}
        >
          {t("review.log.clear")}
        </Button>
        {logEntries.length === 0 ? (
          <p data-testid="connection-log-empty" className="lh-hint">
            {t("review.log.empty")}
          </p>
        ) : (
          <ol data-testid="connection-log" className="lh-connection-log">
            {logEntries.map((entry) => (
              <li key={entry.seq} data-testid={`log-entry-${entry.seq}`} data-outcome={entry.outcome}>
                <code>#{entry.seq}</code> {entry.action} · {entry.outcome} · {entry.kind} ·{" "}
                {entry.endpoint} · {entry.duration_ms} ms
                {entry.reason ? ` · ${entry.reason}` : ""}
              </li>
            ))}
          </ol>
        )}
      </details>
      {footer}
    </article>
  );
}

/** "good" works now, "bad" failed at its last check, "none" is not set up; anything else is only said in words. */
type Tone = "good" | "bad" | "none" | "plain";
interface Connection { id: string; icon: typeof Cpu; name: string; state: string; tone: Tone; panel: React.ReactElement }

function useConnections(): Connection[] {
  const { t } = useI18n();
  const ai = useAiProfiles();
  const active = ai.profiles.find((entry) => entry.id === ai.activeId);
  const link = active ? profileConnection(ai, active.id) : null;
  const { servers } = useMcpServers();
  const on = servers.filter((server) => server.enabled);
  const broken = on.filter((server) => server.lastTest && !server.lastTest.ok).length;
  const { state: vault, ready, unavailable } = useSecretVault();
  const remembered = useAiMemoryProjects().length;
  return [
    {
      id: "model", icon: Cpu, name: t("conn.model.name"),
      // What a model in the cloud would be is said at the foot of the card of the model, not beside it.
      panel: (
        <LocalModelConnections
          footer={
            <article className="lh-connection-later" aria-labelledby="connection-cloud">
              <h2 id="connection-cloud">{t("review.conn.cloud.title")}</h2>
              <p>{t("review.conn.cloud.reason")}</p>
            </article>
          }
        />
      ),
      state: active ? `${t(`ai.conn.tag.${link!}`)}: ${active.name}` : ai.profiles.length > 0 ? t("conn.model.notChosen", { count: ai.profiles.length }) : t("conn.model.none"),
      tone: link === "connected" ? "good" : link === "failed" ? "bad" : active ? "plain" : "none",
    },
    {
      id: "mcp", icon: Blocks, name: t("conn.mcp.name"), panel: <McpServersCard />,
      state: servers.length === 0 ? t("conn.mcp.none") : [t("conn.mcp.enabled", { on: on.length, all: servers.length }), broken > 0 ? t("conn.mcp.broken", { count: broken }) : ""].filter(Boolean).join(" · "),
      tone: broken > 0 ? "bad" : servers.length === 0 ? "none" : on.length > 0 && on.every((server) => server.lastTest?.ok) ? "good" : "plain",
    },
    { id: "agents", icon: Bot, name: t("conn.agents.name"), panel: <McpApprovalsCard />, state: t("conn.agents.state"), tone: "plain" },
    {
      id: "keys", icon: KeyRound, name: t("conn.keys.name"), panel: <SecretVaultCard />,
      state: unavailable ? t("review.conn.unavailable") : ready ? t(`vault.state.${vault}` as const) : "…",
      tone: unavailable ? "bad" : vault === "unlocked" ? "good" : vault === "absent" ? "none" : "plain",
    },
    {
      id: "memory", icon: History, name: t("conn.memory.name"), panel: <AiMemoryCard />,
      state: remembered > 0 ? t("conn.memory.some", { count: remembered }) : t("conn.memory.none"),
      tone: remembered > 0 ? "plain" : "none",
    },
  ];
}

function ConnectionsPage({ hash }: { hash: string }) {
  const { t } = useI18n();
  const connections = useConnections();
  const [chosen, setChosen] = React.useState(hash.slice(1));
  React.useEffect(() => setChosen(hash.slice(1)), [hash]);
  // An unknown or missing part of the address opens the first one.
  const open = connections.some((entry) => entry.id === chosen) ? chosen : connections[0]!.id;
  return (
    <div className="lh-route lh-settings">
      <div className="lh-projects-hero">
        <div className="lh-projects-hero-text">
          <h1>{t("review.conn.title")}</h1>
          <p>{t("review.conn.subtitle")}</p>
        </div>
        <SettingsNav />
      </div>
      <div className="lh-connections">
        <nav aria-label={t("conn.list")}>
          <ul className="lh-connection-list">
            {connections.map(({ id, icon: Icon, name, state, tone }) => (
              <li key={id}>
                <a href={`#${id}`} className="lh-connection-entry" aria-current={id === open ? "true" : undefined} data-testid={`connection-entry-${id}`} data-tone={tone} onClick={() => setChosen(id)}>
                  <Icon size={16} aria-hidden="true" />
                  <span className="lh-connection-name">{name}</span>
                  <span className="lh-connection-state">{state}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {/* Every panel stays in the page: what was typed in one is still there after a look at another. */}
        {connections.map(({ id, panel }) => (
          <div key={id} className="lh-connection-panel" data-testid={`connection-panel-${id}`} hidden={id !== open}>{panel}</div>
        ))}
      </div>
    </div>
  );
}

const RoutedConnections: React.FC = () => <ConnectionsPage hash={useLocation().hash} />;

export const SettingsConnections: React.FC = () => (useInRouterContext() ? <RoutedConnections /> : <ConnectionsPage hash="" />);
