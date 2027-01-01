import { saveFile } from "../support/saveFile.ts";
import { ruleName } from "../i18n/ruleName.ts";
import { PagePicture, usePagePicture } from "../components/PagePicture.tsx";
import { PrivateLayersNote } from "../components/PrivateLayersNote.tsx";
import { TechnicalDetails } from "../components/TechnicalDetails.tsx";
import { exportedPageSize, fittedScreens } from "@layouthero/export";
import { formatBytes } from "../components/formatBytes.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { snapshotView, withoutPrivateLayers } from "@layouthero/core";
import * as React from "react";
import { Atom, ChevronLeft, ChevronRight, Code, Download, Eye, FileText, Globe, Image, type LucideIcon, MessageSquareWarning, MonitorSmartphone, Package, Wind, Settings2 } from "lucide-react";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../components/Button";
import { DesignNodeButton } from "../components/DesignNodeButton.tsx";
import { useInRouterContext } from "react-router-dom";
import { StageLayout, StageView, goToSection } from "../components/StageLayout";
import { onePiece, translateNow, useI18n, stateLabel } from "../i18n/index.ts";
import { layerWord, pageLabel } from "../i18n/shownName.ts";
import { findingText, namesInText } from "../i18n/engineMessages.ts";
import { exportDiagnosticText } from "../i18n/exportMessages.ts";
import { LocalProjectContext, type LocalProject } from "../components/LocalProjectContext";
import { ExportAllCard } from "../export/rows/ExportAllCard.tsx";
import { AssetsCard } from "../export/assets/AssetsCard.tsx";
import { ExportAreasCard } from "./ExportAreasCard";
import type { ProjectAssetDraft } from "../storage/types.ts";
import { SiteChecksCard } from "./SiteChecksCard";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { SiteSettingsDialog } from "../site/SiteSettingsDialog.tsx";
import type { SiteApply } from "../site/siteFields.ts";
import { useLiveDocument } from "./useLiveDocument";
import { engineFontFiles } from "../canvas/engineFaces.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { DeliverCodeInspector, type CodeInspectorLayer } from "./DeliverCodeInspector";
import { CommunityPublishCard } from "./CommunityPublishCard";
import { ExportPreview } from "../export/ExportPreview";
import {
  buildExportBundle,
  type ExportBundle,
  type ExportDiagnosticEntry,
  type ExportFileEntry,
  type ExportPackageRole,
} from "../export/exportBundle";
import { prototypeLinksOffSite } from "../export/prototypeOffSite.ts";

export interface DeliverProps {
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
}

export const Deliver: React.FC<DeliverProps> = ({ loadRenderer }) => {
  const project = React.useContext(LocalProjectContext);
  const { t } = useI18n();
  if (project) return <DeliverWorkspace project={project} loadRenderer={loadRenderer} />;
  return (
    <StageLayout name="deliver" title={t("nav.stage.deliver")} subtitle={t("deliver.subtitle")}>
      <DeliverStaticCards />
    </StageLayout>
  );
};

function DeliverStaticCards() {
  const { t } = useI18n();
  return (
    <div className="lh-deliver-grid">
      <article className="lh-deliver-card">
        <h2>{t("deliver.inspect.title")}</h2>
        <p>{t("deliver.inspect.body")}</p>
        <p className="lh-hint">{t("deliver.inspect.noProjectHint")}</p>
      </article>
      <article className="lh-deliver-card">
        <h2>{t("deliver.export.title")}</h2>
        <p>{t("deliver.export.body")}</p>
        <p className="lh-hint">{t("deliver.export.noProjectHint")}</p>
      </article>
      <article className="lh-deliver-card">
        <h2>{t("deliver.diagnostics.title")}</h2>
        <p>{t("deliver.diagnostics.body")}</p>
        <p className="lh-hint">{t("deliver.diagnostics.noProjectHint")}</p>
      </article>
    </div>
  );
}

/** What a person takes away, by what it is for. The website that fits the window comes before the one that does not. */

