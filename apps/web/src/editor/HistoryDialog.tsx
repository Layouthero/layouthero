import * as React from "react";
import type { Document } from "@layouthero/core";
import { Bookmark, X } from "lucide-react";
import { previewPageId, useDirectionPreviews, type PreviewRendererLoader } from "../ai/explorePreview.ts";
import { countNodes, historyTitle, type RevisionComparison, type SessionHistoryEntry } from "./history.ts";
import type { EditorSession } from "./useEditorSession.ts";
import { EditorDialog } from "./EditorDialog.tsx";
import { PreviewImage, PreviewLeftOut } from "../routes/ExploreMerge.tsx";
import { formatMoment } from "../i18n/format.ts";
import { pluralLayers, useI18n, type MessageKey } from "../i18n/index.ts";

export interface HistoryDialogProps {
  open: boolean;
  editor: EditorSession;
  onClose: () => void;
  onOpenCopyProject?: (projectId: string, pageId: string) => void;
  /** The page shown in the picture of a revision. Omit it, and the first page with layers is shown. */
  pageId?: string | null;
  assetUrls?: Readonly<Record<string, string>>;
  loadRenderer?: PreviewRendererLoader;
}

/** How many names of layers a line about the difference holds before it only counts the rest. */
const NAMES_SHOWN = 6;

interface Row extends SessionHistoryEntry {
  /** The named point that keeps a copy of this state. */
  pointId?: string;
}

/** The revisions and the named points as one list, the newest first. A point may be older than what undo reaches. */
function historyRows(editor: EditorSession): Row[] {
  const points = new Map(editor.namedPoints.map((point) => [point.revision, point]));
  const rows: Row[] = editor.history.map((entry) => {
    const point = points.get(entry.revision);
    points.delete(entry.revision);
    return point ? { ...entry, name: point.name, pointId: point.id } : entry;
  });
  for (const point of points.values()) {
    rows.push({
      id: `named-${point.id}`,
      revision: point.revision,
      kind: "stored",
      label: "",
      at: point.document.manifest.updated_at,
      name: point.name,
      nodeCount: countNodes(point.document),
      pointId: point.id,
    });
  }
  return rows.sort((a, b) => b.revision - a.revision);
}

const DIFFERENCES: ReadonlyArray<{ of: "onlyCurrent" | "onlySelected" | "changed"; label: MessageKey }> = [
  { of: "onlyCurrent", label: "history.will.leave" },
  { of: "onlySelected", label: "history.will.return" },
  { of: "changed", label: "history.will.change" },
];

/** What going back to a revision does to the project, in the order in which it matters. */
function Consequences({ comparison, revision }: { comparison: RevisionComparison | null; revision: number }) {
  const { t } = useI18n();
  return (
    <div role="status" className="lh-history-compare" aria-label={t("history.comparison")}>
      {!comparison ? (
        <p>{t("history.previewUnavailable", { revision })}</p>
      ) : comparison.sameContent ? (
        <p>{t("history.will.same")}</p>
      ) : (
        <>
          <h4>{t("history.will.title")}</h4>
          <ul>
            {DIFFERENCES.map(({ of, label }) => {
              const names = comparison[of];
              if (names.length === 0) return null;
              const text = names.slice(0, NAMES_SHOWN).join(", ");
              return (
                <li key={of}>
                  <b>{t(label)}</b> {names.length > NAMES_SHOWN ? t("history.changeMore", { text, count: names.length - NAMES_SHOWN }) : text}
                </li>
              );
            })}
            {comparison.titleChanged ? <li>{t("history.will.projectName")}</li> : null}
          </ul>
        </>
      )}
    </div>
  );
}

function RevisionPicture({ document, revision, title, pageId, assetUrls, loadRenderer }: {
  document: Document;
  revision: number;
  title: string;
  pageId?: string | null;
  assetUrls?: Readonly<Record<string, string>>;
  loadRenderer?: PreviewRendererLoader;
}) {
  const { t } = useI18n();
  const page = document.manifest.pages.some((item) => item.id.value === pageId) ? pageId! : previewPageId(document, []);
  const key = `rev-${revision}`;
  const states = useDirectionPreviews([{ key, document }], page, { assetUrls, loadRenderer });
  return (
    <>
      <div className="lh-history-picture">
        <PreviewImage state={states[key]} alt={t("history.pictureAlt", { revision, title })} />
      </div>
      <PreviewLeftOut state={states[key]} />
    </>
  );
}

