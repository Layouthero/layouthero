// D40: read-only view of the generated export files (HTML, CSS, React) with a layer → code jump.
// It shows the same text the download contains; nothing is generated or sent here.
import * as React from "react";
import { Button } from "../components/Button";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { onePiece, useI18n } from "../i18n/index.ts";
import type { NodeCssExport } from "@layouthero/export";
import type { ExportFileEntry } from "../export/exportBundle";
import { DeliverInspectCss } from "./DeliverInspectCss";
import { CodeUnitsControls } from "../export/CodeUnitsControls.tsx";
import { COLORED_LINES_MAX, colorLines } from "../export/codeColors";
import { isCodeFile, locateNodeInFiles, segmentLine } from "../export/codeLocations";
import { codeColorLabel, cssSafeCodeUnits, DEFAULT_CODE_UNITS, rewriteCssText, rewriteHtmlText, rewriteTsxText } from "../canvas/codeUnits.ts";
import { useCodeUnits } from "../preferences.ts";

/** Lines shown before "Show all"; the copy action always copies the whole file. */
export const CODE_LINE_CAP = 300;
export interface CodeInspectorLayer {
  id: string;
  name: string;
}

export interface DeliverCodeInspectorProps {
  files: readonly ExportFileEntry[];
  layers: readonly CodeInspectorLayer[];
  /** The rule of each layer; the one of the chosen layer is shown under the file. */
  nodeCss?: Readonly<Record<string, NodeCssExport>>;
  /** Names of the tokens by id, for the line under the CSS of a layer. */
  tokenNames?: ReadonlyMap<string, string>;
}

/** Words with a hyphen, as `border-box`: a line may end after them, not at the hyphen. A longer one has to break. */
const HYPHENED = /([\w.@-]*[\w]-[\w.-]*|-[\w-]+)/;
const WHOLE_WORD_MAX = 32;
const wholeWords = (text: string): React.ReactNode =>
  text.includes("-") ? text.split(HYPHENED).map((part, at) => (at % 2 === 1 && part.length <= WHOLE_WORD_MAX ? <span key={at} className="lh-code-word">{part}</span> : part)) : text;

