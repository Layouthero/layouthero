import * as React from "react";
import { FileField } from "../components/FileField.tsx";
import { LibraryEditor } from "./LibraryEditor.tsx";
import {
  compareLibraryToCode,
  componentUsage,
  diffLibraryRecords,
  libraryRecordsOf,
  parseCodeContracts,
  resolvePinnedLibrary,
  validateLibraryVersion,
  type CodeComponentContract,
  type Document,
  type LibraryReleaseComponentRecord,
  type Operation,
} from "@layouthero/core";
import type { TokenCommandResult } from "./tokenCommand.ts";
import { removedFields } from "./removedFields.ts";
import { ReleasePictures } from "./ReleasePictures.tsx";
import type { MatrixRenderLoader } from "./useMatrixRenders.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";

export interface LibraryVersionsPanelProps {
  document: Document;
  pageId: string;
  panelId: string;
  labelledById: string;
  /** Validates + previews + applies one batch (one undoable revision). Returns true when applied. */
  run: (built: TokenCommandResult, successMessage?: string) => boolean;
  onSelectionChange?: (ids: string[]) => void;
  loadRenderer?: MatrixRenderLoader | undefined;
  assetUrls?: Readonly<Record<string, string>> | undefined;
}

const LIVE = "__live__";

/**
 * DS11 + DS15 (+ M2-04.04): publish immutable library releases, pin one, see exactly what changed between
 * two versions (or since the last release), and compare the library with a component contract of the code.
 * Every write is one command, so it is one undoable revision.
 */
