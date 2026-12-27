// X.03 — versions of one picture inside the asset browser: make a smaller copy, compare it with
// the original (pixel size, bytes, the whole frame side by side) and choose which one layers use.
import * as React from "react";
import { Fieldset } from "./Fieldset.tsx";
import { sha256Hex, type Document } from "@layouthero/core";
import { Button } from "./Button";
import { useI18n } from "../i18n/index.ts";
import type { Asset } from "./AssetPanel.tsx";
import { formatBytes } from "./formatBytes.ts";
import {
  drawnAtNaturalSize,
  encodeImage,
  jpegOrientation,
  parentOfSource,
  switchVersion,
  versionFamily,
  versionSource,
  type VersionSwitch,
} from "./assetVersions.ts";

/** What the editor provides so versions can be stored and layers switched. */
export interface AssetVersionHost {
  document: Document;
  bytesOf: (sha256: string) => Uint8Array | undefined;
  /** Stores the bytes as a project asset and returns it; rejects with a readable message. */
  save: (draft: { bytes: Uint8Array; sha256: string; mimeType: "image/png" | "image/jpeg"; license?: string; source: string }) => Promise<Asset>;
  /** Applies the switch as one command batch. Returns the refusal message, or null. */
  apply: (change: VersionSwitch) => string | null;
}

const SIDES = [2048, 1600, 1200, 800, 400];
const QUALITIES = [0.92, 0.82, 0.65];

interface Preview {
  bytes: Uint8Array;
  sha256: string;
  url: string;
  width: number;
  height: number;
}

