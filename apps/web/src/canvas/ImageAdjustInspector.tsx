import * as React from "react";
import {
  type Document,
  type ImageAdjust,
  type Node,
} from "@layouthero/core";
import { InspectorSection } from "./InspectorSection.tsx";
import { useI18n } from "../i18n/index.ts";
import { NumberField } from "../components/NumberField.tsx";
import { Slider } from "../components/Slider.tsx";
import { PICTURE_ACCEPT } from "../components/pictureFile.ts";
import { buildSurfaceCommand, cloneSurface, rgbaToHex, type SurfaceBuild } from "./surfaceEdit.ts";
import { adjustRgbaPixels, getImageDecodeStatus, retryImageDecode, subscribeImageDecode } from "./assetLayers.ts";
import {
  averagePixelColor,
  decodeAssetPixelsInBrowser,
  type AssetPixelDecoder,
  type AssetPixels,
} from "./assetPixels.ts";

export interface ImageAdjustInspectorProps {
  document: Document;
  node: Node;
  disabled: boolean;
  apply: (built: SurfaceBuild) => boolean;
  onError: (message: string) => void;
  /** Data URL of the stored asset behind `node.asset_ref`; absent when the project has no such asset. */
  assetUrl?: string;
  /** Pixel decoder for the preview. Defaults to the browser decoder. */
  decodePixels?: AssetPixelDecoder;
  /** Another picture for this layer; the button is there only with it. */
  onReplace?: (file: File) => Promise<{ ok: boolean; error?: string }>;
  /** What a moving picture says about itself, on top of the section. */
  moving?: React.ReactNode;
}

/** Longest edge, in px, of the decoded preview. */
export const PREVIEW_EDGE = 560;

type PreviewSource =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "undecodable" }
  | { status: "ready"; pixels: AssetPixels };

const NEUTRAL: ImageAdjust = { exposure: 0, saturation: 0, contrast: 0, decode: "ok", last_good: null };

type Param = "exposure" | "saturation" | "contrast";

/** How far the sliders go; the field beside takes any number, as before. Exposure is in stops of light. */
const REACH: Record<Param, number> = { exposure: 3, saturation: 1, contrast: 1 };

