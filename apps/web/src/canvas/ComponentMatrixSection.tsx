import * as React from "react";
import { Plus } from "lucide-react";
import { effectiveArtworkTheme, type Component, type Document } from "@layouthero/core";
import { buildComponentMatrix, type ComponentMatrixCell } from "./componentMatrix.ts";
import type { MatrixRenderVariant } from "./matrixRender.ts";
import {
  matrixImageKey,
  useMatrixRenders,
  type MatrixImageState,
  type MatrixRenderLoader,
} from "./useMatrixRenders.ts";
import { LeftOutMark } from "../components/LeftOutNote.tsx";
import { dragSource } from "./libraryDrag.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type MessageKey } from "../i18n/index.ts";

export interface ComponentMatrixSectionProps {
  document: Document;
  component: Component;
  onInsertExample: (
    component: Component,
    combination: Record<string, string>,
    longLabel: boolean,
  ) => boolean;
  /** Renderer used for the previews; defaults to the canvas WASM renderer. */
  loadRenderer?: MatrixRenderLoader;
  assetUrls?: Readonly<Record<string, string>>;
}

interface LastInserted {
  label: string;
  longLabel: boolean;
  via: "keyboard" | "pointer";
  ok: boolean;
}

export const ComponentMatrixSection: React.FC<ComponentMatrixSectionProps> = ({
  document,
  component,
  onInsertExample,
  loadRenderer,
  assetUrls,
}) => {
  const { t, locale } = useI18n();
  /** The list shows the looks in the theme that is chosen above it for the whole library. */
  const theme = effectiveArtworkTheme(document);
  const cells = React.useMemo(
    () => buildComponentMatrix(document, component),
    [document, component],
  );
  const renders = useMatrixRenders({ document, component, cells, loadRenderer, assetUrls });
  const imageFor = (cell: ComponentMatrixCell, variant: MatrixRenderVariant["id"]): MatrixImageState =>
    renders.renderer === "ready"
      ? (renders.images[matrixImageKey(cell, variant)] ?? { status: "loading" })
      : renders.renderer === "unavailable"
        ? { status: "error", message: renders.message }
        : { status: "loading" };
  const figure = (cell: ComponentMatrixCell, variant: MatrixRenderVariant["id"], caption?: string) => {
    const image = imageFor(cell, variant);
    return (
      <figure
        key={variant}
        className="lh-component-matrix-render"
        data-render={variant}
        data-render-status={image.status}
      >
        {image.status === "ready" ? (
          <img
            src={image.src}
            width={image.width}
            height={image.height}
            alt={caption ? `${cell.label}: ${caption}` : cell.label}
            draggable={false}
          />
        ) : (
          <span className="lh-inspector-hint" role="status">
            {image.status === "loading"
              ? t("matrix.render.loading")
              : image.status === "skipped"
                ? t(`matrix.render.skipped.${image.reason}` as MessageKey)
                : t("matrix.render.failed")}
          </span>
        )}
        {image.status === "ready" ? <LeftOutMark names={image.leftOut} /> : null}
        {caption ? <figcaption>{caption}</figcaption> : null}
      </figure>
    );
  };
  const [lastInserted, setLastInserted] = React.useState<LastInserted | null>(null);

  React.useEffect(() => {
    setLastInserted(null);
  }, [component.id.value]);

  const activate = React.useCallback(
    (
      cell: ComponentMatrixCell,
      longLabel: boolean,
      via: "keyboard" | "pointer",
    ) => {
      const ok = onInsertExample(component, cell.combination, longLabel);
      setLastInserted({ label: cell.label, longLabel, via, ok });
    },
    [component, onInsertExample],
  );

  /** The values in the order of the axes; the names of the axes are in the title. */
  const shortLabel = (cell: ComponentMatrixCell) =>
    (component.variant_axes ?? []).map((axis) => cell.combination[axis.name]).filter(Boolean).join(" · ") || t("matrix.single");
  /** How large the component is in this look, as it was drawn, without the ground around it. */
  const sizeOf = (cell: ComponentMatrixCell): string | null => {
    const image = imageFor(cell, "light");
    if (image.status !== "ready") return null;
    // Rounded as beside a selection, so that one component has one size everywhere.
    const [width, height] = image.own.map((side) => formatLocaleNumber(Math.round(side), locale));
    return `${width} × ${height}`;
  };
  const supportedCount = cells.filter((cell) => cell.supported).length;
  const disallowedCount = cells.length - supportedCount;

  return (
    <section
      className="lh-component-matrix"
      data-testid="component-matrix"
      aria-label={t("matrix.aria")}
    >
      <div className="lh-component-matrix-head">
        <h3>{t("matrix.title")}</h3>
        <p className="lh-inspector-hint" data-testid="component-matrix-summary">
          {t("matrix.summary", {
            supported: supportedCount,
            disallowed: disallowedCount > 0 ? t("matrix.disallowedSuffix", { count: disallowedCount }) : "",
          })}
        </p>
      </div>

      {renders.renderer === "unavailable" ? (
        <p className="lh-inspector-status lh-inspector-status--error" role="alert" data-testid="component-matrix-render-status">
          {t("matrix.render.unavailable", { message: renders.message })}
        </p>
      ) : null}

      <div className="lh-component-matrix-grid">
        {cells.map((cell) => {
          if (!cell.supported) {
            return (
              <div
                key={cell.label}
                className="lh-component-matrix-cell lh-component-matrix-cell--disallowed"
                data-testid="component-matrix-cell"
                data-supported="false"
                data-combination={cell.label}
                role="note"
              >
                <strong>{t("matrix.disallowed", { label: cell.label })}</strong>
                <p className="lh-inspector-hint" data-testid="component-matrix-reason">
                  {cell.error ?? t("matrix.noRule")}
                </p>
              </div>
            );
          }
          return (
            <article
              key={cell.label}
              className="lh-component-matrix-cell"
              data-testid="component-matrix-cell"
              data-supported="true"
              data-combination={cell.label}
            >
              <div
                {...dragSource({ componentId: component.id.value, variant: cell.combination })}
                className="lh-component-matrix-look"
                title={t("complib.dragHint")}
                data-testid="component-matrix-look"
              >
                {figure(cell, theme)}
              </div>
              <div className="lh-component-matrix-cell-foot">
                <strong title={cell.label}>{shortLabel(cell)}</strong>
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--icon lh-component-matrix-insert"
                  data-testid="matrix-insert-standard"
                  aria-label={t("matrix.insertStandardFor", { label: cell.label })}
                  title={t("matrix.insertStandard")}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      activate(cell, false, "keyboard");
                    }
                  }}
                  onClick={() => activate(cell, false, "pointer")}
                >
                  <Plus size={15} aria-hidden="true" />
                </button>
                {sizeOf(cell) ? <span className="lh-component-matrix-size" data-testid="component-matrix-size">{sizeOf(cell)}</span> : null}
              </div>
            </article>
          );
        })}
      </div>

      {supportedCount > 0 ? (
        <details className="lh-component-matrix-more" data-testid="component-matrix-more">
          <summary>{t("matrix.more")}</summary>
          {cells.filter((cell) => cell.supported).map((cell) => (
            <article key={cell.label} data-testid="component-matrix-more-cell" data-combination={cell.label}>
              <h4 title={cell.label}>{shortLabel(cell)}</h4>
              <div
                className="lh-component-matrix-modes"
                data-testid="component-matrix-modes"
                role="group"
                aria-label={t("matrix.modesFor", { label: cell.label })}
              >
                {figure(cell, "light", t("matrix.render.light"))}
                {figure(cell, "dark", t("matrix.render.dark"))}
              </div>
              <div
                className="lh-component-matrix-sizes"
                data-testid="component-matrix-sizes"
                role="group"
                aria-label={t("matrix.sizesFor", { label: cell.label })}
              >
                {figure(cell, "narrow", t("matrix.render.narrow"))}
                {figure(cell, "light", t("matrix.render.standardWidth"))}
                {figure(cell, "wide", t("matrix.render.wide"))}
              </div>
              <p className="lh-component-matrix-long" data-testid="component-matrix-long-label">
                <span>{t("matrix.longLabel")}</span> {cell.longLabel}
              </p>
              <div className="lh-component-matrix-sizes" data-testid="component-matrix-long-render">
                {figure(cell, "long", t("matrix.render.long"))}
              </div>
              <button
                type="button"
                className="lh-inspector-button lh-component-matrix-insert"
                data-testid="matrix-insert-long"
                aria-label={t("matrix.insertLongFor", { label: cell.label })}
                title={cell.hasLongLabelOverride ? cell.longLabel : t("matrix.noOverrideHint")}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    activate(cell, true, "keyboard");
                  }
                }}
                onClick={() => activate(cell, true, "pointer")}
              >
                {t("matrix.insertLong")}
              </button>
            </article>
          ))}
        </details>
      ) : null}

      {lastInserted ? (
        <p
          className={
            lastInserted.ok
              ? "lh-inspector-hint"
              : "lh-inspector-status lh-inspector-status--error"
          }
          role={lastInserted.ok ? "status" : "alert"}
          data-testid="component-matrix-status"
          data-via={lastInserted.via}
        >
          {`${t(lastInserted.ok ? "matrix.inserted" : "matrix.insertFailed")}: ${lastInserted.label}${t(lastInserted.longLabel ? "matrix.kindLong" : "matrix.kindStandard")}`}
        </p>
      ) : null}
    </section>
  );
};