function dataUrl(mimeType: string, bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export const AssetVersions: React.FC<{
  asset: Asset;
  assets: readonly Asset[];
  /** Names of the pictures for people, by SHA-256. */
  names: ReadonlyMap<string, string>;
  host: AssetVersionHost;
  onBack: () => void;
}> = ({ asset, assets, names, host, onBack }) => {
  const { t, locale } = useI18n();
  const heading = React.useRef<HTMLHeadingElement>(null);
  const family = versionFamily(assets, asset.sha256);
  const original = family[0]!;
  const mimeType = original.mime_type as "image/png" | "image/jpeg";
  const shas = new Set(family.map((entry) => entry.sha256));
  const [maxSide, setMaxSide] = React.useState<number | null>(null);
  const [quality, setQuality] = React.useState(QUALITIES[1]!);
  const [preview, setPreview] = React.useState<Preview | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const naturalSize = drawnAtNaturalSize(host.document, shas);
  const originalSide = Math.max(original.width ?? 0, original.height ?? 0);

  React.useEffect(() => heading.current?.focus(), []);

  const usedBy = (sha256: string) => switchVersion(host.document, new Set([sha256]), sha256);
  const describe = (width: number | undefined, height: number | undefined, size: number) =>
    `${width ?? "?"}\u00a0×\u00a0${height ?? "?"} px · ${formatBytes(size, locale)}`;

  const makePreview = async () => {
    const bytes = host.bytesOf(original.sha256);
    setPreview(null);
    setMessage(null);
    if (!bytes) {
      setMessage({ kind: "error", text: t("assets.versions.noBytes") });
      return;
    }
    if (mimeType === "image/jpeg" && jpegOrientation(bytes) !== 1) {
      setMessage({ kind: "error", text: t("assets.versions.rotated") });
      return;
    }
    setBusy(true);
    try {
      const encoded = await encodeImage(bytes, mimeType, naturalSize ? null : maxSide, quality);
      if (encoded.bytes.length >= bytes.length) {
        setMessage({ kind: "error", text: t("assets.versions.notSmaller", { bytes: formatBytes(encoded.bytes.length, locale) }) });
        return;
      }
      setPreview({
        bytes: encoded.bytes,
        sha256: await sha256Hex(encoded.bytes),
        url: dataUrl(mimeType, encoded.bytes),
        width: encoded.width,
        height: encoded.height,
      });
    } catch {
      setMessage({ kind: "error", text: t("assets.versions.cannotEncode") });
    } finally {
      setBusy(false);
    }
  };

  const switchTo = (sha256: string, members: ReadonlySet<string>) => {
    const change = switchVersion(host.document, new Set([...members].filter((value) => value !== sha256)), sha256);
    const refused = change.operations.length > 0 ? host.apply(change) : null;
    setMessage(
      refused
        ? { kind: "error", text: refused }
        : { kind: "ok", text: t("assets.versions.switched", { changed: change.changed, kept: change.kept }) },
    );
  };

  const useSmaller = async () => {
    if (!preview) return;
    setBusy(true);
    setMessage(null);
    try {
      // Identical bytes already stored keep their own record; only the layers move.
      if (!assets.some((entry) => entry.sha256 === preview.sha256)) {
        await host.save({
          bytes: preview.bytes,
          sha256: preview.sha256,
          mimeType,
          ...(original.license ? { license: original.license } : {}),
          source: versionSource(original.sha256, original.source),
        });
      }
      switchTo(preview.sha256, new Set([...shas, preview.sha256]));
      setPreview(null);
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const picture = (label: string, url: string, facts: string, testId: string) => (
    <figure className="lh-asset-compare-side" data-testid={testId}>
      <img src={url} alt={label} />
      <figcaption>
        <strong>{label}</strong>
        <span>{facts}</span>
      </figcaption>
    </figure>
  );

  return (
    <div className="lh-asset-versions" data-testid="asset-versions">
      <Button variant="ghost" size="compact" onClick={onBack}>
        {t("assets.versions.back")}
      </Button>
      <h3 ref={heading} tabIndex={-1}>
        {t("assets.versions.title", { id: names.get(original.sha256) ?? "" })}
      </h3>
      {parentOfSource(original.source) ? <p className="lh-hint">{t("assets.versions.originalRemoved")}</p> : null}
      <ul className="lh-asset-version-list">
        {family.map((entry) => {
          const uses = usedBy(entry.sha256);
          const isOriginal = entry === original && !parentOfSource(entry.source);
          return (
            <li key={entry.sha256} data-testid="asset-version" data-sha256={entry.sha256}>
              <img src={entry.url} alt="" />
              <span>
                <strong>{isOriginal ? t("assets.versions.original") : t("assets.versions.copy", { id: names.get(entry.sha256) ?? "" })}</strong>
                <span>{describe(entry.width, entry.height, entry.byte_size)}</span>
                <span>{t("assets.versions.layers", { count: uses.changed + uses.kept })}</span>
              </span>
              <Button
                variant="ghost"
                size="compact"
                data-testid="asset-version-use"
                aria-label={t("assets.versions.useNamed", { id: names.get(entry.sha256) ?? "" })}
                disabled={family.every((other) => other === entry || usedBy(other.sha256).changed === 0)}
                onClick={() => switchTo(entry.sha256, shas)}
              >
                {t("assets.versions.use")}
              </Button>
            </li>
          );
        })}
      </ul>

      <Fieldset className="lh-asset-version-form" disabled={busy}>
        <legend>{t("assets.versions.make")}</legend>
        <label>
          {t("assets.versions.maxSide")}
          <select
            className="lh-inspector-input"
            data-testid="asset-version-side"
            disabled={naturalSize}
            value={naturalSize ? "" : (maxSide ?? "")}
            onChange={(event) => {
              setMaxSide(event.currentTarget.value ? Number(event.currentTarget.value) : null);
              setPreview(null);
            }}
          >
            <option value="">{t("assets.versions.keepSize")}</option>
            {SIDES.filter((side) => side < originalSide).map((side) => (
              <option key={side} value={side}>
                {side} px
              </option>
            ))}
          </select>
        </label>
        {naturalSize ? <p className="lh-hint">{t("assets.versions.naturalSize")}</p> : null}
        {mimeType === "image/jpeg" ? (
          <label>
            {t("assets.versions.quality")}
            <select
              className="lh-inspector-input"
              data-testid="asset-version-quality"
              value={quality}
              onChange={(event) => {
                setQuality(Number(event.currentTarget.value));
                setPreview(null);
              }}
            >
              {QUALITIES.map((value) => (
                <option key={value} value={value}>
                  {Math.round(value * 100)}%
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button variant="ghost" size="compact" data-testid="asset-version-preview" onClick={() => void makePreview()}>
          {t("assets.versions.preview")}
        </Button>
      </Fieldset>

      {preview ? (
        <>
          <div className="lh-asset-compare">
            {picture(t("assets.versions.before"), original.url, describe(original.width, original.height, original.byte_size), "asset-compare-before")}
            {picture(t("assets.versions.after"), preview.url, describe(preview.width, preview.height, preview.bytes.length), "asset-compare-after")}
          </div>
          <p data-testid="asset-compare-saving">
            {t("assets.versions.saving", {
              saved: formatBytes(original.byte_size - preview.bytes.length, locale),
              percent: Math.round((1 - preview.bytes.length / original.byte_size) * 100),
            })}
          </p>
          <Button variant="primary" size="compact" disabled={busy} data-testid="asset-version-apply" onClick={() => void useSmaller()}>
            {t("assets.versions.apply")}
          </Button>
        </>
      ) : null}
      {message ? (
        <p role={message.kind === "error" ? "alert" : "status"} data-testid="asset-version-message">
          {message.text}
        </p>
      ) : null}
    </div>
  );
};