export function DeliverCodeInspector({ files, layers, nodeCss, tokenNames }: DeliverCodeInspectorProps) {
  const { t } = useI18n();
  const units = useCodeUnits();
  const unitsChanged = units.color !== DEFAULT_CODE_UNITS.color || units.unit !== DEFAULT_CODE_UNITS.unit || units.scale !== DEFAULT_CODE_UNITS.scale;
  const cssClamped = units.color !== cssSafeCodeUnits(units).color || units.unit !== cssSafeCodeUnits(units).unit;
  const codeFiles = React.useMemo(() => files.filter(isCodeFile), [files]);
  const [activePath, setActivePath] = React.useState<string | null>(codeFiles[0]?.path ?? null);
  const [nodeId, setNodeId] = React.useState<string>("");
  const [hitIndex, setHitIndex] = React.useState(0);
  const [expanded, setExpanded] = React.useState<ReadonlySet<string>>(new Set());
  const [copyStatus, setCopyStatus] = React.useState<{ ok: boolean; text: string } | null>(null);
  const tabRefs = React.useRef(new Map<string, HTMLButtonElement>());
  const viewerRef = React.useRef<HTMLDivElement | null>(null);
  // On a phone a row of names shows two of them and a half: the files are a list to choose from.
  const phone = useMediaQuery("(max-width: 600px)", false);
  // Names are whole and stand in one row. Where the row of tabs cannot hold them, the files are that list too.
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  const tabRow = React.useRef<HTMLDivElement | null>(null);
  const names = codeFiles.map((file) => file.label ?? file.path).join("\n");
  const [needed, setNeeded] = React.useState({ names: "", width: 0 });
  const [room, setRoom] = React.useState(0);
  const asList = phone || (needed.names === names && needed.width > room);
  React.useLayoutEffect(() => {
    const row = tabRow.current;
    if (row && row.scrollWidth > row.clientWidth) setNeeded({ names, width: row.scrollWidth });
  });
  const drawn = codeFiles.length > 0;
  React.useLayoutEffect(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    setRoom(bar.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setRoom(bar.clientWidth));
    observer.observe(bar);
    return () => observer.disconnect();
  }, [drawn]);

  // A new export can replace the file list; keep the selection valid.
  const active = codeFiles.find((file) => file.path === activePath) ?? codeFiles[0] ?? null;

  const matches = React.useMemo(() => (nodeId ? locateNodeInFiles(codeFiles, nodeId) : []), [codeFiles, nodeId]);
  const activeMatch = active ? matches.find((match) => match.path === active.path) : undefined;
  const hitLines = activeMatch?.lines ?? [];
  const hitSet = React.useMemo(() => new Set(hitLines), [hitLines]);
  const layer = layers.find((item) => item.id === nodeId) ?? null;
  const layerLabel = layer ? layer.name || t("review.layer.unnamed") : "";

  // The choice changes what is shown and copied; the files in `files` are the download's and never change.
  const displayText = React.useMemo(() => {
    if (!active?.text) return "";
    // HTML and React are CSS too: their inline and style values take the same clamped choice as a CSS file.
    if (active.kind === "css") return rewriteCssText(active.text, cssSafeCodeUnits(units));
    if (active.kind === "html") return rewriteHtmlText(active.text, cssSafeCodeUnits(units));
    if (active.kind === "tsx") return rewriteTsxText(active.text, cssSafeCodeUnits(units));
    return active.text;
  }, [active, units]);
  const lines = React.useMemo(() => displayText.split("\n"), [displayText]);
  const isExpanded = active !== null && expanded.has(active.path);
  const shownCount = isExpanded ? lines.length : Math.min(lines.length, CODE_LINE_CAP);

  const colors = React.useMemo(
    () => (active && shownCount <= COLORED_LINES_MAX ? colorLines(lines.slice(0, shownCount).join("\n"), active.kind) : null),
    [active, lines, shownCount],
  );

  const expand = (path: string) => setExpanded((prev) => new Set(prev).add(path));

  const selectLayer = (id: string) => {
    setNodeId(id);
    setHitIndex(0);
    setCopyStatus(null);
    if (!id) return;
    const found = locateNodeInFiles(codeFiles, id);
    if (found.length === 0) return;
    // Stay in the open file when it mentions the layer; otherwise jump to the first file that does.
    const target = found.find((match) => match.path === active?.path) ?? found[0]!;
    setActivePath(target.path);
    if (target.lines[0]! > CODE_LINE_CAP) expand(target.path);
  };

  const nextHit = () => {
    if (hitLines.length === 0 || !active) return;
    const next = (hitIndex + 1) % hitLines.length;
    setHitIndex(next);
    if (hitLines[next]! > CODE_LINE_CAP) expand(active.path);
  };

  // Scroll the current hit into view whenever the target changes.
  const currentHitLine = hitLines[Math.min(hitIndex, hitLines.length - 1)];
  React.useEffect(() => {
    if (currentHitLine === undefined) return;
    const row = viewerRef.current?.querySelector<HTMLElement>(`[data-line="${currentHitLine}"]`);
    row?.scrollIntoView?.({ block: "center" });
  }, [currentHitLine, active?.path, nodeId, shownCount]);

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % codeFiles.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + codeFiles.length) % codeFiles.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = codeFiles.length - 1;
    else return;
    event.preventDefault();
    const file = codeFiles[next]!;
    setActivePath(file.path);
    setHitIndex(0);
    setCopyStatus(null);
    tabRefs.current.get(file.path)?.focus();
  };

  const copy = async () => {
    if (!active) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(displayText);
      setCopyStatus({ ok: true, text: t("deliver.code.copied", { path: active.label ?? active.path }) });
    } catch {
      setCopyStatus({ ok: false, text: t("deliver.code.copyFailed") });
    }
  };


  if (codeFiles.length === 0 || !active) {
    return (
      <p className="lh-hint" data-testid="code-empty">
        {t("deliver.code.empty")}
      </p>
    );
  }

  const show = (path: string) => {
    setActivePath(path);
    setHitIndex(0);
    setCopyStatus(null);
  };
  const nameOf = (path: string) => codeFiles.find((file) => file.path === path)?.label ?? path;
  const noCodeForLayer = nodeId !== "" && matches.length === 0;

  return (
    <div className="lh-code-inspector" data-testid="code-inspector">
      <div className="lh-code-toolbar" ref={toolbarRef}>
        {asList ? (
          <label className="lh-code-layer lh-code-file">
            <span>{t("deliver.code.file")}</span>
            <select className="lh-inspector-input" data-testid="code-file-select" value={active.path} onChange={(event) => show(event.currentTarget.value)}>
              {codeFiles.map((file) => <option key={file.path} value={file.path}>{file.label ?? file.path}</option>)}
            </select>
          </label>
        ) : (
        <div ref={tabRow} role="tablist" aria-label={t("deliver.code.filesAria")} className="lh-code-tabs">
          {codeFiles.map((file, index) => {
            const selected = file.path === active.path;
            return (
              <button
                key={file.path}
                type="button"
                role="tab"
                title={file.path}
                aria-label={file.label ?? file.path}
                id={`code-tab-${index}`}
                aria-selected={selected}
                aria-controls="code-viewer"
                tabIndex={selected ? 0 : -1}
                data-testid={`code-tab-${file.kind}`}
                ref={(element) => {
                  if (element) tabRefs.current.set(file.path, element);
                  else tabRefs.current.delete(file.path);
                }}
                onClick={() => show(file.path)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                {onePiece(file.label ?? file.path)}
              </button>
            );
          })}
        </div>
        )}
        <label className="lh-code-layer">
          <span>{t("deliver.code.layerLabel")}</span>
          <select
            className="lh-inspector-input"
            data-testid="code-layer-select"
            value={nodeId}
            title={layers.find((item) => item.id === nodeId)?.name}
            onChange={(event) => selectLayer(event.currentTarget.value)}
          >
            <option value="">{t("deliver.code.layerNone")}</option>
            {layers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name || t("review.layer.unnamed")}
              </option>
            ))}
          </select>
        </label>
        {hitLines.length > 1 ? (
          <Button variant="ghost" data-testid="code-next-hit" onClick={nextHit}>
            {t("deliver.code.next")}
          </Button>
        ) : null}
        <Button variant="ghost" data-testid="code-copy" onClick={() => void copy()}>
          {t("deliver.code.copy")}
        </Button>
      </div>
      <CodeUnitsControls />
      {unitsChanged ? (
        <p className="lh-hint lh-code-meta" data-testid="code-units-showing">
          {units.scale !== 1
            ? t("deliver.code.showingScale", { color: codeColorLabel(units.color), unit: units.unit, scale: units.scale })
            : t("deliver.code.showing", { color: codeColorLabel(units.color), unit: units.unit })}
        </p>
      ) : null}
      {(active.kind === "css" || active.kind === "html" || active.kind === "tsx") && cssClamped ? (
        <p className="lh-hint lh-code-meta" data-testid="code-css-only">{t("deliver.code.cssOnly")}</p>
      ) : null}
      <p className="lh-hint lh-code-meta" data-testid="code-status" role="status">
        {copyStatus
          ? copyStatus.text
          : noCodeForLayer
            ? t("deliver.code.layerNoCode", { name: layerLabel })
            : nodeId
              ? t("deliver.code.found", {
                  name: layerLabel,
                  path: active.label ?? active.path,
                  count: hitLines.length,
                  files: matches.map((match) => nameOf(match.path)).join(", "),
                })
              : t("deliver.code.lineCount", { count: lines.length })}
      </p>
      {copyStatus && !copyStatus.ok ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="code-copy-error">
          {copyStatus.text}
        </p>
      ) : null}
      <div
        id="code-viewer"
        role={phone ? undefined : "tabpanel"}
        aria-labelledby={phone ? undefined : `code-tab-${Math.max(0, codeFiles.indexOf(active))}`}
        className="lh-code-viewer"
        data-testid="code-viewer"
        data-path={active.path}
        ref={viewerRef}
      >
        <div
          role="region"
          tabIndex={0}
          aria-label={t("deliver.code.regionAria", { path: active.label ?? active.path })}
          className="lh-code-scroll"
          data-testid="code-scroll"
        >
          <pre className="lh-code">
            <code>
              {lines.slice(0, shownCount).map((line, index) => {
                const number = index + 1;
                const hit = hitSet.has(number);
                return (
                  <span
                    key={number}
                    className={hit ? "lh-code-line lh-code-line--hit" : "lh-code-line"}
                    data-line={number}
                    data-hit={hit ? "true" : undefined}
                    data-current={hit && number === currentHitLine ? "true" : undefined}
                  >
                    <span className="lh-code-ln" aria-hidden="true">
                      {number}
                    </span>
                    <span className="lh-code-text">
                      {hit ? <span className="lh-sr-only">{t("deliver.code.hitMarker")}</span> : null}
                      {hit
                        ? segmentLine(line, active.kind, nodeId).map((segment, at) =>
                            segment.hit ? (
                              <mark key={at} data-code-hit="true">
                                {segment.text}
                              </mark>
                            ) : (
                              <React.Fragment key={at}>{wholeWords(segment.text)}</React.Fragment>
                            ),
                          )
                        : (colors?.[index] ?? [{ text: line, color: undefined }]).map((part, at) =>
                            part.color ? (
                              <span key={at} data-color={part.color}>
                                {wholeWords(part.text)}
                              </span>
                            ) : (
                              <React.Fragment key={at}>{wholeWords(part.text)}</React.Fragment>
                            ),
                          )}
                      {"\n"}
                    </span>
                  </span>
                );
              })}
            </code>
          </pre>
        </div>
        {shownCount < lines.length ? (
          <div className="lh-code-cap">
            <span data-testid="code-capped">{t("deliver.code.capped", { shown: shownCount })}</span>
            <Button variant="ghost" size="compact" data-testid="code-show-all" onClick={() => expand(active.path)}>
              {t("deliver.code.showAll")}
            </Button>
          </div>
        ) : null}
      </div>
      {nodeCss && nodeId ? <DeliverInspectCss entry={nodeCss[nodeId]} label={layerLabel} tokenNames={tokenNames} /> : null}
    </div>
  );
}