export const LibraryVersionsPanel: React.FC<LibraryVersionsPanelProps> = ({
  document,
  pageId,
  panelId,
  labelledById,
  run,
  onSelectionChange,
  loadRenderer,
  assetUrls,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const releases = document.library?.releases ?? [];
  const pin = document.library?.pin ?? null;
  const [version, setVersion] = React.useState("");
  const [from, setFrom] = React.useState<string>("");
  const [to, setTo] = React.useState<string>(LIVE);
  const [contractText, setContractText] = React.useState("");
  const [contractErrors, setContractErrors] = React.useState<string[]>([]);
  const [contracts, setContracts] = React.useState<CodeComponentContract[] | null>(null);

  const batchOf = (operation: Operation) => ({
    ok: true as const,
    batch: { expected_revision: document.manifest.revision, operations: [operation] },
  });

  const publish = () => {
    const trimmed = version.trim();
    const invalid = validateLibraryVersion(trimmed);
    if (invalid) {
      run({ ok: false, message: t("versions.publish.invalid") });
      return;
    }
    if (run(batchOf({ kind: "PublishLibraryRelease", version: trimmed }), t("versions.publish.done", { version: trimmed }))) {
      setVersion("");
    }
  };

  const setPin = (next: string | null) =>
    run(
      batchOf({ kind: "PinLibraryRelease", version: next }),
      next ? t("versions.pin.done", { version: next }) : t("versions.pin.cleared"),
    );

  const recordsOf = (key: string): readonly LibraryReleaseComponentRecord[] =>
    key === LIVE
      ? libraryRecordsOf(document.components)
      : (releases.find((release) => release.version === key)?.manifest.components ?? []);
  const effectiveFrom = from || releases[releases.length - 1]?.version || "";
  const diff = React.useMemo(
    () => (effectiveFrom ? diffLibraryRecords(recordsOf(effectiveFrom), recordsOf(to)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [document.components, document.library, effectiveFrom, to],
  );
  const pinned = resolvePinnedLibrary(document);
  const published = new Set(pinned.components.map((component) => component.id.value));
  const newer = pin ? document.components.filter((component) => !published.has(component.id.value)) : [];
  const componentsOf = (key: string) =>
    key === LIVE ? document.components : (releases.find((release) => release.version === key)?.components ?? []);

  const parseContract = (text: string) => {
    setContractText(text);
    setContracts(null);
    if (text.trim().length === 0) {
      setContractErrors([]);
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      setContractErrors([t("versions.code.invalidJson")]);
      return;
    }
    const parsed = parseCodeContracts(raw);
    if (!parsed.ok) {
      setContractErrors(parsed.errors);
      return;
    }
    setContractErrors([]);
    setContracts(parsed.value);
  };

  const preview = React.useMemo(
    () => (contracts ? compareLibraryToCode(document, contracts) : null),
    [document, contracts],
  );
  const stored = document.library?.code_consistency ?? null;
  const nodeInfo = React.useMemo(() => {
    const info = new Map<string, { name: string; page: string }>();
    for (const page of document.manifest.pages) {
      for (const node of page.nodes) info.set(node.id.value, { name: node.name, page: page.id.value });
    }
    return info;
  }, [document.manifest.pages]);
  const componentName = (id: string) => document.components.find((c) => c.id.value === id)?.name ?? id;

  /** Removed fields of one component between the two compared states, with the local values at stake. */
  const fieldChanges = (componentId: string) => {
    const before = componentsOf(effectiveFrom).find((c) => c.id.value === componentId);
    if (!before) return null;
    const after = componentsOf(to).find((c) => c.id.value === componentId) ?? null;
    const fields = removedFields(document, before, after);
    if (fields.length === 0) return null;
    return (
      <ul className="lh-library-warnings" data-testid="release-diff-fields">
        {fields.map((field) => (
          <li key={`${field.kind}/${field.name}`} data-field={field.name}>
            {t("versions.diff.removedField", {
              kind: t(`versions.diff.field.${field.kind}` as MessageKey),
              name: field.name,
              count: field.instances.length,
            })}
            {field.instances.length > 0 && (
              <ul>
                {field.instances.map((instance) => (
                  <li key={instance.nodeId} data-testid="release-diff-instance">
                    {t("assets.usage", { container: instance.container, layer: instance.nodeName })}{" "}
                    {instance.pageId === pageId && onSelectionChange && (
                      <button
                        type="button"
                        className="lh-inspector-button"
                        aria-label={t("versions.code.select", { name: instance.nodeName })}
                        onClick={() => onSelectionChange([instance.nodeId])}
                      >
                        {t("versions.code.selectShort")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    );
  };

  const renderMapping = (
    mapping: NonNullable<NonNullable<typeof stored>["last_mapping"]>,
    testId: string,
  ) => (
    <div data-testid={testId}>
      <p className="lh-inspector-hint">
        {t("versions.code.against", { version: mapping.library_version, hash: mapping.library_hash.slice(0, 12) })}
      </p>
      <ul className="lh-library-list">
        {mapping.components.map((entry) => (
          <li key={entry.component_id} data-testid="code-consistency-component" data-component={entry.component_id}>
            <strong>{componentName(entry.component_id)}</strong>:{" "}
            {entry.missing_in_code.length === 0
              ? t("versions.code.allPresent")
              : t("versions.code.missing", {
                  variants: entry.missing_in_code
                    .map((combo) =>
                      Object.entries(combo)
                        .map(([axis, value]) => `${axis}=${value}`)
                        .join(", "),
                    )
                    .join("; "),
                })}
            {entry.threatened_instance_ids.length > 0 && (
              <ul className="lh-library-warnings">
                {entry.threatened_instance_ids.map((id) => {
                  const info = nodeInfo.get(id);
                  return (
                    <li key={id} data-testid="code-consistency-instance">
                      {t("versions.code.threatened", { name: info?.name ?? id })}{" "}
                      {info && info.page === pageId && onSelectionChange && (
                        <button
                          type="button"
                          className="lh-inspector-button"
                          aria-label={t("versions.code.select", { name: info.name })}
                          onClick={() => onSelectionChange([id])}
                        >
                          {t("versions.code.selectShort")}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div
      id={panelId}
      className="lh-library-section"
      role="region"
      aria-labelledby={labelledById}
      data-testid="library-versions"
    >
      <section className="lh-library-form" aria-labelledby={`${idPrefix}-releases`}>
        <span id={`${idPrefix}-releases`} className="lh-inspector-group-label">
          {t("versions.releases.title")}
        </span>
        <p className="lh-inspector-hint">{t("versions.releases.hint")}</p>
        {releases.length === 0 ? (
          <p className="lh-inspector-hint" data-testid="release-empty">
            {t("versions.releases.empty")}
          </p>
        ) : (
          <ul className="lh-library-list" data-testid="release-list">
            {releases.map((release) => (
              <li key={release.version} data-testid="release-row" data-version={release.version}>
                <div className="lh-library-row">
                  <span className="lh-release-version">{release.version}</span>
                  <span className="lh-library-meta">
                    {t("versions.releases.meta", {
                      count: release.manifest.components.length,
                      hash: release.content_hash.slice(0, 12),
                    })}
                    {pin === release.version ? ` · ${t("versions.releases.pinned")}` : ""}
                  </span>
                </div>
                {pin !== release.version && (
                  <button
                    type="button"
                    className="lh-inspector-button"
                    aria-label={t("versions.pin.action", { version: release.version })}
                    onClick={() => setPin(release.version)}
                  >
                    {t("versions.pin.short")}
                  </button>
                )}
                <ReleasePictures document={document} release={release} loadRenderer={loadRenderer} assetUrls={assetUrls} />
              </li>
            ))}
          </ul>
        )}
        {pin && (
          <div className="lh-inspector-actions">
            <p className="lh-inspector-hint" data-testid="release-pin-state">
              {t("versions.pin.state", {
                version: pin,
                count: pinned.components.length,
                hash: (pinned.content_hash ?? "").slice(0, 12),
              })}
              {newer.length > 0 && ` ${t("versions.pin.newer", { names: newer.map((component) => component.name).join(", ") })}`}
            </p>
            <button type="button" className="lh-inspector-button" onClick={() => setPin(null)}>
              {t("versions.pin.clear")}
            </button>
          </div>
        )}
        <label htmlFor={`${idPrefix}-version`}>{t("versions.publish.label")}</label>
        <input
          id={`${idPrefix}-version`}
          className="lh-inspector-input"
          value={version}
          placeholder="v1"
          onChange={(e) => setVersion(e.currentTarget.value)}
        />
        <button
          type="button"
          className="lh-inspector-button"
          disabled={document.components.length === 0}
          onClick={publish}
        >
          {t("versions.publish.action")}
        </button>
        {document.components.length === 0 && <p className="lh-inspector-hint">{t("versions.publish.noComponents")}</p>}
      </section>

      <section className="lh-library-form" aria-labelledby={`${idPrefix}-diff`} data-testid="release-diff">
        <span id={`${idPrefix}-diff`} className="lh-inspector-group-label">
          {t("versions.diff.title")}
        </span>
        {releases.length === 0 ? (
          <p className="lh-inspector-hint">{t("versions.diff.needRelease")}</p>
        ) : (
          <>
            <label htmlFor={`${idPrefix}-from`}>{t("versions.diff.from")}</label>
            <select
              id={`${idPrefix}-from`}
              className="lh-inspector-input"
              value={effectiveFrom}
              onChange={(e) => setFrom(e.currentTarget.value)}
            >
              {releases.map((release) => (
                <option key={release.version} value={release.version}>
                  {release.version}
                </option>
              ))}
            </select>
            <label htmlFor={`${idPrefix}-to`}>{t("versions.diff.to")}</label>
            <select
              id={`${idPrefix}-to`}
              className="lh-inspector-input"
              value={to}
              onChange={(e) => setTo(e.currentTarget.value)}
            >
              {releases.map((release) => (
                <option key={release.version} value={release.version}>
                  {release.version}
                </option>
              ))}
              <option value={LIVE}>{t("versions.diff.live")}</option>
            </select>
            {diff.length === 0 ? (
              <p className="lh-inspector-hint" role="status" data-testid="release-diff-empty">
                {t("versions.diff.none")}
              </p>
            ) : (
              <ul className="lh-library-list" aria-label={t("versions.diff.listAria")}>
                {diff.map((entry) => {
                  const instances = componentUsage(document, { value: entry.component_id }).instance_ids.length;
                  return (
                    <li key={entry.component_id} data-testid="release-diff-row" data-change={entry.change}>
                      <div className="lh-library-row">
                        <span>{entry.name}</span>
                        <span className="lh-library-meta">
                          {t(`versions.diff.change.${entry.change}` as MessageKey)}
                          {entry.change !== "added" && instances > 0
                            ? ` · ${t("versions.diff.instances", { count: instances })}`
                            : ""}
                        </span>
                      </div>
                      {fieldChanges(entry.component_id)}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </section>

      {/* For a team that has the same components in code: closed until there is a result, so it does not stand in the way. */}
      <LibraryEditor title={t("versions.code.title")} open={Boolean(stored)} data-testid="code-consistency">
        <div className="lh-library-form">
        <p className="lh-inspector-hint">{t("versions.code.hint")}</p>
        {stored ? (
          <>
            <p
              className={stored.verified ? "lh-inspector-hint" : "lh-library-warning"}
              role="status"
              data-testid="code-consistency-state"
              data-verified={stored.verified ? "true" : "false"}
            >
              {stored.verified ? t("versions.code.verified") : t("versions.code.unverified")}
            </p>
            {stored.last_mapping && renderMapping(stored.last_mapping, "code-consistency-stored")}
          </>
        ) : (
          <p className="lh-inspector-hint" data-testid="code-consistency-state" data-verified="none">
            {t("versions.code.never")}
          </p>
        )}
        <FileField id={`${idPrefix}-contract-file`} label={t("versions.code.file")} accept="application/json,.json" onFile={(file) => void file.text().then(parseContract)} />
        <details className="lh-library-editor">
          <summary>{t("file.paste")}</summary>
          <label htmlFor={`${idPrefix}-contract`}>{t("versions.code.paste")}</label>
        <textarea
          id={`${idPrefix}-contract`}
          className="lh-inspector-textarea"
          rows={4}
          placeholder='[{"component_id":"comp-btn","variants":[{"tone":"primary"}],"properties":[{"name":"label","type":"text"}]}]'
          value={contractText}
          onChange={(e) => parseContract(e.currentTarget.value)}
        />
        </details>
        {contractErrors.length > 0 && (
          <ul className="lh-library-warnings" role="alert" data-testid="code-contract-errors">
            {contractErrors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        )}
        {preview && !preview.ok && (
          <p className="lh-library-warning" role="alert" data-testid="code-consistency-blocked">
            {t("versions.code.needRelease")}
          </p>
        )}
        {preview && preview.ok && preview.value.mapping && (
          <>
            <strong>{t("versions.code.previewTitle")}</strong>
            {renderMapping(preview.value.mapping, "code-consistency-preview")}
          </>
        )}
        <div className="lh-inspector-actions">
          <button
            type="button"
            className="lh-inspector-button"
            disabled={!preview || !preview.ok}
            onClick={() => {
              if (!contracts) return;
              run(
                batchOf({ kind: "RecordCodeConsistency", code_contracts: contracts }),
                t("versions.code.recorded"),
              );
            }}
          >
            {t("versions.code.record")}
          </button>
          <button
            type="button"
            className="lh-inspector-button"
            onClick={() => run(batchOf({ kind: "RecordCodeConsistency", code_contracts: null }), t("versions.code.recordedUnverified"))}
          >
            {t("versions.code.recordUnverified")}
          </button>
        </div>
        </div>
      </LibraryEditor>
    </div>
  );
};
