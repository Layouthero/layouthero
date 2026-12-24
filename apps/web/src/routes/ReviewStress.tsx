// X.06 — pseudo-localisation (+40 %) and RTL check: a derived copy of the frames is laid out by the
// real renderer and each text node is reported as fitting or overflowing. The document is not changed.
import * as React from "react";
import { snapshotView, type Document } from "@layouthero/core";
import { analyzeStressLayout, DEFAULT_STRESS_EXPANSION, type StressReport } from "@layouthero/quality";
import { Button } from "../components/Button";
import type { LocalProject } from "../components/LocalProjectContext";
import { ReviewPart } from "./ReviewPart.tsx";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { stressProjector } from "../canvas/layoutProjections.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";

type StressState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "ready"; report: StressReport; names: Map<string, string> }
  | { status: "error"; message: string };

const round = (value: number) => String(Math.round(value * 10) / 10);

export function ReviewStressPanel({ project, document }: { project: LocalProject; document: Document }) {
  const { t } = useI18n();
  const { commands } = project;
  const [state, setState] = React.useState<StressState>({ status: "idle" });
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = React.useCallback(async () => {
    setState({ status: "running" });
    let renderer: Awaited<ReturnType<typeof loadCanvasRenderer>>;
    try {
      renderer = await loadCanvasRenderer();
    } catch {
      if (mounted.current) setState({ status: "error", message: t("review.stress.noRenderer") });
      return;
    }
    try {
      // The live store snapshot is read-only here: only a derived copy is laid out.
      const current = snapshotView(commands.getSnapshot());
      const report = analyzeStressLayout(current, stressProjector(renderer), { expansion: DEFAULT_STRESS_EXPANSION, rtl: true });
      const names = new Map<string, string>();
      for (const page of current.manifest.pages) for (const node of page.nodes) names.set(node.id.value, node.name.trim());
      if (mounted.current) setState({ status: "ready", report, names });
    } catch {
      if (mounted.current) setState({ status: "error", message: t("review.stress.failed") });
    } finally {
      renderer.dispose();
    }
  }, [commands, t]);

  const running = state.status === "running";
  const stale = state.status === "ready" && state.report.documentRevision !== document.manifest.revision;
  return (
    <ReviewPart headingId="stress-check-heading" testId="stress-check" title={t("review.stress.title")} lead={t("review.stress.body")} wanted={state.status !== "idle"}>
      <div className="lh-editor-actions">
        <Button variant="ghost" size="compact" disabled={running} data-testid="stress-run" onClick={() => void run()}>
          {running ? t("review.stress.running") : t("review.stress.run")}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error" data-testid="stress-error">
          {state.message}
        </p>
      ) : null}
      {state.status === "running" ? (
        <p role="status" className="lh-inspector-status">{t("review.stress.running")}</p>
      ) : null}
      {state.status === "ready" ? (
        <StressResult report={state.report} names={state.names} stale={stale} liveRevision={document.manifest.revision} />
      ) : null}
    </ReviewPart>
  );
}

function StressResult({ report, names, stale, liveRevision }: { report: StressReport; names: Map<string, string>; stale: boolean; liveRevision: number }) {
  const { t } = useI18n();
  const layerName = (id: string, fallback: string) => names.get(id) || fallback || t("review.layer.unnamed");
  return (
    <>
      <p data-testid="stress-summary" className="lh-inspector-hint">
        {t("review.stress.summary", {
          revision: report.documentRevision,
          percent: Math.round(report.expansion * 100),
          rtl: t(report.rtl ? "review.stress.rtl.on" : "review.stress.rtl.off"),
          count: report.nodes.length,
          overflow: report.overflowCount,
        })}
      </p>
      {stale ? (
        <p role="status" className="lh-inspector-status" data-testid="stress-stale">
          {t("review.audit.stale", { reportRevision: report.documentRevision, documentRevision: liveRevision })}
        </p>
      ) : null}
      {report.diagnostics.length > 0 ? (
        <p className="lh-hint" data-testid="stress-diagnostics">{t("review.stress.diag", { count: report.diagnostics.length })}</p>
      ) : null}
      {report.nodes.length === 0 ? (
        <p className="lh-hint" data-testid="stress-empty">{t("review.stress.empty")}</p>
      ) : report.overflowCount === 0 ? (
        <p className="lh-hint" data-testid="stress-clean">{t("review.stress.clean")}</p>
      ) : null}
      {report.nodes.length > 0 ? (
        <div className="lh-table-wrap">
          <table className="lh-table" aria-label={t("review.stress.table")} data-testid="stress-table">
            <thead>
              <tr>
                <th scope="col">{t("review.stress.col.layer")}</th>
                <th scope="col">{t("review.stress.col.status")}</th>
                <th scope="col">{t("review.stress.col.detail")}</th>
              </tr>
            </thead>
            <tbody>
              {report.nodes.map((node) => (
                <tr key={node.nodeId} data-testid="stress-row" data-node={node.nodeId} data-status={node.status}>
                  <th scope="row">{layerName(node.nodeId, node.nodeName)}</th>
                  <td>
                    <span className={`lh-severity ${node.status === "overflow" ? "lh-severity--warning" : "lh-severity--info"}`}>
                      {t(`review.stress.status.${node.status}` as MessageKey)}
                    </span>
                  </td>
                  <td>
                    <ul className="lh-finding-layer-list">
                      {node.widths.map((w) => (
                        <li key={w.width}>
                          {w.status === "ok"
                            ? t("review.stress.detailOk", {
                                width: w.width,
                                availW: round(w.available.width),
                                availH: round(w.available.height),
                              })
                            : t("review.stress.detail", {
                                width: w.width,
                                neededW: round(w.needed.width),
                                neededH: round(w.needed.height),
                                availW: round(w.available.width),
                                availH: round(w.available.height),
                                reasons: w.reasons.map((r) => t(`review.stress.reason.${r}` as MessageKey)).join(", "),
                              })}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
