// Settings → Connections: external MCP servers (M3-08.01/.02). Local settings only; tokens live in the vault.
import * as React from "react";
import { AddForm, AddFormHead, useAddForm } from "../components/AddForm.tsx";
import { DotState } from "../components/DotState.tsx";
import { Button } from "../components/Button.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { formatMoment } from "../i18n/format.ts";
import { VaultUnlockPrompt, vaultErrorText } from "../secrets/VaultUnlockPrompt.tsx";
import { getSecretVault } from "../secrets/vault.ts";
import { KEY_REF_PATTERN } from "../secrets/profileKey.ts";
import {
  MCP_TOOL_PERMISSIONS,
  permissionFor,
  recordMcpTest,
  removeMcpServer,
  saveMcpServer,
  setMcpServerEnabled,
  setMcpToolPermission,
  useMcpServers,
  validateMcpServerDraft,
  type McpToolPermission,
  type McpTransportKind,
  type SavedMcpServer,
} from "./mcpServers.ts";
import { clearMcpDiagnostics, useMcpDiagnostics } from "./mcpDiagnostics.ts";
import { callMcpTool, classifyMcpError, quotedContext, testMcpServer } from "./mcpRuntime.ts";
import type { ValidatedToolResult } from "@layouthero/mcp-client";

type Notice = { kind: "ok" | "error"; text: string; detail?: string } | null;

const ERR_KEYS = new Set([
  "STDIO_BROWSER", "VAULT_LOCKED", "KEY_MISSING", "SERVER_DISABLED", "PERMISSION_DENIED", "CONSENT_DECLINED",
  "UNKNOWN_TOOL", "TOOL_CHANGED", "ARGUMENTS_INVALID", "OUTBOUND_BLOCKED", "REDIRECT_BLOCKED", "TIMEOUT", "NETWORK", "HTTP_STATUS", "SESSION_ENDED", "SESSION_MISSING", "PROTOCOL_VERSION", "RESULT_INVALID", "RESULT_ADDRESS", "TOOL_LIST_INVALID", "ERROR",
]);

function errorKey(code: string | undefined): MessageKey {
  return `mcp.err.${code && ERR_KEYS.has(code) ? code : "ERROR"}` as MessageKey;
}

interface PendingConsent {
  serverId: string;
  tool: string;
  resolve: (ok: boolean) => void;
}