/** ED32: non-destructive image adjustments stored on this layer only. `asset_ref` is never touched. */
export const ImageAdjustInspector: React.FC<ImageAdjustInspectorProps> = ({
  document,
  node,
  disabled,
  apply,
  onError,
  assetUrl,
  decodePixels = decodeAssetPixelsInBrowser,
  onReplace,
  moving,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const stored = node.surface?.image_adjust ?? NEUTRAL;
  // What a held slider shows: the field beside it and the small picture below follow, as the canvas does.
  const [held, setHeld] = React.useState<Partial<Record<Param, number>> | null>(null);
  const adjust = React.useMemo(() => (held ? { ...stored, ...held } : stored), [held, stored]);
  // D30: runtime status of this layer's decode (not part of the project).
  const nodeId = node.id.value;
  const decodeStatus = React.useSyncExternalStore(
    subscribeImageDecode,
    () => getImageDecodeStatus(nodeId),
    () => "ok" as const,
  );

  // D06: the preview uses the decoded pixels of the stored asset, never a stand-in colour.
  const [source, setSource] = React.useState<PreviewSource>(() =>
    assetUrl ? { status: "loading" } : { status: "missing" },
  );
  React.useEffect(() => {
    if (!node.asset_ref || !assetUrl) {
      setSource({ status: "missing" });
      return;
    }
    let cancelled = false;
    setSource({ status: "loading" });
    decodePixels(assetUrl, PREVIEW_EDGE).then(
      (pixels) => {
        if (cancelled) return;
        setSource(pixels ? { status: "ready", pixels } : { status: "undecodable" });
      },
      () => {
        if (!cancelled) setSource({ status: "undecodable" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [assetUrl, decodePixels, node.asset_ref]);

  const adjusted = React.useMemo(() => {
    if (source.status !== "ready") return null;
    const rgba = new Uint8ClampedArray(source.pixels.rgba);
    adjustRgbaPixels(rgba, adjust);
    return { width: source.pixels.width, height: source.pixels.height, rgba };
  }, [adjust, source]);
  const sample = adjusted ? averagePixelColor(adjusted.rgba) : null;
  const previewRef = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !adjusted) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    canvas.width = adjusted.width;
    canvas.height = adjusted.height;
    context.putImageData(new ImageData(adjusted.rgba, adjusted.width, adjusted.height), 0, 0);
  }, [adjusted]);

  const fileInput = React.useRef<HTMLInputElement>(null);
  const [reading, setReading] = React.useState(false);
  const replace = async (file: File): Promise<void> => {
    setReading(true);
    const result = await onReplace!(file);
    setReading(false);
    if (!result.ok) onError(result.error ?? t("import.imageInvalid"));
  };

  const commit = (change: (next: ImageAdjust) => void): boolean => {
    const surface = cloneSurface(node.surface);
    const next: ImageAdjust = { ...(surface.image_adjust ?? NEUTRAL) };
    change(next);
    surface.image_adjust = next;
    return apply(buildSurfaceCommand(document, node.id.value, surface));
  };

  const param = (key: Param, label: string) => {
    const change = (value: number) =>
      commit((next) => {
        next[key] = value;
      });
    return (
      <div className="lh-inspector-row lh-inspector-row--slider">
        <NumberField
          id={`${idPrefix}-${key}`}
          label={label}
          value={stored[key]}
          live={adjust[key]}
          step={0.1}
          disabled={disabled}
          onInvalid={() => onError(t("surface.error.number"))}
          onCommit={change}
        />
        <Slider
          label={label}
          value={stored[key]}
          min={-REACH[key]}
          max={REACH[key]}
          step={0.05}
          disabled={disabled}
          onCommit={change}
          onHold={(value) => setHeld(value === null ? null : { [key]: value })}
        />
      </div>
    );
  };

  return (
    <InspectorSection id="image" title={t("surface.image.section")} open>
    <section className="lh-surface" aria-label={t("surface.image.section")}>
      {moving}
      <fieldset className="lh-surface-group" disabled={disabled} aria-label={t("surface.image.params")}>
        {adjusted ? (
          <canvas
            ref={previewRef}
            className="lh-image-adjust-preview"
            data-testid="image-adjust-preview"
            data-preview-size={`${adjusted.width}x${adjusted.height}`}
            role="img"
            aria-label={t("surface.image.previewAria")}
          />
        ) : null}
        {sample ? (
          <p className="lh-sr-only" data-testid="image-adjust-sample">
            {t("surface.image.sample", { color: rgbaToHex(sample) })}
          </p>
        ) : source.status !== "ready" ? (
          <p
            className={
              source.status === "loading"
                ? "lh-inspector-hint"
                : "lh-inspector-status lh-inspector-status--error"
            }
            role="status"
            data-testid="image-adjust-preview-state"
            data-state={source.status}
          >
            {t(
              source.status === "loading"
                ? "surface.image.previewLoading"
                : source.status === "missing"
                  ? "surface.image.previewMissing"
                  : "surface.image.previewUndecodable",
            )}
          </p>
        ) : null}
        {onReplace ? (
          <>
            <button type="button" className="lh-inspector-button lh-image-replace" disabled={disabled || reading} onClick={() => fileInput.current?.click()}>
              {t(reading ? "surface.image.reading" : "surface.image.replace")}
            </button>
            <input
              ref={fileInput}
              type="file"
              hidden
              accept={PICTURE_ACCEPT}
              aria-label={t("surface.image.replaceFile")}
              data-testid="replace-picture-input"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void replace(file);
              }}
            />
          </>
        ) : null}
        <div className="lh-inspector-rows">
          {param("exposure", t("surface.image.exposure"))}
          {param("saturation", t("surface.image.saturation"))}
          {param("contrast", t("surface.image.contrast"))}
        </div>
        {adjust.decode === "interrupted" ? (
          <p className="lh-inspector-status lh-inspector-status--error" role="status">
            {t("surface.image.interrupted", {
              color: adjust.last_good ? rgbaToHex(adjust.last_good) : "—",
            })}
          </p>
        ) : null}
        {decodeStatus === "interrupted" ? (
          <p
            className="lh-inspector-status lh-inspector-status--error"
            role="status"
            data-testid="image-decode-interrupted"
          >
            {t("surface.image.decodeInterrupted")}{" "}
            <button
              type="button"
              className="lh-inspector-button"
              data-testid="image-decode-retry"
              onClick={() => retryImageDecode(nodeId)}
            >
              {t("surface.image.decodeRetry")}
            </button>
          </p>
        ) : null}
        <div className="lh-surface-row">
          <button
            type="button"
            className="lh-inspector-button lh-surface-quiet"
            disabled={disabled || !node.surface?.image_adjust}
            onClick={() => {
              const surface = cloneSurface(node.surface);
              surface.image_adjust = null;
              apply(buildSurfaceCommand(document, node.id.value, surface));
            }}
          >
            {t("surface.image.reset")}
          </button>
        </div>
      </fieldset>
    </section>
    </InspectorSection>
  );
};