const PACKAGE_GROUPS: ReadonlyArray<{ id: "publish" | "develop" | "keep"; packages: ReadonlyArray<[ExportPackageRole, LucideIcon]> }> = [
  { id: "publish", packages: [["web-fit", MonitorSmartphone], ["web", Globe]] },
  { id: "develop", packages: [["react", Atom], ["tailwind", Wind], ["handoff", FileText]] },
  { id: "keep", packages: [["project", Package]] },
];
/** The remarks that stand beside the packages; the others are one press away. */
const NOTES_SHOWN = 3;
/** A remark about many layers names the first of them; the others are one press away. */
const NOTE_LAYERS_SHOWN = 4;
const SEVERITY_ORDER = ["error", "warning", "info"];
/** The state of the package has the colours the audit gives the same words in Review. */
const HANDOFF_LOOK = { complete: "passed", partial: "warning", blocked: "error" } as const;

interface DeliverState {
  status: "idle" | "loading" | "ready" | "error";
  bundle: ExportBundle | null;
  error: string | null;
  detail?: string | null;
}

/** How long the project has to stay as it is before the files are made again. */
const CHANGE_PAUSE_MS = 400;

function DeliverWorkspace({
  project,
  loadRenderer,
}: {
  project: LocalProject;
  loadRenderer?: DeliverProps["loadRenderer"];
}) {
  const { t, tCount, locale } = useI18n();
  // The checks card counts from the live document (revision changes), not from the export bundle.
  const [liveDocument, refreshDocument] = useLiveDocument(project);
  const [siteSettings, setSiteSettings] = React.useState(false);
  const siteFilesCount = liveDocument.manifest.site?.files?.length ?? 0;
  const [state, setState] = React.useState<DeliverState>({
    status: "idle",
    bundle: null,
    error: null,
  });
  const [downloadError, setDownloadError] = React.useState<string | null>(null);
  // The choice is never stored: it lives only while this page is open, and starts off.
  const [includePrivate, setIncludePrivate] = React.useState(false);

  // An export may finish after the workspace unmounts; never set state then.
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Read at call time so a new prop identity never re-runs the export.
  const loadRendererRef = React.useRef(loadRenderer);
  loadRendererRef.current = loadRenderer;

  // Runs may overlap (a toggle, then another): only the newest run may set the state.
  const runRef = React.useRef(0);
  // The revision the newest run was started from, also when that run failed.
  const askedRevision = React.useRef<number | null>(null);
  const generate = React.useCallback(async (include: boolean) => {
    const run = ++runRef.current;
    setState((prev) => ({ ...prev, status: "loading", error: null, detail: null }));
    setDownloadError(null);
    const document = snapshotView(project.commands.getSnapshot());
    askedRevision.current = document.manifest.revision;
    const result = await buildExportBundle(document, project.session, () => (loadRendererRef.current ?? loadCanvasRenderer)(), loadCanvasRenderer, engineFontFiles, { includePrivate: include });
    if (!mounted.current || run !== runRef.current) return;
    if (result.ok) {
      setState({ status: "ready", bundle: result.value, error: null, detail: null });
    } else {
      setState((prev) => ({ ...prev, status: "error", error: result.error, detail: result.detail ?? null }));
    }
  }, [project]);

  React.useEffect(() => {
    void generate(false);
  }, [generate]);

  // The project changes on this page too (a repair of a site check, an export setting, undo):
  // the files are then made again by themselves, once the changes pause.
  const liveRevision = liveDocument.manifest.revision;
  React.useEffect(() => {
    if (askedRevision.current === liveRevision) return;
    const timer = window.setTimeout(() => void generate(includePrivate), CHANGE_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [generate, includePrivate, liveRevision]);

  const changeIncludePrivate = (next: boolean) => {
    setIncludePrivate(next);
    void generate(next);
  };

  const siteAssets = React.useMemo(() => ({ load: () => project.session.listAssets(), save: (draft: ProjectAssetDraft) => project.session.putAsset(draft) }), [project]);
  // The page has no editor session: the change goes to the store, is saved, and the files are made again.
  const applySite: SiteApply = (batch) => {
    const { commands, session } = project;
    const result = applyCanvasCommand(commands, { ...batch, expected_revision: commands.getRevision() });
    if (!result.ok) return result;
    session.markDirty(snapshotView(commands.getSnapshot()), commands.exportHistory(), typeof session.getNamedPoints === "function" ? session.getNamedPoints() : []);
    void session.save();
    refreshDocument();
    void generate(includePrivate);
    return result;
  };

  const downloadFile = (file: ExportFileEntry) => {
    setDownloadError(null);
    try {
      let blob: Blob;
      if (file.bytes) {
        const buffer = new ArrayBuffer(file.bytes.byteLength);
        new Uint8Array(buffer).set(file.bytes);
        blob = new Blob([buffer], { type: file.mimeType });
      } else {
        blob = new Blob([file.text ?? ""], { type: file.mimeType });
      }
      saveFile(file.saveAs ?? file.path, blob);
    } catch (cause) {
      setDownloadError(
        translateNow("deliver.downloadFailed", { path: file.saveAs ?? file.path, reason: cause instanceof Error ? cause.message : String(cause) }),
      );
    }
  };

  const bundle = state.bundle;
  const [pageIndex, setPageIndex] = React.useState(0);
  // The exported page runs only while it is looked at.
  const [view, setView] = React.useState("files");
  const current = snapshotView(project.commands.getSnapshot());
  // Files of an older revision wait for the new ones. When those could not be made, the old ones stay
  // for the taking, and the message above them says so.
  const outdated = state.bundle !== null && state.bundle.revision !== liveRevision && state.status !== "error";
  const loading = state.status === "loading" || outdated;
  // Diagnostics carry node ids; show the layer name and keep the id as data-node-id.
  const layerNames = React.useMemo(() => {
    const names = new Map<string, string>();
    if (!bundle) return names;
    for (const page of snapshotView(project.commands.getSnapshot()).manifest.pages) {
      for (const node of page.nodes) names.set(node.id.value, node.name.trim());
    }
    return names;
  }, [bundle, project]);
  // The reduced document, made once per snapshot: what the page shows when the choice is off.
  // Remarks keep their names from the whole project; only the views of the export use this.
  const reduced = React.useMemo(() => withoutPrivateLayers(current), [current]);
  const displayDocument = includePrivate ? current : reduced.document;
  const displayPages = displayDocument.manifest.pages;
  const codeLayers = React.useMemo<CodeInspectorLayer[]>(
    () => displayPages.flatMap((page) => page.nodes.map((node) => ({ id: node.id.value, name: node.name.trim() }))),
    [displayPages],
  );
  const tokenNames = React.useMemo(() => new Map(bundle ? snapshotView(project.commands.getSnapshot()).tokens.map((token) => [token.id.value, token.name]) : []), [bundle, project]);
  /** A layer of the pages by its name, one inside a component by the component layer's name, else by its id. */
  const messageNames = React.useMemo(() => {
    const names = new Map<string, string>();
    if (bundle) {
      for (const component of snapshotView(project.commands.getSnapshot()).components) {
        for (const node of component.nodes) names.set(node.id.value, node.name.trim());
      }
    }
    for (const [id, name] of layerNames) names.set(id, name);
    const layer = (id: string) => layerWord(names.get(id) ?? id);
    const spacedIds = [...names.keys()].filter((id) => /\s/.test(id));
    return { names, layer, readable: (text: string) => namesInText(text, (id) => (names.has(id) ? layerWord(names.get(id)) : undefined)), spacedIds };
  }, [bundle, layerNames, project]);
  const layerName = (nodeId: string) => {
    const name = messageNames.names.get(nodeId);
    if (name === undefined) return t("review.layer.missing");
    return name ? onePiece(name) : t("review.layer.unnamed");
  };
  const diagnosticText = (diagnostic: ExportDiagnosticEntry) =>
    diagnostic.issue ? findingText(diagnostic.issue, locale, messageNames) : exportDiagnosticText(diagnostic, locale, messageNames);

  const pages = current.manifest.pages;
  const inRouter = useInRouterContext();
  const noteId = React.useId();
  /** The page a layer is drawn on; a layer inside a component is on none. */
  const pageOf = (nodeId: string) => pages.find((page) => page.nodes.some((node) => node.id.value === nodeId))?.id.value;
  /** A layer of a remark: its name, and the way to it on the canvas when it lies on a page. */
  const noteLayer = (nodeId: string, noteKey: string) => {
    const pageId = inRouter ? pageOf(nodeId) : undefined;
    const nameId = `${noteId}-${noteKey}-${nodeId}`;
    return (
      <li key={nodeId}>
        <span className="lh-layer-name" data-node-id={nodeId} id={nameId}>
          {layerName(nodeId)}
        </span>
        {pageId ? <DesignNodeButton projectId={project.opened.projectId} pageId={pageId} nodeId={nodeId} nameId={nameId} name={layerName(nodeId)} /> : null}
      </li>
    );
  };
  const shownPage = displayPages[pageIndex] ?? displayPages[0];
  const drawn = usePagePicture(project, displayDocument, bundle ? (shownPage?.id.value ?? null) : null, loadRenderer, false, includePrivate ? "private" : "public");
  // Every page of the website is as wide as everything on its canvas, whatever the screen it is read on.
  const pageWidth = Math.max(0, ...displayPages.map((page) => exportedPageSize(page).width));
  // Why it is that wide, when no frame is: they stand beside each other. The names are those of the widest page.
  const widest = displayPages.find((page) => exportedPageSize(page).width === pageWidth);
  const sideBySide = widest?.nodes.filter((node) => node.visible && widest.ordered_root_ids.some((id) => id.value === node.id.value)) ?? [];
  const besideNames = sideBySide.length > 1 && sideBySide.every((node) => node.geometry.width < pageWidth) ? sideBySide.map((node) => layerWord(node.name)) : [];
  const shownNames = besideNames.slice(0, 3).join(", ");
  const frameNames = besideNames.length > 3 ? t("deliver.package.web.sideMore", { frames: shownNames, count: besideNames.length - 3 }) : shownNames;
  const singleFiles = bundle?.files.filter((file) => !file.role) ?? [];
  // One note that is true for many layers is said once, with all of their names; what stops the work comes first.
  const notes: Array<{ key: string; ruleId: string; severity: ExportDiagnosticEntry["severity"]; text: string; nodeIds: string[] }> = [];
  for (const diagnostic of bundle?.diagnostics ?? []) {
    const text = diagnosticText(diagnostic);
    const key = `${diagnostic.ruleId}|${diagnostic.severity}|${text}`;
    let note = notes.find((item) => item.key === key);
    if (!note) notes.push((note = { key, ruleId: diagnostic.ruleId, severity: diagnostic.severity, text, nodeIds: [] }));
    if (diagnostic.nodeId && !note.nodeIds.includes(diagnostic.nodeId)) note.nodeIds.push(diagnostic.nodeId);
  }
  notes.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  // A package made for the other choice must never be saved by mistake: while the bundle
  // does not match the choice, every download of it is off except the .lhproj, which is always whole.
  const bundleStale = bundle !== null && bundle.includesPrivate !== includePrivate;
  const downloadButton = (file: ExportFileEntry, variant: "primary" | "ghost") => (
    <Button variant={variant} size="compact" disabled={outdated || (bundleStale && file.kind !== "lhproj")} data-download={file.path} aria-label={t("deliver.download", { path: file.saveAs ?? file.path })} title={file.saveAs ?? file.path} onClick={() => downloadFile(file)}>
      {t("deliver.downloadShort")}
    </Button>
  );

  const noteItem = (note: (typeof notes)[number]) => (
      <li
        key={note.key}
        data-testid="deliver-diagnostic"
        data-severity={note.severity}
        data-rule={note.ruleId}
        className={`lh-finding-item lh-finding-item--${note.severity}`}
      >
        <span className={`lh-severity lh-severity--${note.severity}`}>{stateLabel(locale, "review.severity", note.severity)}</span>
        <strong className="lh-finding-title">{ruleName(t, note.ruleId)}</strong>
        <p className="lh-finding-message">{note.text}</p>
        {note.nodeIds.length > 0 ? (
          <div className="lh-finding-layers">
            <p>{t("deliver.diagnostics.layers", { count: note.nodeIds.length })}</p>
            <ul className="lh-note-layers">{note.nodeIds.slice(0, NOTE_LAYERS_SHOWN).map((nodeId) => noteLayer(nodeId, note.key))}</ul>
            {note.nodeIds.length > NOTE_LAYERS_SHOWN ? (
              <details className="lh-technical-details">
                <summary>{t("deliver.diagnostics.moreLayers", { count: note.nodeIds.length - NOTE_LAYERS_SHOWN })}</summary>
                <ul className="lh-note-layers">{note.nodeIds.slice(NOTE_LAYERS_SHOWN).map((nodeId) => noteLayer(nodeId, note.key))}</ul>
              </details>
            ) : null}
          </div>
        ) : null}
      </li>
  );
  const fits = bundle?.files.some((file) => file.role === "web-fit") ?? false;
  const packageRow = ([role, Icon]: [ExportPackageRole, LucideIcon]) => {
    const file = bundle?.files.find((item) => item.role === role);
    if (!bundle || !file) return null;
    const first = role === (fits ? "web-fit" : "web");
    const fixed = role === "web" && pageWidth > 0;
    const title = t(`deliver.package.${role}.title`);
    // With several frames on a page these three hold them all side by side, and each row says so.
    const allFrames = besideNames.length > 1 && (fixed || role === "react" || role === "tailwind");
    // One sentence stands in the row; what else there is to know opens under it.
    const more: React.ReactNode[] = [];
    if (fixed || allFrames) more.push(<span key="body">{t(`deliver.package.${role}.body`)}</span>);
    if (fixed && frameNames) more.push(<span key="why" data-testid="web-side-why">{t("deliver.package.web.why", { frames: frameNames })}</span>);
    if (role === "web" && bundle.fitted.screens.length === 0 && displayPages.some((page) => page.ordered_root_ids.length > 1)) more.push(<span key="how">{t("deliver.package.web.howToFit")}</span>);
    if (role === "web-fit") {
      more.push(
        <span key="widths" data-testid="web-fit-widths">
          {bundle.fitted.screens
            .map((screen) => onePiece(screen.variants.length > 1 ? `${layerWord(screen.name)}: ${screen.variants.map((item) => formatLocaleNumber(item.width, locale)).join(", ")} px` : layerWord(screen.name)))
            .join("; ")}
        </span>,
      );
    }
    return (
      <li key={role} data-testid={`export-file-${file.kind}`} data-role={role} data-path={file.saveAs ?? file.path} data-first={first || undefined}>
        <Icon size={18} aria-hidden="true" />
        <span className="lh-export-what">
          <strong>
            {title}
            {first && fits ? <span className="lh-export-advice">{t("deliver.package.recommended")}</span> : null}
          </strong>
          {fixed ? (
            <span data-testid="web-fixed-width">{t(allFrames ? "deliver.package.web.fixedSide" : "deliver.package.web.fixed", { width: formatLocaleNumber(pageWidth, locale) })}</span>
          ) : allFrames ? (
            <span data-testid="package-side-by-side">{t("deliver.package.sideBySide", { width: formatLocaleNumber(pageWidth, locale) })}</span>
          ) : (
            <span>{t(`deliver.package.${role}.body`)}</span>
          )}
          {more.length > 0 ? (
            <details className="lh-technical-details">
              <summary>
                {t("deliver.package.details")}
                <span className="lh-sr-only">: {title}</span>
              </summary>
              <span className="lh-export-more">{more}</span>
            </details>
          ) : null}
        </span>
        <span className="lh-export-meta">{formatBytes(file.size, locale)}</span>
        {downloadButton(file, first ? "primary" : "ghost")}
      </li>
    );
  };

  return (
    <StageLayout
      name="deliver"
      title={t("nav.stage.deliver")}
      subtitle={t("deliver.subtitle")}
      actions={
        <Button
          variant="ghost"
          size="comfortable"
          disabled={loading}
          aria-busy={loading}
          data-testid="deliver-generate-export"
          onClick={() => void generate(includePrivate)}
        >
          {t(bundle ? "deliver.refresh" : "deliver.generate")}
        </Button>
      }
      nav={[
        { view: "files", targetId: "deliver-export-heading", label: t("deliver.nav.result"), icon: Download },
        { view: "files", targetId: "deliver-diagnostics-heading", label: t("deliver.diagnostics.title"), short: t("deliver.nav.notes"), icon: MessageSquareWarning },
        { view: "preview", targetId: "deliver-preview-heading", label: t("deliver.preview.nav"), icon: Eye },
        { view: "code", targetId: "deliver-code-heading", label: t("deliver.nav.code"), icon: Code },
        { view: "images", targetId: "deliver-export-areas-heading", label: t("exportAreas.title"), short: t("deliver.nav.images"), icon: Image },
      ]}
      onViewChange={setView}
    >
      {state.error && (
        <div
          role="alert"
          data-testid="deliver-error"
          className="lh-inspector-status lh-inspector-status--error"
        >
          {state.error}
          {bundle ? t("deliver.previousBundleKept") : ""}
          {state.detail ? <TechnicalDetails text={state.detail} /> : null}
        </div>
      )}
      {downloadError && (
        <p
          role="alert"
          data-testid="deliver-download-error"
          className="lh-inspector-status lh-inspector-status--error"
        >
          {downloadError}
        </p>
      )}
      {/* The work under way is said above the page, not in it: a line that leaves when the files are ready moved
          everything below up, and a button pressed at that moment never got the press. */}
      {loading && !bundle && (
        <p role="status" data-testid="deliver-loading" className="lh-toast lh-toast--busy">
          {t("deliver.loading")}
        </p>
      )}
      {bundle && (
        <p data-testid="deliver-status" className={loading ? "lh-toast lh-toast--busy" : "lh-sr-only"} role="status">
          {loading
            ? t("deliver.regenerating")
            : t("deliver.ready", { revision: bundle.revision, count: bundle.files.length })}
        </p>
      )}
      <StageView name="files" className="lh-deliver-layout">
        <SiteChecksCard project={project} document={liveDocument} />
        <SiteSettingsDialog open={siteSettings} document={liveDocument} assets={siteAssets} onApply={applySite} onClose={() => setSiteSettings(false)} />
        <article className="lh-deliver-card" aria-labelledby="deliver-export-heading">
          <h2 id="deliver-export-heading">{t("deliver.export.title")}</h2>
          {bundle ? (
            <>
              <dl className="lh-facts" data-testid="deliver-inspect">
                <div>
                  <dt>{t("deliver.doc.document")}</dt>
                  <dd>{onePiece(bundle.documentTitle)}</dd>
                </div>
                <div>
                  <dt>{t("deliver.doc.revision")}</dt>
                  <dd>{bundle.revision}</dd>
                </div>
                <div>
                  <dt>{t("deliver.doc.handoff")}</dt>
                  <dd>
                    <span className={`lh-severity lh-severity--${HANDOFF_LOOK[bundle.handoffStatus]}`}>{t(`deliver.handoff.${bundle.handoffStatus}`)}</span>
                  </dd>
                </div>
                <div>
                  <dt>{t("deliver.doc.assets")}</dt>
                  <dd>{bundle.assetCount}</dd>
                </div>
              </dl>
              <PrivateLayersNote
                leftOut={bundle.leftOut}
                included={includePrivate}
                onChange={changeIncludePrivate}
                showProjectNote
                pageOf={inRouter ? pageOf : undefined}
                projectId={project.opened.projectId}
              />
              <div data-testid="export-files">
                {PACKAGE_GROUPS.map((group) => (
                  <section key={group.id} className="lh-export-group" aria-labelledby={`deliver-group-${group.id}`}>
                    <h3 id={`deliver-group-${group.id}`}>{t(`deliver.group.${group.id}`)}</h3>
                    <ul className="lh-export-packages" aria-labelledby={`deliver-group-${group.id}`}>
                      {group.packages.map(packageRow)}
                      {group.id === "keep" ? (
                        <li>
                          <Image size={18} aria-hidden="true" />
                          <span className="lh-export-what">
                            <strong>{t("exportAreas.title")}</strong>
                            <span>{t("deliver.images.body")}</span>
                          </span>
                          <Button variant="ghost" size="compact" aria-label={t("deliver.images.openLabel")} onClick={() => goToSection("deliver-export-areas-heading")}>
                            {t("deliver.images.open")}
                          </Button>
                        </li>
                      ) : null}
                    </ul>
                    {group.id === "publish" ? (
                      <div className="lh-site-row">
                        <Button variant="ghost" size="compact" className="lh-site-open" onClick={() => setSiteSettings(true)}>
                          <Settings2 size={15} aria-hidden="true" />
                          {t("siteSettings.title")}
                        </Button>
                        {siteFilesCount > 0 ? (
                          <Button variant="ghost" size="compact" data-testid="deliver-site-files" onClick={() => setSiteSettings(true)}>
                            {tCount("deliver.siteFiles", siteFilesCount)}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                    {group.id === "publish" && prototypeLinksOffSite(liveDocument) > 0 ? (
                      <p className="lh-hint" data-testid="deliver-prototype-off-site">
                        {tCount("deliver.prototypeOffSite", prototypeLinksOffSite(liveDocument))}
                      </p>
                    ) : null}
                  </section>
                ))}
                <details className="lh-export-single">
                  <summary>{t("deliver.files.single", { count: singleFiles.length })}</summary>
                  <ul className="lh-export-files" aria-label={t("deliver.filesAria")}>
                    {singleFiles.map((file) => (
                      <li key={file.path} data-testid={`export-file-${file.kind}`} data-path={file.saveAs ?? file.path}>
                        <span className="lh-export-path">{file.saveAs ?? file.path}</span>
                        <span className="lh-export-meta">
                          {file.kind.toUpperCase()} · {formatBytes(file.size, locale)}
                        </span>
                        {downloadButton(file, "ghost")}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
              <CommunityPublishCard project={project} />
            </>
          ) : (
            <p className="lh-hint" data-testid="export-empty">
              {loading ? t("deliver.export.generating") : t("deliver.export.none")}
            </p>
          )}
        </article>
        <div className="lh-deliver-side">
        <article className="lh-deliver-card lh-deliver-picture" aria-labelledby="deliver-picture-heading">
          <h2 id="deliver-picture-heading" title={shownPage ? onePiece(pageLabel(shownPage.name)) : undefined}>{shownPage ? onePiece(pageLabel(shownPage.name)) : t("review.picture.title")}</h2>
          {displayPages.length > 1 ? (
            <div className="lh-page-pager">
              <Button variant="ghost" size="compact" aria-label={t("deliver.picture.previous")} disabled={pageIndex === 0} onClick={() => setPageIndex(pageIndex - 1)}>
                <ChevronLeft size={15} aria-hidden="true" />
              </Button>
              <bdi>{t("deliver.picture.of", { index: pageIndex + 1, count: displayPages.length })}</bdi>
              <Button variant="ghost" size="compact" aria-label={t("deliver.picture.next")} disabled={pageIndex >= displayPages.length - 1} onClick={() => setPageIndex(pageIndex + 1)}>
                <ChevronRight size={15} aria-hidden="true" />
              </Button>
            </div>
          ) : null}
          <PagePicture
            picture={drawn.picture}
            failed={drawn.failed}
            label={t("review.picture.alt", { page: shownPage?.name ?? "" })}
            note={t("review.picture.none")}
          />
          {bundle ? (
            <Button
              variant="ghost"
              size="compact"
              onClick={() => goToSection("deliver-preview-heading")}
            >
              {t("deliver.picture.open")}
            </Button>
          ) : null}
        </article>
        <article className="lh-deliver-card" aria-labelledby="deliver-diagnostics-heading">
          <h2 id="deliver-diagnostics-heading">{t("deliver.diagnostics.title")}</h2>
          <p>{t("deliver.diagnostics.body")}</p>
          {bundle ? (
            notes.length === 0 ? (
              <p className="lh-hint" data-testid="diagnostics-empty">
                {t("deliver.diagnostics.emptyForRevision", { revision: bundle.revision })}
              </p>
            ) : (
              <div data-testid="diagnostics-list">
                <ul className="lh-diagnostics-list" aria-label={t("deliver.diagnostics.aria")}>
                  {notes.slice(0, NOTES_SHOWN).map(noteItem)}
                </ul>
                {notes.length > NOTES_SHOWN ? (
                  <details className="lh-export-single">
                    <summary>{t("deliver.diagnostics.more", { count: notes.length - NOTES_SHOWN })}</summary>
                    <ul className="lh-diagnostics-list" aria-label={t("deliver.diagnostics.aria")}>
                      {notes.slice(NOTES_SHOWN).map(noteItem)}
                    </ul>
                  </details>
                ) : null}
              </div>
            )
          ) : (
            <p className="lh-hint" data-testid="diagnostics-empty">
              {loading ? t("deliver.diagnostics.analyzing") : t("deliver.diagnostics.none")}
            </p>
          )}
        </article>
        </div>
      </StageView>
      <StageView name="preview" className="lh-deliver-layout">
        <article className="lh-deliver-card lh-deliver-wide" aria-labelledby="deliver-preview-heading">
          <h2 id="deliver-preview-heading">{t("deliver.preview.title")}</h2>
          <p>{t("deliver.preview.body")}</p>
          {bundle ? (view === "preview" ? <ExportPreview key={`${bundle.generatedAt}:${pageIndex}`} bundle={bundle} pageIndex={pageIndex} pageWidths={displayPages.map((page) => exportedPageSize(page).width)} screen={shownPage ? fittedScreens({ ...displayDocument, manifest: { ...displayDocument.manifest, pages: [shownPage] } })[0]?.name : undefined} /> : null) : <p className="lh-hint">{t("deliver.code.empty")}</p>}
        </article>
      </StageView>
      <StageView name="code" className="lh-deliver-layout">
        <article className="lh-deliver-card lh-deliver-wide" aria-labelledby="deliver-code-heading">
          <h2 id="deliver-code-heading">{t("deliver.code.title")}</h2>
          <p>{t("deliver.code.body")}</p>
          {bundle ? (
            <>
              <DeliverCodeInspector files={bundle.files} layers={codeLayers} nodeCss={bundle.nodeCss} tokenNames={tokenNames} />
            </>
          ) : (
            <p className="lh-hint" data-testid="code-empty">
              {t("deliver.code.empty")}
            </p>
          )}
        </article>
      </StageView>
      <StageView name="images" className="lh-deliver-layout">
        <div className="lh-deliver-wide">
          {/* From the current document, not the bundle: when no package could be made there is
              still a switch, and the pictures below leave the same layers out. */}
          <PrivateLayersNote
            leftOut={reduced.left}
            included={includePrivate}
            onChange={changeIncludePrivate}
            pageOf={inRouter ? pageOf : undefined}
            projectId={project.opened.projectId}
          />
          {/* The area images first: their button is on the first screen of a phone. */}
          <ExportAreasCard project={project} loadRenderer={loadRenderer} includePrivate={includePrivate} />
          {/* A new card for each choice: a list, or a run, made with private layers does not outlive the switch. */}
          <ExportAllCard key={`all-${includePrivate}`} project={project} loadRenderer={loadRenderer} includePrivate={includePrivate} />
          <AssetsCard key={`assets-${includePrivate}`} project={project} loadRenderer={loadRenderer} includePrivate={includePrivate} />
        </div>
      </StageView>
    </StageLayout>
  );
}
