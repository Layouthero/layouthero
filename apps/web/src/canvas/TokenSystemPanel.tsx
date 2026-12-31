import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { hexCode, TokenSwatches } from "./TokenRow.tsx";
import { FileField } from "../components/FileField.tsx";
import { exportTokenFiles } from "@layouthero/export";
import { writeZip } from "../export/zip.ts";
import { downloadFile } from "../support/downloadText.ts";
import { exportDiagnosticText } from "../i18n/exportMessages.ts";
import { InspectorHelpButton } from "./InspectorHelp.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { numberDraft } from "../components/LocaleNumberInput.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import {
  TOKEN_TIERS,
  exportTokenExchangePackage,
  importDtcgModeFiles,
  importTokensStudio,
  type DtcgImportResult,
  explainTokenResolution,
  importTokenExchangePackage,
  importTokensFromDtcg,
  parseColorValue,
  planTokenMerge,
  styleFamilyName,
  tokenTypeGraph,
  type ArtworkTheme,
  type Document,
  type Token,
  type TokenCollection,
  type TokenMergeResolution,
  type TokenModes,
  type TypedTokenValue,
} from "@layouthero/core";
import { storedTokenUsage, updateTokenCommand, type TokenCommandResult } from "./tokenCommand.ts";
import { useI18n, type Locale, type MessageKey } from "../i18n/index.ts";

export interface TokenSystemPanelProps {
  document: Document;
  panelId: string;
  labelledById: string;
  /** Validates + previews + applies one batch (one undoable revision). Returns true when applied. */
  run: (built: TokenCommandResult, successMessage?: string) => boolean;
  report: (message: string, isError: boolean) => void;
}

const THEMES: readonly ArtworkTheme[] = ["light", "dark"];

function formatTyped(value: TypedTokenValue, locale: Locale, t: (key: MessageKey) => string): string {
  const number = (amount: number) => formatLocaleNumber(amount, locale);
  switch (value.kind) {
    case "color":
      return hexCode(value.value);
    case "spacing":
    case "radius":
      return `${number(value.value)}px`;
    case "typography":
      return `${styleFamilyName(value.value.font_family)} ${number(value.value.font_size)}/${number(value.value.line_height)} · ${value.value.font_weight}`;
    case "number":
      return formatLocaleNumber(value.value, locale);
    case "text":
      return value.value;
    case "boolean":
      return t(value.value ? "tokens.value.on" : "tokens.value.off");
    case "shadow":
      // Right, down, blur and spread of each.
      return value.value.map((shadow) => `${number(shadow.offset_x)} ${number(shadow.offset_y)} ${number(shadow.blur)} ${number(shadow.spread)}px`).join(", ") || "—";
    case "font_family":
      return value.value;
    case "font_weight":
      return String(value.value);
    case "text_case":
      return t(`textStyle.case.${value.value}`);
  }
}

/**
 * DS01-DS04 governance of the token system: tiers + type graph, per-mode resolution with a mode-only
 * edit, and token exchange packages with a reviewed merge. Every mutation goes through `run`
 * (the validated command API), so each is one undoable revision.
 */
export const TokenSystemPanel: React.FC<TokenSystemPanelProps> = ({
  document,
  panelId,
  labelledById,
  run,
  report,
}) => {
  const [inspectId, setInspectId] = React.useState<string>("");
  const inspected = document.tokens.find((tok) => tok.id.value === inspectId) ?? null;

  return (
    <div
      id={panelId}
      className="lh-library-section"
      role="region"
      aria-labelledby={labelledById}
      data-testid="token-system"
    >
      <TokenGraph document={document} onInspect={setInspectId} inspectedId={inspectId} />
      <TokenResolution
        document={document}
        inspected={inspected}
        onInspect={setInspectId}
        run={run}
      />
      <TokenExchange document={document} run={run} report={report} />
    </div>
  );
};

/* ------------------------------------------------------------------ DS01: tiers + type graph */

