import { saveFile } from "../support/saveFile.ts";
import * as React from "react";
import { Fieldset } from "../components/Fieldset.tsx";
import { Trash2 } from "lucide-react";
import { formatLocaleNumber } from "../i18n/format.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import {
  deletePoints,
  joinEnds,
  moveNetworkVertex,
  pointCount,
  pointIndex,
  pointType,
  readRuns,
  splitCubic,
  withHandle,
  withPointType,
  type Document,
  type HandleSide,
  type Node,
  type PathPoint,
  type PathRun,
} from "@layouthero/core";
import { networkSvgFile } from "@layouthero/export/src/networkSvg.ts";
import { imageFillUrl } from "@layouthero/export/src/surface.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n } from "../i18n/index.ts";
import { isFlagOn } from "../rollout/flags.ts";
import { Cell, NumberField, Tool } from "./SurfaceInspector.tsx";
import { buildSurfaceCommand, cloneSurface, type SurfaceBuild } from "./surfaceEdit.ts";
import { surfaceWithRuns, type PathChange } from "./pathDoc.ts";
import { PATH_EDIT_LIMIT } from "./pathEdit.ts";
import { drawnPath } from "./drawnPath.ts";
import {
  addBranch,
  fillFace,
  loopOf,
  removeEdge,
  removeVertex,
  setRegionFilled,
  splitEdge,
  surfaceAsNetwork,
  unlistedFaces,
  vertexById,
} from "./networkEdit.ts";
import { setNetworkPart, useNetworkPart, type NetworkPart } from "./networkSelection.ts";

export interface VectorInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  apply: (built: SurfaceBuild) => boolean;
  onError: (message: string) => void;
}

const downloadSvg = (fileName: string, content: string): void => saveFile(fileName, new Blob([content], { type: "image/svg+xml" }));

/** The parts of a path. A long list waits behind its title: the canvas is the place to edit them. */
const Parts: React.FC<{ title: string; count: number; children: React.ReactNode }> = ({ title, count, children }) => {
  const [open] = React.useState(count <= 8);
  return (
    <details className="lh-surface-more" open={open}>
      <summary>
        {title} ({count})
      </summary>
      <ul className="lh-surface-list" aria-label={title}>
        {children}
      </ul>
    </details>
  );
};

/**
 * ED31 curve split and ED30 vector-network edits as lists. New paths come from the pen tool
 * (penTool.tsx); here a stored path gets its ends joined and its points added (split) or deleted.
 * One command per edit, so one undo step each.
 */