function HistoryWindow({ editor, onClose, onOpenCopyProject, pageId, assetUrls, loadRenderer }: Omit<HistoryDialogProps, "open">) {
  const { t, locale } = useI18n();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [onlyNamed, setOnlyNamed] = React.useState(false);
  const [name, setName] = React.useState("");
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [copyError, setCopyError] = React.useState<string | null>(null);
  const [copying, setCopying] = React.useState(false);
  const rows = historyRows(editor);
  const now = editor.history.at(-1)?.id;
  // The present is chosen until another row is: it is what gets a name.
  const selected = rows.find((entry) => entry.id === selectedId) ?? rows.find((entry) => entry.id === now) ?? rows[0] ?? null;
  const revision = selected?.revision ?? null;
  const atPresent = selected !== null && selected.id === now;
  const { compareRevision, documentAt } = editor;
  const comparison = React.useMemo(
    () => (revision === null || atPresent ? null : compareRevision(revision)),
    // The present is named by its revision; the functions read the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision, atPresent, editor.revision],
  );
  const document = React.useMemo(
    () => (revision === null ? null : (documentAt?.(revision) ?? null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision, editor.revision],
  );
  const named = rows.filter((entry) => entry.pointId !== undefined);
  const shown = onlyNamed && named.length > 0 ? named : rows;

  // What the canvas said last is not about this window: only what happens here is told here.
  const [before] = React.useState(editor.notice);
  const list = React.useRef<HTMLUListElement>(null);
  // Going back makes a new present: it is the one to look at next.
  React.useEffect(() => setSelectedId(null), [editor.revision]);
  // The button that went back is gone then, and the focus with it: the keyboard goes on from the chosen row.
  React.useEffect(() => {
    if (window.document.activeElement === window.document.body) list.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }, [selected?.id]);

  const submitName = () => {
    const message = editor.nameCheckpoint(name);
    setNameError(message);
    if (!message) setName("");
  };

  const copySelectedPoint = async (pointId: string) => {
    if (copying) return;
    setCopying(true);
    setCopyError(null);
    const result = await editor.copyNamedPoint(pointId);
    setCopying(false);
    if (!result.ok) {
      setCopyError(result.message);
      return;
    }
    onClose();
    onOpenCopyProject?.(result.projectId, result.pageId);
  };

  const titleOf = (entry: Row) => (entry.kind === "stored" && !entry.label ? "" : historyTitle(entry));
  const restorable = selected !== null && (editor.restorable?.includes(selected.revision) ?? true);

  const noChanges = !editor.canUndo && !editor.canRedo;

  return (
    <EditorDialog open title={t("command.history")} onClose={onClose} className="lh-editor-dialog--history">
      <div className="lh-history-dialog">
        <div className="lh-editor-dialog-head">
          <h2>{t("command.history")}</h2>
          <button type="button" className="lh-icon-btn" aria-label={t("history.close")} title={t("history.close")} onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {editor.conflict ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{editor.conflict}</p> : null}
        {editor.notice && editor.notice !== before ? <p role={editor.noticeLevel === "error" ? "alert" : "status"} className={`lh-inspector-status${editor.noticeLevel === "error" ? " lh-inspector-status--error" : ""}`}>{editor.notice}</p> : null}
        {editor.historyUnavailable ? (
          <p role="status">{t("history.unavailable")}</p>
        ) : noChanges && shown.length === 0 ? (
          <p className="lh-hint">{t("history.emptyStack")}</p>
        ) : null}
        <div className="lh-history-columns">
          <div className="lh-history-list">
            {named.length > 0 ? (
              <div className="lh-segmented" role="group" aria-label={t("history.show")}>
                <button type="button" aria-pressed={!onlyNamed} onClick={() => setOnlyNamed(false)}>{t("history.show.all")}</button>
                <button type="button" aria-pressed={onlyNamed} onClick={() => setOnlyNamed(true)}>{t("history.show.named", { count: named.length })}</button>
              </div>
            ) : null}
            <ul ref={list} className="lh-command-list" aria-label={t("history.revisions")}>
              {shown.map((entry) => {
                const text = titleOf(entry);
                const title = [entry.name, text].filter(Boolean).join(" — ");
                const time = entry.at ? formatMoment(entry.at, locale) : "";
                const layers = pluralLayers(entry.nodeCount);
                const detail = entry.change?.detail;
                const present = entry.id === now;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className="lh-button lh-button--ghost lh-button--compact lh-history-entry"
                      aria-pressed={entry === selected}
                      aria-label={t("history.entry", { revision: entry.revision, title: [title, detail].filter(Boolean).join(", "), time: present ? [t("history.now"), time].filter(Boolean).join(", ") : time, layers })}
                      onClick={() => {
                        setSelectedId(entry.id);
                        setCopyError(null);
                      }}
                    >
                      <time dateTime={entry.at}>{time}</time>
                      <span className="lh-history-entry-text">
                        <span className="lh-history-entry-title" title={title}>
                          {entry.pointId ? <Bookmark size={12} aria-hidden="true" /> : null}
                          {entry.name ?? text}
                        </span>
                        <span className="lh-history-entry-meta">
                          {present ? <><span className="lh-history-entry-now">{t("history.now")}</span> · </> : null}
                          {detail ? <bdi dir="ltr">{detail}</bdi> : null}
                          {detail ? " · " : null}
                          {t("history.meta", { revision: entry.revision, layers })}
                          {entry.name && text ? ` · ${text}` : null}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {/* Under the entries there are: a project that was only opened is not said to have nothing. */}
            {noChanges && shown.length > 0 && !editor.historyUnavailable ? <p className="lh-hint" data-testid="history-more">{t("history.more")}</p> : null}
          </div>
          {selected ? (
            <section className="lh-history-detail" aria-label={t("history.detail", { revision: selected.revision })}>
              {document ? (
                <RevisionPicture document={document} revision={selected.revision} title={selected.name ?? titleOf(selected)} pageId={pageId} assetUrls={assetUrls} loadRenderer={loadRenderer} />
              ) : null}
              <div className="lh-history-detail-head">
                <h3>{selected.name ?? titleOf(selected)}</h3>
                <p>
                  {selected.change?.detail ? <><bdi dir="ltr">{selected.change.detail}</bdi>{" · "}</> : null}
                  {t("history.meta", { revision: selected.revision, layers: pluralLayers(selected.nodeCount) })}
                </p>
              </div>
              {atPresent ? (
                <>
                  <p className="lh-hint">{t("history.presentHint")}</p>
                  <div className="lh-history-row">
                    <label>
                      {t("history.pointName")}
                      <input
                        data-autofocus
                        aria-label={t("history.pointName")}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                          if (event.key === "Enter") {
                            event.preventDefault();
                            submitName();
                          }
                        }}
                      />
                    </label>
                    <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={submitName}>
                      {t("history.namePoint")}
                    </button>
                  </div>
                  {nameError ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{nameError}</p> : null}
                </>
              ) : (
                <Consequences comparison={comparison} revision={selected.revision} />
              )}
              {copyError ? <p role="alert" className="lh-inspector-status lh-inspector-status--error">{copyError}</p> : null}
              {atPresent && !selected.pointId ? null : (
                <div className="lh-history-actions">
                  {atPresent ? null : <p className="lh-hint">{t(restorable ? "history.restoreHint" : selected.pointId ? "history.notRestorableNamed" : "history.notRestorable")}</p>}
                  {selected.pointId ? (
                    <button type="button" className="lh-button lh-button--ghost lh-button--compact" disabled={copying} onClick={() => void copySelectedPoint(selected.pointId!)}>
                      {t("history.openAsCopy")}
                    </button>
                  ) : null}
                  {atPresent ? null : (
                    <button type="button" className="lh-button lh-button--primary lh-button--compact" disabled={!restorable} onClick={() => editor.restore(selected.id)}>
                      {t("history.restore")}
                    </button>
                  )}
                </div>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </EditorDialog>
  );
}

/** The editor renders this after every edit: while it is closed, none of the entries is worth writing. */
export const HistoryDialog: React.FC<HistoryDialogProps> = ({ open, ...rest }) => (open ? <HistoryWindow {...rest} /> : null);