const TokenGraph: React.FC<{
  document: Document;
  inspectedId: string;
  onInspect: (id: string) => void;
}> = ({ document, inspectedId, onInspect }) => {
  const { t } = useI18n();
  const graph = React.useMemo(() => tokenTypeGraph(document.tokens), [document.tokens]);
  const nameOf = (id: string) => document.tokens.find((tok) => tok.id.value === id)?.name ?? id;
  const tierName = (tier: (typeof TOKEN_TIERS)[number] | "unclassified") =>
    tier === "unclassified" ? t("library.tier.unclassified") : t(`library.tier.${tier}` as MessageKey);
  const inTier = (tier: string) => graph.nodes.filter((node) => node.tier === tier);
  const groups = [...TOKEN_TIERS, "unclassified" as const].filter((tier) => inTier(tier).length > 0);
  const empty = TOKEN_TIERS.filter((tier) => inTier(tier).length === 0);
  const [helped, setHelped] = React.useState(false);
  return (
    <section className="lh-library-form" data-testid="token-graph" aria-labelledby="token-graph-title">
      <div className="lh-library-titled">
        <span id="token-graph-title" className="lh-inspector-group-label">
          {t("tokens.graph.title")}
        </span>
        <InspectorHelpButton title={t("tokens.graph.title")} shown={helped} onToggle={() => setHelped((shown) => !shown)} />
      </div>
      {helped ? <p className="lh-inspector-hint">{t("tokens.graph.hint")}</p> : null}
      {helped && document.tokens.length > 0 && empty.length > 0 ? (
        <p className="lh-inspector-hint">{t("tokens.graph.tierEmpty", { tiers: empty.map(tierName).join(", ") })}</p>
      ) : null}
      {document.tokens.length === 0 ? (
        <p className="lh-inspector-hint">{t("tokens.graph.empty")}</p>
      ) : (
        groups.map((tier) => {
          const nodes = inTier(tier);
          const heading = tier === "unclassified" ? t("tokens.graph.plain", { count: nodes.length }) : t("tokens.graph.tierCount", { tier: tierName(tier), count: nodes.length });
          const list = (
                <ul className="lh-library-list">
                  {nodes.map((node) => {
                    const targets = [
                      ...(node.alias_target ? [nameOf(node.alias_target.value)] : []),
                      ...(["light", "dark"] as const).flatMap((theme) => {
                        const target = node.mode_alias_targets[theme];
                        return target ? [`${theme}: ${nameOf(target.value)}`] : [];
                      }),
                    ];
                    const token = document.tokens.find((tok) => tok.id.value === node.id.value);
                    return (
                      <li key={node.id.value} className="lh-library-token-item">
                        <button
                          type="button"
                          className={`lh-library-row ${inspectedId === node.id.value ? "lh-library-row--active" : ""}`}
                          data-testid="token-graph-node"
                          data-token={node.name}
                          title={node.name}
                          onClick={() => onInspect(node.id.value)}
                        >
                          {token?.kind.kind === "color" ? <TokenSwatches tokens={document.tokens} token={token} /> : null}
                          <span className="lh-library-name">{node.name}</span>
                          <span className="lh-library-meta">
                            {t(`library.kind.${node.kind}`)}
                            {targets.length > 0 ? ` → ${targets.join(", ")}` : ""}
                            {node.aliased_by.length > 0
                              ? ` · ${t("tokens.graph.usedBy", { count: node.aliased_by.length })}`
                              : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
          );
          // Tokens that take nothing from others are only a second list of the library: it waits closed.
          if (tier === "unclassified" && nodes.every((node) => !node.alias_target && !node.mode_alias_targets.light && !node.mode_alias_targets.dark && node.aliased_by.length === 0)) {
            return (
              <details key={tier} className="lh-library-plain" data-testid={`token-graph-tier-${tier}`}>
                <summary className="lh-inspector-group-label">{heading}</summary>
                {list}
              </details>
            );
          }
          return (
            <div key={tier} data-testid={`token-graph-tier-${tier}`}>
              <h4 className="lh-inspector-group-label">{heading}</h4>
              {list}
            </div>
          );
        })
      )}
      {document.tokens.length > 0 && !inspectedId ? <p className="lh-inspector-hint">{t("tokens.graph.short")}</p> : null}
    </section>
  );
};

/* ------------------------------------------------------------------ DS02: resolution + mode-only edit */

function modeEntryOf(token: Token, theme: ArtworkTheme): unknown {
  return token.modes?.[theme];
}

const TokenResolution: React.FC<{
  document: Document;
  inspected: Token | null;
  onInspect: (id: string) => void;
  run: TokenSystemPanelProps["run"];
}> = ({ document, inspected, onInspect, run }) => {
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  const [editTheme, setEditTheme] = React.useState<ArtworkTheme>("dark");
  const editable = inspected && inspected.kind.kind !== "typography" && inspected.kind.kind !== "boolean";

  // The draft starts as what the chosen mode resolves to now.
  const now = React.useMemo(() => {
    const report = inspected ? explainTokenResolution(document.tokens, inspected.id, editTheme) : null;
    const value = report?.ok ? report.value : null;
    if (!value) return "";
    if (value.kind === "color") return hexCode(value.value);
    if (value.kind === "spacing" || value.kind === "radius" || value.kind === "number") return formatLocaleNumber(value.value, locale);
    return value.kind === "text" ? value.value : "";
  }, [document.tokens, inspected, editTheme, locale]);
  const [draft, setDraft] = useStateOf(JSON.stringify([inspected?.id.value, editTheme, now]), now);

  const sourceLabel = (source: "mode" | "explicit_fallback" | "missing") =>
    t(`tokens.resolution.source.${source}` as MessageKey);

  const patchModes = (modes: TokenModes | null, message: string) => {
    if (!inspected) return;
    run(updateTokenCommand({ document, id: inspected.id.value, patch: { modes } }), message);
  };

  const saveMode = () => {
    if (!inspected) return;
    let entry: unknown;
    if (inspected.kind.kind === "color") {
      const parsed = parseColorValue(draft);
      if (!parsed.ok) {
        run({ ok: false, message: t("library.colorLightInvalid") });
        return;
      }
      entry = parsed.value;
    } else if (inspected.kind.kind === "text") {
      entry = draft;
    } else {
      const numeric = numberDraft(draft, locale);
      if (!Number.isFinite(numeric)) {
        run({ ok: false, message: t("number.invalid") });
        return;
      }
      entry = numeric;
    }
    const next: TokenModes = { ...(inspected.modes ?? {}), [editTheme]: entry };
    patchModes(next, t("tokens.resolution.saved", { name: inspected.name, mode: t(`tokens.mode.${editTheme}` as MessageKey) }));
  };

  const clearMode = () => {
    if (!inspected) return;
    const next: TokenModes = { ...(inspected.modes ?? {}) };
    delete next[editTheme];
    patchModes(
      next.light === undefined && next.dark === undefined ? null : next,
      t("tokens.resolution.cleared", { name: inspected.name, mode: t(`tokens.mode.${editTheme}` as MessageKey) }),
    );
  };

  const hasEntry = inspected ? modeEntryOf(inspected, editTheme) !== undefined && modeEntryOf(inspected, editTheme) !== null : false;
  const usage = inspected ? storedTokenUsage(document, inspected.id) : null;

  return (
    <section className="lh-library-form" data-testid="token-resolution" aria-labelledby={`${idPrefix}-title`}>
      <span id={`${idPrefix}-title`} className="lh-inspector-group-label">
        {t("tokens.resolution.title")}
      </span>
      <label htmlFor={`${idPrefix}-token`}>{t("tokens.resolution.pick")}</label>
      <select
        id={`${idPrefix}-token`}
        className="lh-inspector-input"
        value={inspected?.id.value ?? ""}
        onChange={(e) => onInspect(e.currentTarget.value)}
      >
        <option value="">{t("tokens.resolution.none")}</option>
        {document.tokens.map((tok) => (
          <option key={tok.id.value} value={tok.id.value}>
            {tok.name}
          </option>
        ))}
      </select>

      {inspected &&
        THEMES.map((theme) => {
          const result = explainTokenResolution(document.tokens, inspected.id, theme);
          const missing = !result.ok || result.rows.some((row) => row.source === "missing");
          return (
            <table
              key={theme}
              className="lh-token-resolution-table"
              data-testid={`token-resolution-${theme}`}
              data-missing={missing ? "true" : "false"}
              aria-label={t("tokens.resolution.tableAria", { name: inspected.name, mode: t(`tokens.mode.${theme}` as MessageKey) })}
            >
              <caption>
                {t(`tokens.mode.${theme}` as MessageKey)}:{" "}
                <strong data-testid={`token-resolution-value-${theme}`}>
                  {result.ok && result.value ? formatTyped(result.value, locale, t) : t("library.noValue")}
                </strong>
                {result.ok && result.used_fallback ? ` (${t("tokens.resolution.fallbackNote")})` : ""}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{t("tokens.resolution.col.step")}</th>
                  <th scope="col">{t("tokens.resolution.col.source")}</th>
                  <th scope="col">{t("tokens.resolution.col.result")}</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, index) => (
                  <tr key={`${row.id.value}-${index}`}>
                    <th scope="row">{row.name}</th>
                    <td>{sourceLabel(row.source)}</td>
                    <td>
                      {row.action === "alias"
                        ? t("tokens.resolution.alias", {
                            target: document.tokens.find((tok) => tok.id.value === row.target?.value)?.name ?? row.target?.value ?? "?",
                          })
                        : row.action === "value" && row.value
                          ? formatTyped(row.value, locale, t)
                          : t("library.noValue")}
                    </td>
                  </tr>
                ))}
              </tbody>
              {!result.ok && result.error ? (
                <tfoot>
                  <tr>
                    <td colSpan={3} role="status">
                      {t("tokens.resolution.error", { code: result.error.code })}
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          );
        })}

      {inspected && usage && (
        <p className="lh-inspector-hint">
          {t("library.usageCounts", { aliases: usage.aliased_by.length, layers: usage.node_bindings.length })}
        </p>
      )}

      {inspected &&
        (editable ? (
          <div className="lh-library-contrast" data-testid="token-mode-edit">
            <label htmlFor={`${idPrefix}-mode`}>{t("tokens.resolution.editMode")}</label>
            <select
              id={`${idPrefix}-mode`}
              className="lh-inspector-input"
              value={editTheme}
              onChange={(e) => setEditTheme(e.currentTarget.value as ArtworkTheme)}
            >
              <option value="light">{t("tokens.mode.light")}</option>
              <option value="dark">{t("tokens.mode.dark")}</option>
            </select>
            <label htmlFor={`${idPrefix}-draft`}>
              {inspected.kind.kind === "color" ? t("tokens.resolution.valueColor") : t("tokens.resolution.valuePx")}
            </label>
            <input
              id={`${idPrefix}-draft`}
              className="lh-inspector-input"
              value={draft}
              onChange={(e) => setDraft(e.currentTarget.value)}
            />
            <div className="lh-inspector-actions">
              <button type="button" className="lh-inspector-button" onClick={saveMode}>
                {t("tokens.resolution.saveMode", { mode: t(`tokens.mode.${editTheme}` as MessageKey) })}
              </button>
              <button
                type="button"
                className="lh-inspector-button lh-inspector-button--danger"
                disabled={!hasEntry}
                onClick={clearMode}
              >
                {t("tokens.resolution.clearMode", { mode: t(`tokens.mode.${editTheme}` as MessageKey) })}
              </button>
            </div>
          </div>
        ) : (
          <p className="lh-inspector-hint">{t("tokens.resolution.typographyHint")}</p>
        ))}
    </section>
  );
};

/* ------------------------------------------------------------------ DS03 + DS04: exchange + merge */

type UnknownPolicy = "preserve" | "abort";

interface ImportState {
  label: string;
  tokens: Token[];
  collections?: TokenCollection[];
  errors: string[];
  warnings: string[];
}

/** The sets or themes of a Tokens Studio file; null for any other text. */
function studioNames(text: string): string[] | null {
  if (!text.includes("$themes") && !text.includes("$metadata")) return null;
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const themes = Array.isArray(raw["$themes"]) ? (raw["$themes"] as Array<{ name?: unknown }>).map((theme) => theme?.name).filter((name): name is string => typeof name === "string") : [];
    if (themes.length > 0) return themes;
    if (!raw["$themes"] && !(raw["$metadata"] as { tokenSetOrder?: unknown } | undefined)?.tokenSetOrder) return null;
    return Object.keys(raw).filter((key) => !key.startsWith("$"));
  } catch {
    return null;
  }
}

const RESOLUTION_OPTIONS: ReadonlyArray<readonly [TokenMergeResolution | "", MessageKey]> = [
  ["", "tokens.merge.resolution.none"],
  ["keep_base", "tokens.merge.resolution.keep_base"],
  ["replace", "tokens.merge.resolution.replace"],
  ["import_copy", "tokens.merge.resolution.import_copy"],
];

const TokenExchange: React.FC<{
  document: Document;
  run: TokenSystemPanelProps["run"];
  report: TokenSystemPanelProps["report"];
}> = ({ document, run, report }) => {
  const { t, locale } = useI18n();
  const idPrefix = React.useId();
  const [open, setOpen] = React.useState(false);
  const [exported, setExported] = React.useState<ReturnType<typeof exportTokenExchangePackage> | null>(null);
  const [importText, setImportText] = React.useState("");
  const [policy, setPolicy] = React.useState<UnknownPolicy>("preserve");
  const [incoming, setIncoming] = React.useState<ImportState | null>(null);
  const [resolutions, setResolutions] = React.useState<Record<string, TokenMergeResolution>>({});
  /** Several files, each read as one mode of a collection. */
  const [modeFiles, setModeFiles] = React.useState<{ file: string; mode: string; text: string }[]>([]);
  const [collectionName, setCollectionName] = React.useState("");
  /** The set, theme or file whose values are those of the light and of the dark theme. */
  const [themed, setThemed] = React.useState({ light: "", dark: "" });
  const [codeNotes, setCodeNotes] = React.useState<string[]>([]);
  const studio = React.useMemo(() => studioNames(importText), [importText]);
  const themeChoices = modeFiles.length > 0 ? modeFiles.map((file) => file.mode) : (studio ?? []);

  const exportJson = React.useMemo(
    () => (exported ? JSON.stringify(exported.package, null, 2) : ""),
    [exported],
  );

  const show = (result: DtcgImportResult, label: string) => {
    setResolutions({});
    setIncoming({
      label,
      tokens: result.tokens,
      collections: result.collections,
      errors: result.errors.map((e) => `[${e.code}] ${e.message}`),
      warnings: result.warnings.map((w) => `[${w.code}] ${w.message}`),
    });
  };

  const prepare = () => {
    // A theme is named only among what is read.
    const named = {
      ...(themeChoices.includes(themed.light) ? { light: themed.light } : {}),
      ...(themeChoices.includes(themed.dark) ? { dark: themed.dark } : {}),
    };
    if (modeFiles.length > 0) {
      const collection = collectionName.trim() || t("tokens.exchange.defaultCollection");
      show(importDtcgModeFiles(modeFiles.map(({ mode, text }) => ({ mode: mode.trim(), text })), { collection, ...named }), collection);
      return;
    }
    if (studio) {
      show(importTokensStudio(importText, named), t("tokens.exchange.defaultLabel"));
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(importText);
    } catch {
      setIncoming({ label: "", tokens: [], errors: [t("tokens.exchange.invalidJson")], warnings: [] });
      return;
    }
    const isPackage = typeof raw === "object" && raw !== null && "profile" in raw;
    const options = { unknown_extensions: policy } as const;
    const pkg = isPackage ? importTokenExchangePackage(raw, options) : null;
    show(pkg ?? importTokensFromDtcg(raw, options), pkg?.source?.title ? pkg.source.title : t("tokens.exchange.defaultLabel"));
  };

  const plan = React.useMemo(
    () =>
      incoming && incoming.errors.length === 0 && incoming.tokens.length > 0
        ? planTokenMerge({
            base_tokens: document.tokens,
            incoming_tokens: incoming.tokens,
            base_collections: document.token_collections,
            incoming_collections: incoming.collections,
            base_document_id: document.manifest.document_id,
            incoming_label: incoming.label,
            resolutions,
          })
        : null,
    [document.tokens, document.token_collections, document.manifest.document_id, incoming, resolutions],
  );

  const apply = () => {
    if (!plan || plan.has_blocking_conflicts || plan.operations.length === 0) return;
    const ok = run(
      { ok: true, batch: { expected_revision: document.manifest.revision, operations: plan.operations } },
      t("tokens.merge.applied", { count: plan.operations.length }),
    );
    if (ok) {
      setIncoming(null);
      setResolutions({});
      setImportText("");
      setModeFiles([]);
    }
  };

  const cancel = () => {
    setIncoming(null);
    setResolutions({});
    report(t("tokens.merge.cancelled"), false);
  };

  const onFile = async (file: File) => {
    setModeFiles([]);
    setIncoming(null);
    setImportText(await file.text());
  };

  const onFiles = async (files: File[]) => {
    setImportText("");
    setIncoming(null);
    setModeFiles(await Promise.all(files.map(async (file) => ({ file: file.name, mode: file.name.replace(/(\.tokens)?\.json$/i, ""), text: await file.text() }))));
  };

  /** `tokens.css`, `tokens.ts` and `tokens.json` in one archive. */
  const downloadCode = () => {
    const { files, diagnostics } = exportTokenFiles(document);
    const encoder = new TextEncoder();
    const zip = writeZip(files.map((file) => ({ path: file.path, bytes: encoder.encode(file.content) })));
    downloadFile(`${document.manifest.title || "tokens"}-tokens.zip`, new Blob([zip.slice()], { type: "application/zip" }));
    setCodeNotes(diagnostics.map((diagnostic) => exportDiagnosticText(diagnostic, locale, { layer: (id) => id, readable: (message) => message })));
  };

  const stats = exported?.package.stats;
  const actionLabel = (action: "none" | "create" | "update" | "blocked") =>
    t(`tokens.merge.action.${action}` as MessageKey);
  const createCount = plan?.operations.length ?? 0;

  return (
    <details className="lh-library-dtcg" data-testid="token-exchange" open={open} onToggle={(event) => event.target === event.currentTarget && setOpen(event.currentTarget.open)}>
      <summary>{t("tokens.exchange.title")}</summary>
      <p className="lh-inspector-hint">{t("tokens.exchange.hint")}</p>

      <div className="lh-inspector-actions">
        <button
          type="button"
          className="lh-inspector-button"
          onClick={() => setExported(exportTokenExchangePackage(document))}
        >
          {t("tokens.exchange.export")}
        </button>
        <button type="button" className="lh-inspector-button" disabled={document.tokens.length === 0} onClick={downloadCode}>
          {t("tokens.exchange.code")}
        </button>
      </div>
      {codeNotes.length > 0 ? (
        <ul className="lh-library-warnings" data-testid="token-code-notes">
          {codeNotes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      ) : null}
      {exported && stats && (
        <div data-testid="token-exchange-export">
          <p className="lh-inspector-hint" data-testid="token-exchange-stats">
            {t("tokens.exchange.stats", {
              tokens: stats.token_count,
              aliases: stats.alias_count,
              groups: stats.groups.length,
              tiers: Object.entries(stats.tiers)
                .map(([tier, count]) => `${tier}: ${count}`)
                .join(", "),
            })}
          </p>
          {exported.warnings.length === 0 ? (
            <p className="lh-inspector-hint" data-testid="token-exchange-loss">
              {t("tokens.exchange.lossNone")}
            </p>
          ) : (
            <>
              <p className="lh-library-warning" data-testid="token-exchange-loss">
                {t("tokens.exchange.lossCount", { count: exported.warnings.length })}
              </p>
              <ul className="lh-library-warnings">
                {exported.warnings.map((w, index) => (
                  <li key={index}>{`[${w.code}] ${w.message}`}</li>
                ))}
              </ul>
            </>
          )}
          <textarea
            aria-label={t("tokens.exchange.exportedAria")}
            className="lh-inspector-textarea"
            rows={5}
            readOnly
            value={exportJson}
          />
          <a
            className="lh-inspector-button"
            download={`${document.manifest.title || "tokens"}.tokens.json`}
            href={`data:application/json;charset=utf-8,${encodeURIComponent(exportJson)}`}
          >
            {t("tokens.exchange.download")}
          </a>
        </div>
      )}

      <FileField id={`${idPrefix}-file`} label={t("tokens.exchange.file")} accept="application/json,.json" onFile={(file) => void onFile(file)} onFiles={(files) => void onFiles(files)} />
      <p className="lh-inspector-hint">{t("tokens.exchange.fileHint")}</p>
      {modeFiles.length > 0 ? (
        <Fieldset className="lh-mode-files">
          <legend>{t("tokens.exchange.modeFiles")}</legend>
          <label className="lh-inspector-field">
            {t("tokens.list.collectionName")}
            <input className="lh-inspector-input" value={collectionName} placeholder={t("tokens.exchange.defaultCollection")} onChange={(event) => setCollectionName(event.currentTarget.value)} />
          </label>
          {modeFiles.map((entry, index) => (
            <label key={entry.file} className="lh-inspector-field">
              {t("tokens.exchange.modeOf", { file: entry.file })}
              <input
                className="lh-inspector-input"
                value={entry.mode}
                onChange={(event) => {
                  const mode = event.currentTarget.value;
                  setModeFiles((before) => before.map((item, at) => (at === index ? { ...item, mode } : item)));
                }}
              />
            </label>
          ))}
        </Fieldset>
      ) : null}
      {themeChoices.length > 1 ? (
        <div className="lh-inspector-grid">
          {(["light", "dark"] as const).map((theme) => (
            <label key={theme} className="lh-inspector-field">
              {t(`tokens.exchange.theme.${theme}`)}
              <select className="lh-inspector-input" data-import-theme={theme} value={themed[theme]} onChange={(event) => setThemed({ ...themed, [theme]: event.currentTarget.value })}>
                <option value="">{t("inspector.variables.none")}</option>
                {themeChoices.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : null}
      {/* How to read a file is a question only once there is one. */}
      {modeFiles.length > 0 || studio ? (
        <button type="button" className="lh-inspector-button" onClick={prepare}>
          {t("tokens.exchange.prepare")}
        </button>
      ) : importText.trim() ? (
        <>
          <label htmlFor={`${idPrefix}-policy`}>{t("tokens.exchange.policy")}</label>
          <select
            id={`${idPrefix}-policy`}
            className="lh-inspector-input"
            value={policy}
            onChange={(e) => setPolicy(e.currentTarget.value as UnknownPolicy)}
          >
            <option value="preserve">{t("tokens.exchange.policy.preserve")}</option>
            <option value="abort">{t("tokens.exchange.policy.abort")}</option>
          </select>
          <button type="button" className="lh-inspector-button" onClick={prepare}>
            {t("tokens.exchange.prepare")}
          </button>
        </>
      ) : null}
      <details className="lh-library-editor">
        <summary>{t("file.paste")}</summary>
        <label htmlFor={`${idPrefix}-import`}>{t("tokens.exchange.importLabel")}</label>
        <textarea
          id={`${idPrefix}-import`}
          className="lh-inspector-textarea"
          rows={4}
          value={importText}
          onChange={(e) => setImportText(e.currentTarget.value)}
        />
      </details>

      {incoming && (
        <div data-testid="token-merge-preview">
          {incoming.errors.length > 0 && (
            <ul className="lh-library-warnings" role="alert" data-testid="token-merge-errors">
              {incoming.errors.map((e, index) => (
                <li key={index}>{e}</li>
              ))}
            </ul>
          )}
          {incoming.warnings.length > 0 && (
            <ul className="lh-library-warnings" data-testid="token-merge-warnings">
              {incoming.warnings.map((w, index) => (
                <li key={index}>{w}</li>
              ))}
            </ul>
          )}
          {plan && (
            <>
              <strong>{t("tokens.merge.title", { label: incoming.label, count: incoming.tokens.length })}</strong>
              <ul className="lh-library-list" aria-label={t("tokens.merge.entriesAria")}>
                {plan.entries.map((entry) => (
                  <li key={entry.incoming_id.value} data-testid="token-merge-entry" data-action={entry.action}>
                    <div className="lh-library-row">
                      <span>{entry.incoming_name}</span>
                      <span className="lh-library-meta">
                        {actionLabel(entry.action)}
                        {entry.final_name && entry.final_name !== entry.incoming_name ? ` → ${entry.final_name}` : ""}
                      </span>
                    </div>
                    {entry.kind === "id_conflict" && (
                      <div className="lh-library-contrast" data-testid="token-merge-conflict">
                        <p className="lh-library-warning">
                          {t("tokens.merge.idConflict", {
                            name: entry.base_name ?? entry.incoming_name,
                            fields: entry.conflict?.differences.join(", ") ?? "",
                          })}
                        </p>
                        <label htmlFor={`${idPrefix}-res-${entry.incoming_id.value}`}>
                          {t("tokens.merge.resolveLabel", { name: entry.incoming_name })}
                        </label>
                        <select
                          id={`${idPrefix}-res-${entry.incoming_id.value}`}
                          className="lh-inspector-input"
                          value={resolutions[entry.incoming_id.value] ?? ""}
                          onChange={(e) => {
                            const value = e.currentTarget.value as TokenMergeResolution | "";
                            setResolutions((prev) => {
                              const next = { ...prev };
                              if (value === "") delete next[entry.incoming_id.value];
                              else next[entry.incoming_id.value] = value;
                              return next;
                            });
                          }}
                        >
                          {RESOLUTION_OPTIONS.map(([value, key]) => (
                            <option key={value || "none"} value={value}>
                              {t(key)}
                            </option>
                          ))}
                        </select>
                        {entry.action === "blocked" && resolutions[entry.incoming_id.value] && (
                          <p className="lh-library-warning" role="status">
                            {entry.conflict?.message}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <p
                className={plan.has_blocking_conflicts ? "lh-library-warning" : "lh-inspector-hint"}
                role="status"
                data-testid="token-merge-summary"
                data-blocking={plan.has_blocking_conflicts ? "true" : "false"}
              >
                {plan.has_blocking_conflicts
                  ? t("tokens.merge.blocked")
                  : t("tokens.merge.ready", { count: createCount })}
              </p>
              {plan.id_map.length > 0 && (
                <details>
                  <summary>{t("tokens.merge.idMap", { count: plan.id_map.length })}</summary>
                  <ul className="lh-library-warnings" data-testid="token-merge-idmap">
                    {plan.id_map.map((entry) => (
                      <li key={entry.incoming_id.value}>
                        {`${entry.incoming_name} (${entry.incoming_id.value}) → ${entry.final_name} (${entry.final_id.value})`}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
          <div className="lh-inspector-actions">
            <button
              type="button"
              className="lh-inspector-button"
              data-testid="token-merge-apply"
              disabled={!plan || plan.has_blocking_conflicts || createCount === 0}
              onClick={apply}
            >
              {t("tokens.merge.apply", { count: createCount })}
            </button>
            <button type="button" className="lh-inspector-button" onClick={cancel}>
              {t("tokens.merge.cancel")}
            </button>
          </div>
        </div>
      )}
    </details>
  );
};