export const VectorInspector: React.FC<VectorInspectorProps> = ({ document, node: stored, disabled, apply, onError }) => {
  // A layer of fixed size is listed as it is drawn. One the layout sizes is listed in the px of its `path_box`:
  // splitting and joining come out the same there.
  const node = stored.size_mode.every((mode) => mode === "fixed") ? drawnPath(stored, stored.geometry) : stored;
  const { t, locale } = useI18n();
  const curves = node.surface?.curves ?? [];
  const network = node.surface?.network ?? null;
  const networkEditable = isFlagOn("paint.network");
  const part = useNetworkPart();
  const [connectFrom, setConnectFrom] = React.useState("");
  const [connectTo, setConnectTo] = React.useState("");
  const [svgNotes, setSvgNotes] = React.useState<{ nodeId: string; lines: string[] } | null>(null);
  const [splitDrafts, setSplitDrafts] = React.useState<Record<string, string>>({});
  /** The point whose handle numbers are shown: the fields are made for one point at a time. */
  const [handlesOf, setHandlesOf] = React.useState<number | null>(null);

  const split = (curveId: string) => {
    const parsed = numberDraft(splitDrafts[curveId] ?? formatLocaleNumber(0.5, locale), locale);
    if (Number.isNaN(parsed)) {
      onError(t("surface.error.number"));
      return;
    }
    if (parsed <= 0 || parsed >= 1) {
      onError(t("surface.vector.splitRange"));
      return;
    }
    // A cut adds a point, and a path grows no further than what is edited one by one.
    if (pointCount(readRuns(curves)) >= PATH_EDIT_LIMIT) {
      onError(t("pathEdit.report.full", { limit: PATH_EDIT_LIMIT }));
      return;
    }
    const surface = cloneSurface(node.surface);
    const list = surface.curves ?? [];
    const index = list.findIndex((curve) => curve.id === curveId);
    if (index < 0) {
      onError(t("surface.error.missing"));
      return;
    }
    const halves = splitCubic(list[index]!, parsed);
    if (list.some((curve, i) => i !== index && halves.some((half) => half.id === curve.id))) {
      onError(t("surface.vector.splitIdTaken"));
      return;
    }
    surface.curves = [...list.slice(0, index), ...halves, ...list.slice(index + 1)];
    apply(buildSurfaceCommand(document, node.id.value, surface));
  };

  const runs = readRuns(curves);
  // Numbers stay as they are typed: the list does not move the box, as the canvas does when a point is dragged out.
  const change = (next: PathChange) => apply(buildSurfaceCommand(document, node.id.value, surfaceWithRuns(node.surface, next)));

  // "Join ends" closes the one open part there is; which of several to join is chosen on the canvas.
  const open = runs.flatMap((run, index) => (run.closed ? [] : [index]));
  const joinable =
    open.length === 1
      ? joinEnds(runs, pointIndex(runs, open[0]!, 0), pointIndex(runs, open[0]!, runs[open[0]!]!.points.length - 1))
      : null;
  const join = () => {
    if (!joinable) {
      onError(t("surface.vector.joinNone"));
      return;
    }
    change({ runs: joinable.runs, closed: joinable.run });
  };

  const removePoint = (index: number) => {
    const next = deletePoints(runs, new Set([index]));
    if (!next) {
      onError(t("surface.vector.deletePointMin"));
      return;
    }
    change({ runs: next });
  };

  // Corner <-> smooth, same math as the canvas edit mode (C / Alt+double-click): one command, one undo step.
  const toggleSmooth = (index: number, point: PathPoint) => {
    const next = withPointType(runs, index, pointType(point) === "corner" ? "smooth" : "corner");
    if (!next) {
      onError(t("surface.vector.toggleImpossible"));
      return;
    }
    change({ runs: next });
  };

  // A handle typed in numbers, which is how a segment is bent with the keyboard. The other one follows as the
  // point's type says.
  const setHandle = (run: number, at: number, side: HandleSide, axis: "x" | "y", value: number) => {
    const point = runs[run]!.points[at]!;
    const next: PathRun[] = runs.map((item) => ({ ...item, points: [...item.points] }));
    next[run]!.points[at] = withHandle(point, side, { ...(point[side] ?? point), [axis]: value }, pointType(point));
    return change({ runs: next });
  };

  const points = runs.flatMap((run, r) => run.points.map((point, at) => ({ point, run: r, at, index: pointIndex(runs, r, at) })));
  const shown = (value: number) => formatLocaleNumber(Math.round(value * 100) / 100, locale);

  const editNetwork = (
    change: (current: NonNullable<typeof network>) => NonNullable<typeof network> | null,
    refusal = t("surface.error.missing"),
  ): boolean => {
    if (!networkEditable) return false;
    const surface = cloneSurface(node.surface);
    if (!surface.network) return false;
    const next = change(surface.network);
    if (!next) {
      onError(refusal);
      return false;
    }
    surface.network = next;
    return apply(buildSurfaceCommand(document, node.id.value, surface));
  };

  const isPicked = (kind: NetworkPart["kind"], id: string) => part?.nodeId === node.id.value && part.kind === kind && part.id === id;
  /** Shows the part on the canvas; pressed again it hides it. View state only, no command. */
  const pickButton = (kind: NetworkPart["kind"], id: string, text: string, label: string) => (
    <button
      type="button"
      className="lh-inspector-button"
      aria-label={label}
      aria-pressed={isPicked(kind, id)}
      onClick={() => setNetworkPart(isPicked(kind, id) ? null : { nodeId: node.id.value, kind, id })}
    >
      {text}
    </button>
  );

  const convertible = !network && curves.length > 0 && networkEditable ? surfaceAsNetwork(node.surface!) : null;

  const connectVertices = () => {
    const from = network && vertexById(network, connectFrom);
    const to = network && vertexById(network, connectTo);
    if (!from || !to) {
      onError(t("surface.vector.connectPick"));
      return;
    }
    editNetwork((current) => {
      const branch = addBranch(current, { kind: "vertex", id: connectFrom, point: from }, [], { kind: "vertex", id: connectTo, point: to });
      return branch.ok ? branch.network : null;
    }, t("pen.report.networkDuplicate"));
  };

  const exportSvg = () => {
    const file = networkSvgFile(node, imageFillUrl);
    downloadSvg(`${node.name.replace(/[^\p{L}\p{N}_-]+/gu, "-") || "network"}.svg`, file.content);
    setSvgNotes({ nodeId: node.id.value, lines: file.diagnostics.map((item) => item.message) });
  };

  return (
    <InspectorSection id="vector" title={t("surface.vector.section")} open>
    <section className="lh-surface" aria-label={t("surface.vector.section")}>
      {curves.length > 0 ? (
        <Fieldset className="lh-surface-group" disabled={disabled}>
          <legend>{t("surface.vector.curves")}</legend>
          {/* A longer path is kept whole and not listed: point by point is for paths up to the limit. */}
          {pointCount(runs) > PATH_EDIT_LIMIT ? (
            <p className="lh-inspector-hint">{t("pathEdit.report.tooMany", { n: pointCount(runs), limit: PATH_EDIT_LIMIT })}</p>
          ) : (
          <Parts title={t("surface.vector.curves")} count={curves.length}>
            {curves.map((curve, index) => (
              <li key={curve.id} className="lh-surface-row">
                <span className="lh-surface-index">{t("surface.vector.curve", { n: index + 1 })}</span>
                <LocaleNumberInput
                  inlineError={false}
                  className="lh-inspector-input lh-surface-number"
                                    inputMode="decimal"
                  aria-label={t("surface.vector.splitAt", { n: index + 1 })}
                  value={splitDrafts[curve.id] ?? formatLocaleNumber(0.5, locale)}
                  onChange={(value) => setSplitDrafts((prev) => ({ ...prev, [curve.id]: value }))}
                />
                <button
                  type="button"
                  className="lh-inspector-button"
                  aria-label={t("surface.vector.split", { n: index + 1 })}
                  onClick={() => split(curve.id)}
                >
                  {t("surface.vector.splitShort")}
                </button>
              </li>
            ))}
          </Parts>
          )}
          <button
            type="button"
            className="lh-inspector-button"
            disabled={!joinable}
            onClick={join}
          >
            {t("surface.vector.joinEnds")}
          </button>
          <p className="lh-inspector-hint">{joinable ? t("surface.vector.joinOpen") : t("surface.vector.joinNone")}</p>
          {points.length > 0 && points.length <= PATH_EDIT_LIMIT ? (
            <Parts title={t("surface.vector.points")} count={pointCount(runs)}>
              {points.map(({ point, run, at, index }) => {
                const n = index + 1;
                const smooth = pointType(point) !== "corner";
                const sides: HandleSide[] = [
                  ...(runs[run]!.closed || at > 0 ? ["hin" as const] : []),
                  ...(runs[run]!.closed || at < runs[run]!.points.length - 1 ? ["hout" as const] : []),
                ];
                return (
                  <li key={index} className="lh-surface-row" data-point-index={index}>
                    <span className="lh-surface-index">
                      {t("surface.vector.point", { n })}: {shown(point.x)}, {shown(point.y)}
                      {runs.length > 1 ? ` · ${t("surface.vector.part", { n: run + 1 })}` : ""}
                    </span>
                    <button
                      type="button"
                      className="lh-inspector-button"
                      aria-label={t(smooth ? "surface.vector.makeCorner" : "surface.vector.makeSmooth", { n })}
                      aria-pressed={smooth}
                      data-testid={`point-toggle-smooth-${index}`}
                      onClick={() => toggleSmooth(index, point)}
                    >
                      {t(smooth ? "surface.vector.smoothShort" : "surface.vector.cornerShort")}
                    </button>
                    <Tool label={t("surface.vector.deletePoint", { n })} icon={Trash2} disabled={disabled} onClick={() => removePoint(index)} />
                    <button
                      type="button"
                      className="lh-inspector-button"
                      aria-expanded={handlesOf === index}
                      onClick={() => setHandlesOf(handlesOf === index ? null : index)}
                    >
                      {t("surface.vector.handles", { n })}
                    </button>
                    {handlesOf === index ? (
                    <div className="lh-point-handles">
                      {sides.map((side) =>
                        (["x", "y"] as const).map((axis) => (
                          <Cell key={`${side}-${axis}`} short={`${t(side === "hin" ? "surface.vector.handleIn" : "surface.vector.handleOut")} ${axis.toUpperCase()}`}>
                            <NumberField
                              label={t(side === "hin" ? "surface.vector.handleInAxis" : "surface.vector.handleOutAxis", { n, axis: axis.toUpperCase() })}
                              value={Math.round((point[side] ?? point)[axis] * 100) / 100}
                              disabled={disabled}
                              onInvalid={() => onError(t("surface.error.number"))}
                              onCommit={(value) => setHandle(run, at, side, axis, value)}
                            />
                          </Cell>
                        )),
                      )}
                    </div>
                    ) : null}
                  </li>
                );
              })}
            </Parts>
          ) : null}
          {convertible ? (
            <button type="button" className="lh-inspector-button" onClick={() => apply(buildSurfaceCommand(document, node.id.value, convertible))}>
              {t("surface.vector.toNetwork")}
            </button>
          ) : null}
        </Fieldset>
      ) : null}
      {network ? (
        <Fieldset className="lh-surface-group" disabled={disabled || !networkEditable}>
          <legend>{t("surface.vector.network")}</legend>
          {networkEditable ? null : (
            <p className="lh-inspector-hint" role="status" data-testid="flag-off-paint-network">
              {t("rollout.flagOff.paintNetwork")}
            </p>
          )}
          <Parts title={t("surface.vector.vertices")} count={network.vertices.length}>
            {network.vertices.map((vertex) => (
              <li key={vertex.id} className="lh-surface-row" data-vertex-id={vertex.id}>
                {pickButton("vertex", vertex.id, vertex.id, t("surface.vector.showVertex", { id: vertex.id }))}
                {(["x", "y"] as const).map((axis) => (
                  <Cell key={axis} short={axis.toUpperCase()}>
                    <NumberField
                      label={t("surface.vector.vertexAxis", { id: vertex.id, axis: axis.toUpperCase() })}
                      value={vertex[axis]}
                      disabled={disabled || !networkEditable}
                      onInvalid={() => onError(t("surface.error.number"))}
                      onCommit={(value) =>
                        editNetwork((current) =>
                          moveNetworkVertex(
                            current,
                            vertex.id,
                            axis === "x" ? value : vertex.x,
                            axis === "y" ? value : vertex.y,
                          ),
                        )
                      }
                    />
                  </Cell>
                ))}
                <Tool label={t("surface.vector.deleteVertex", { id: vertex.id })} icon={Trash2} disabled={disabled || !networkEditable} onClick={() => editNetwork((current) => removeVertex(current, vertex.id), t("surface.vector.lastEdge"))} />
              </li>
            ))}
          </Parts>
          <Parts title={t("surface.vector.edges")} count={network.edges.length}>
            {network.edges.map((edge) => (
              <li key={edge.id} className="lh-surface-row" data-edge-id={edge.id}>
                {pickButton("edge", edge.id, `${edge.id}: ${edge.a} → ${edge.b}`, t("surface.vector.showEdge", { id: edge.id, a: edge.a, b: edge.b }))}
                <button
                  type="button"
                  className="lh-inspector-button"
                  aria-label={t("surface.vector.addVertex", { id: edge.id })}
                  onClick={() =>
                    editNetwork((current) => {
                      const a = vertexById(current, edge.a);
                      const b = vertexById(current, edge.b);
                      return a && b ? (splitEdge(current, edge.id, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })?.network ?? null) : null;
                    })
                  }
                >
                  {t("surface.vector.addVertexShort")}
                </button>
                <Tool label={t("surface.vector.deleteEdge", { id: edge.id })} icon={Trash2} disabled={disabled || !networkEditable} onClick={() => editNetwork((current) => removeEdge(current, edge.id), t("surface.vector.lastEdge"))} />
              </li>
            ))}
          </Parts>
          <div className="lh-inspector-rows" role="group" aria-label={t("surface.vector.connect")}>
            {(
              [
                ["surface.vector.connectFrom", connectFrom, setConnectFrom],
                ["surface.vector.connectTo", connectTo, setConnectTo],
              ] as const
            ).map(([label, value, set]) => (
              <label key={label} className="lh-inspector-row">
                <span>{t(label)}</span>
                <select className="lh-inspector-input" value={value} onChange={(event) => set(event.currentTarget.value)}>
                  <option value="">–</option>
                  {network.vertices.map((vertex) => (
                    <option key={vertex.id} value={vertex.id}>
                      {vertex.id}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <button type="button" className="lh-inspector-button" onClick={connectVertices}>
              {t("surface.vector.connect")}
            </button>
          </div>
          <Parts title={t("surface.vector.regions")} count={network.regions.length}>
            {network.regions.map((region) => {
              const closed = loopOf(network, region.edge_ids) !== null;
              const filled = !region.open && closed;
              return (
                <li key={region.id} className="lh-surface-row" data-region-id={region.id}>
                  {pickButton("region", region.id, region.id, t("surface.vector.showRegion", { id: region.id }))}
                  <span>{t(filled ? "surface.vector.regionFilled" : closed ? "surface.vector.regionEmpty" : "surface.vector.regionOpen")}</span>
                  <button
                    type="button"
                    className="lh-inspector-button"
                    disabled={!closed}
                    aria-label={t(filled ? "surface.vector.clearRegion" : "surface.vector.fillRegion", { id: region.id })}
                    onClick={() => editNetwork((current) => setRegionFilled(current, region.id, !filled), t("surface.vector.regionNotClosed"))}
                  >
                    {t(filled ? "surface.vector.clearShort" : "surface.vector.fillShort")}
                  </button>
                </li>
              );
            })}
            {unlistedFaces(network).map((face, index) => (
              <li key={face.edge_ids.join(" ")} className="lh-surface-row" data-unlisted-region={index + 1}>
                <span>{t("surface.vector.areaEmpty", { n: index + 1, edges: face.edge_ids.join(", ") })}</span>
                <button
                  type="button"
                  className="lh-inspector-button"
                  aria-label={t("surface.vector.fillArea", { n: index + 1 })}
                  onClick={() => editNetwork((current) => fillFace(current, face.edge_ids), t("surface.vector.regionNotClosed"))}
                >
                  {t("surface.vector.fillShort")}
                </button>
              </li>
            ))}
          </Parts>
          <p className="lh-inspector-hint">{t("surface.vector.regionsShareFill")}</p>
          {network.regions.some((region) => region.open && !loopOf(network, region.edge_ids)) ? (
            <p className="lh-inspector-hint">{t("surface.vector.openRegions")}</p>
          ) : null}
        </Fieldset>
      ) : null}
      {network && network.edges.length > 0 ? (
        <>
          <button type="button" className="lh-inspector-button" onClick={exportSvg}>
            {t("surface.vector.downloadSvg")}
          </button>
          <p className="lh-inspector-hint" role="status" data-testid="network-svg-status">
            {svgNotes?.nodeId === node.id.value
              ? [t("surface.vector.svgSaved"), ...svgNotes.lines].join(" ")
              : ""}
          </p>
        </>
      ) : null}
    </section>
    </InspectorSection>
  );
};