export const McpServersCard: React.FC = () => {
  const { t, locale } = useI18n();
  const { servers } = useMcpServers();
  const diagnostics = useMcpDiagnostics();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [transport, setTransport] = React.useState<McpTransportKind>("http");
  const [url, setUrl] = React.useState("");
  const [allowedHost, setAllowedHost] = React.useState("");
  const [resultHosts, setResultHosts] = React.useState("");
  const [command, setCommand] = React.useState("");
  const [argsText, setArgsText] = React.useState("");
  const [token, setToken] = React.useState("");
  const [needUnlock, setNeedUnlock] = React.useState(false);
  const [formError, setFormError] = React.useState<Notice>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [consent, setConsent] = React.useState<PendingConsent | null>(null);
  const [results, setResults] = React.useState<Record<string, { tool: string; result?: ValidatedToolResult; error?: { text: string; detail: string }; quoted?: string }>>({});
  const nameId = React.useId();
  const adding = useAddForm(servers.length);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setTransport("http");
    setUrl("");
    setAllowedHost("");
    setResultHosts("");
    setCommand("");
    setArgsText("");
    setToken("");
    setNeedUnlock(false);
    setFormError(null);
  };

  const startEdit = (server: SavedMcpServer) => {
    setEditingId(server.id);
    setName(server.name);
    setTransport(server.transport);
    setUrl(server.url ?? "");
    setAllowedHost(server.allowedHost ?? "");
    setResultHosts((server.resultHosts ?? []).join(", "));
    setCommand(server.command ?? "");
    setArgsText((server.args ?? []).map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" "));
    setToken("");
    setNeedUnlock(false);
    setFormError(null);
    adding.show();
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);
    setNeedUnlock(false);
    const existing = servers.find((s) => s.id === editingId);
    const draft = validateMcpServerDraft({
      id: editingId ?? undefined,
      name,
      transport,
      command,
      argsText,
      url,
      allowedHost,
      resultHostsText: resultHosts,
      enabled: existing?.enabled ?? true,
      tokenRef: existing?.tokenRef,
    });
    if (!draft.ok) {
      setFormError({ kind: "error", text: t(`mcp.draft.${draft.code}` as MessageKey), detail: draft.detail });
      return;
    }
    const finish = (tokenRef: string | undefined) => {
      const server = { ...draft.server, ...(transport === "http" && tokenRef ? { tokenRef } : {}) };
      if (!(transport === "http" && tokenRef)) delete server.tokenRef;
      const saved = saveMcpServer(server);
      if (!saved.ok) {
        setFormError({ kind: "error", text: t("mcp.draft.TOO_MANY") });
        return;
      }
      resetForm();
      adding.close();
    };
    const typed = transport === "http" ? token.trim() : "";
    if (!typed) {
      finish(existing?.tokenRef);
      return;
    }
    // A typed token goes into the encrypted vault; with the vault locked or absent nothing is saved in plaintext.
    const vault = getSecretVault();
    if (vault.getState() !== "unlocked") {
      setFormError({ kind: "error", text: t("vault.prompt.lead") });
      setNeedUnlock(true);
      return;
    }
    void (async () => {
      try {
        let ref = existing?.tokenRef;
        if (ref && KEY_REF_PATTERN.test(ref) && (await vault.has(ref))) await vault.replace(ref, typed);
        else ref = await vault.add(`MCP: ${draft.server.name}`, typed);
        setToken("");
        finish(ref);
      } catch (cause) {
        setFormError({ kind: "error", text: vaultErrorText(t, cause) });
      }
    })();
  };

  const runTest = async (server: SavedMcpServer) => {
    setBusy(server.id);
    const outcome = await testMcpServer(server);
    const at = new Date().toISOString();
    if (outcome.ok) recordMcpTest(server.id, { at, ok: true }, outcome.tools);
    else recordMcpTest(server.id, { at, ok: false, code: outcome.error.code, detail: outcome.error.detail });
    setBusy(null);
  };

  const askConsent = (serverId: string, tool: string) =>
    new Promise<boolean>((resolve) => setConsent({ serverId, tool, resolve }));

  const runTool = async (server: SavedMcpServer, tool: string) => {
    setBusy(`${server.id}:${tool}`);
    try {
      const result = await callMcpTool(server, tool, {}, { confirm: (name) => askConsent(server.id, name) });
      setResults((prev) => ({ ...prev, [server.id]: { tool, result, quoted: quotedContext(server, tool, result) } }));
    } catch (cause) {
      const error = classifyMcpError(cause);
      setResults((prev) => ({ ...prev, [server.id]: { tool, error: { text: t(errorKey(error.code), { host: error.address ?? "" }), detail: error.detail } } }));
    } finally {
      setConsent(null);
      setBusy(null);
    }
  };

  const remove = (server: SavedMcpServer) => {
    removeMcpServer(server.id);
    clearMcpDiagnostics(server.id);
    if (editingId === server.id) resetForm();
    const vault = getSecretVault();
    if (server.tokenRef && vault.getState() === "unlocked") void vault.remove(server.tokenRef).catch(() => undefined);
  };

  return (
    <article className="lh-setting-card" aria-labelledby="mcp-servers-heading" data-testid="mcp-servers">
      <div className="lh-setting-card-head">
        <h2 id="mcp-servers-heading">{t("mcp.title")}</h2>
      </div>
      <p>{t("mcp.lead")}</p>

      {servers.length === 0 ? <p className="lh-hint" data-testid="mcp-empty">{t("mcp.empty")}</p> : <AddFormHead add={adding} title={t("mcp.list")} label={t("mcp.form.addTitle")} />}
      <AddForm add={adding} title={editingId ? t("mcp.form.editTitle") : t("mcp.form.addTitle")} testId="add-mcp" onClose={() => { if (editingId) resetForm(); }}>
        <p className="lh-hint" data-testid="mcp-browser-note">{t("mcp.browserNote")}</p>
        <form className="lh-local-form lh-form-grid" onSubmit={submit} data-testid="mcp-form">
          <div className="lh-inspector-field">
            <label htmlFor={nameId}>{t("mcp.form.name")}</label>
            <input id={nameId} className="lh-inspector-input" value={name} autoComplete="off" onChange={(e) => setName(e.currentTarget.value)} />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor={`${nameId}-transport`}>{t("mcp.form.transport")}</label>
            <select id={`${nameId}-transport`} value={transport} onChange={(e) => setTransport(e.currentTarget.value as McpTransportKind)}>
              <option value="http">{t("mcp.transport.http")}</option>
              <option value="stdio">{t("mcp.transport.stdio")}</option>
            </select>
          </div>
          {transport === "http" ? (
            <>
              <div className="lh-inspector-field">
                <label htmlFor={`${nameId}-url`}>{t("mcp.form.url")}</label>
                <input id={`${nameId}-url`} className="lh-inspector-input" value={url} spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.currentTarget.value)} />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${nameId}-host`}>{t("mcp.form.allowedHost")}</label>
                <input id={`${nameId}-host`} className="lh-inspector-input" value={allowedHost} spellCheck={false} autoComplete="off" aria-describedby={`${nameId}-host-hint`} onChange={(e) => setAllowedHost(e.currentTarget.value)} />
                <p id={`${nameId}-host-hint`} className="lh-inspector-hint">{t("mcp.form.allowedHost.hint")}</p>
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${nameId}-result-hosts`}>{t("mcp.form.resultHosts")}</label>
                <input id={`${nameId}-result-hosts`} className="lh-inspector-input" value={resultHosts} spellCheck={false} autoComplete="off" aria-describedby={`${nameId}-result-hosts-hint`} onChange={(e) => setResultHosts(e.currentTarget.value)} />
                <p id={`${nameId}-result-hosts-hint`} className="lh-inspector-hint">{t("mcp.form.resultHosts.hint")}</p>
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${nameId}-token`}>{t("mcp.form.token")}</label>
                <input id={`${nameId}-token`} className="lh-inspector-input" type="password" value={token} autoComplete="off" aria-describedby={`${nameId}-token-hint`} onChange={(e) => setToken(e.currentTarget.value)} />
                <p id={`${nameId}-token-hint`} className="lh-inspector-hint">{t("mcp.form.token.hint")}</p>
              </div>
            </>
          ) : (
            <>
              <div className="lh-inspector-field">
                <label htmlFor={`${nameId}-command`}>{t("mcp.form.command")}</label>
                <input id={`${nameId}-command`} className="lh-inspector-input" value={command} spellCheck={false} autoComplete="off" onChange={(e) => setCommand(e.currentTarget.value)} />
              </div>
              <div className="lh-inspector-field">
                <label htmlFor={`${nameId}-args`}>{t("mcp.form.args")}</label>
                <input id={`${nameId}-args`} className="lh-inspector-input" value={argsText} spellCheck={false} autoComplete="off" onChange={(e) => setArgsText(e.currentTarget.value)} />
              </div>
              <p className="lh-inspector-hint">{t("mcp.form.stdioNote")}</p>
            </>
          )}
          <div className="lh-mcp-actions">
            <Button type="submit" variant="primary" size="comfortable">{editingId ? t("mcp.form.saveEdit") : t("mcp.form.add")}</Button>
            {editingId ? <Button type="button" variant="ghost" size="comfortable" onClick={() => { resetForm(); adding.close(); }}>{t("mcp.form.cancel")}</Button> : null}
          </div>
          {formError ? (
            <div role="alert" data-testid="mcp-form-error">
              <p className="lh-inspector-status lh-inspector-status--error">{formError.text}</p>
              {formError.detail ? <TechnicalDetails text={formError.detail} /> : null}
            </div>
          ) : null}
          {needUnlock ? <VaultUnlockPrompt /> : null}
        </form>
      </AddForm>
      {servers.length === 0 ? null : (
        <ul className="lh-connection-log" aria-label={t("mcp.list")} data-testid="mcp-list">
          {servers.map((server) => {
            const last = server.lastTest;
            const shown = results[server.id];
            const pending = consent && consent.serverId === server.id ? consent : null;
            return (
              <li key={server.id} className="lh-profile-row" data-testid={`mcp-server-${server.id}`} data-enabled={server.enabled ? "true" : "false"}>
                <div className="lh-mcp-head">
                  <strong>{server.name}</strong>
                  <span className="lh-tag">{server.transport === "http" ? t("mcp.transport.http") : t("mcp.transport.stdio")}</span>
                  <DotState tone={server.enabled && last ? (last.ok ? "good" : "bad") : "plain"}>{server.enabled ? t("mcp.status.enabled") : t("mcp.status.disabled")}</DotState>
                </div>
                <div className="lh-hint">{server.transport === "http" ? server.url : [server.command, ...(server.args ?? [])].join(" ")}</div>
                {last && (!last.ok || !server.tools) ? (
                  <p className="lh-hint" data-testid={`mcp-tested-at-${server.id}`}>
                    {t("mcp.testedAt", { at: formatMoment(last.at, locale) })}
                  </p>
                ) : null}
                {!server.enabled ? <p className="lh-hint">{t("mcp.toolsRemoved")}</p> : null}
                {last && (!last.ok || server.tools) ? (
                  last.ok ? (
                    <p role="status" className="lh-hint" data-testid={`mcp-last-ok-${server.id}`}>
                      {t("mcp.lastOk", { at: formatMoment(last.at, locale), count: server.tools?.length ?? 0 })}
                    </p>
                  ) : (
                    <div role="alert" data-testid={`mcp-last-error-${server.id}`}>
                      <p className="lh-inspector-status lh-inspector-status--error">{t("mcp.lastError", { reason: t(errorKey(last.code)) })}</p>
                      {last.detail ? <TechnicalDetails text={`${last.code ?? ""} ${last.detail}`.trim()} /> : null}
                    </div>
                  )
                ) : null}
                <div className="lh-mcp-actions">
                  <Button variant="ghost" size="compact" disabled={busy === server.id} onClick={() => void runTest(server)}>
                    {t("mcp.test")}
                    <span className="lh-sr-only"> {server.name}</span>
                  </Button>
                  <Button variant="ghost" size="compact" onClick={() => setMcpServerEnabled(server.id, !server.enabled)}>
                    {server.enabled ? t("mcp.disable") : t("mcp.enable")}
                    <span className="lh-sr-only"> {server.name}</span>
                  </Button>
                  <Button variant="ghost" size="compact" onClick={() => startEdit(server)}>
                    {t("mcp.edit")}
                    <span className="lh-sr-only"> {server.name}</span>
                  </Button>
                  <Button variant="danger" size="compact" onClick={() => remove(server)}>
                    {t("mcp.remove")}
                    <span className="lh-sr-only"> {server.name}</span>
                  </Button>
                </div>
                {server.tools && server.tools.length > 0 ? (
                  <ul className="lh-connection-log" aria-label={t("mcp.tools", { name: server.name })}>
                    {server.tools.map((tool) => {
                      const selectId = `mcp-perm-${server.id}-${tool.name}`;
                      return (
                        <li key={tool.name} className="lh-mcp-tool" data-testid={`mcp-tool-${server.id}-${tool.name}`}>
                          <span className="lh-mcp-tool-name">{tool.name}</span>
                          <label htmlFor={selectId} className="lh-sr-only">{t("mcp.tool.permission", { tool: tool.name })}</label>
                          <select
                            id={selectId}
                            value={permissionFor(server, tool.name)}
                            onChange={(event) => setMcpToolPermission(server.id, tool.name, event.currentTarget.value as McpToolPermission)}
                          >
                            {MCP_TOOL_PERMISSIONS.map((p) => (
                              <option key={p} value={p}>{t(`mcp.perm.${p}` as MessageKey)}</option>
                            ))}
                          </select>
                          {tool.noArgs ? (
                            <Button
                              variant="ghost"
                              size="compact"
                              disabled={!server.enabled || busy === `${server.id}:${tool.name}`}
                              onClick={() => void runTool(server, tool.name)}
                            >
                              {t("mcp.tool.try")}
                              <span className="lh-sr-only"> {tool.name}</span>
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
                {pending ? (
                  <div role="alertdialog" aria-label={t("mcp.consent.title")} data-testid="mcp-consent">
                    <p>{t("mcp.consent.body", { tool: pending.tool, name: server.name })}</p>
                    <div className="lh-mcp-actions">
                      <Button variant="primary" size="compact" onClick={() => { pending.resolve(true); setConsent(null); }}>{t("mcp.consent.allow")}</Button>
                      <Button variant="ghost" size="compact" onClick={() => { pending.resolve(false); setConsent(null); }}>{t("mcp.consent.decline")}</Button>
                    </div>
                  </div>
                ) : null}
                {shown?.error ? (
                  <div role="alert" data-testid="mcp-result-error">
                    <p className="lh-inspector-status lh-inspector-status--error">{shown.error.text}</p>
                    {shown.error.detail ? <TechnicalDetails text={shown.error.detail} /> : null}
                  </div>
                ) : null}
                {shown?.result ? (
                  <section aria-label={t("mcp.result.title", { tool: shown.tool })} data-testid="mcp-result">
                    <p className="lh-hint">{t("mcp.result.untrusted")}</p>
                    {shown.result.text.some((part) => part.htmlLike) ? <p role="status" className="lh-hint">{t("mcp.result.warn.html")}</p> : null}
                    {shown.result.text.some((part) => part.instructionLike) ? <p role="status" className="lh-hint">{t("mcp.result.warn.instruction")}</p> : null}
                    {shown.result.stripped.length > 0 ? <p className="lh-hint">{t("mcp.result.stripped", { kinds: shown.result.stripped.join(", ") })}</p> : null}
                    {/* Text node only: never innerHTML, never a link, never evaluated. */}
                    <pre className="lh-mcp-result" data-testid="mcp-result-text">{shown.result.text.map((part) => part.text).join("\n")}</pre>
                  </section>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {diagnostics.length > 0 ? (
        <details data-testid="mcp-diagnostics">
          <summary>{t("mcp.diagnostics.title", { count: diagnostics.length })}</summary>
          <p className="lh-hint">{t("mcp.diagnostics.lead")}</p>
          <ul className="lh-connection-log" aria-label={t("mcp.diagnostics.list")}>
            {[...diagnostics].reverse().map((entry, index) => (
              <li key={`${entry.at}-${index}`}>
                {formatMoment(entry.at, locale)} · {servers.find((s) => s.id === entry.server)?.name ?? entry.server}
                {entry.tool ? ` · ${entry.tool}` : ""} · <code>{`${entry.code} ${entry.detail}`.trim()}</code>
              </li>
            ))}
          </ul>
          <Button variant="ghost" size="compact" onClick={() => clearMcpDiagnostics()}>{t("mcp.diagnostics.clear")}</Button>
        </details>
      ) : null}
    </article>
  );
};
