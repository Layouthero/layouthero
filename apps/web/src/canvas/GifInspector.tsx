import * as React from "react";
import { gifInfo, type Document } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { assetUsages } from "../components/assetUsages.ts";

export interface GifInspectorProps {
  /** The document, for how many layers use this picture. */
  document: Document;
  /** SHA-256 of the stored GIF. */
  hash: string;
  /** The stored bytes; without them the line cannot be written. */
  bytes?: Uint8Array;
  /** Whether the picture is in `animated_pictures`. */
  playing: boolean;
  disabled: boolean;
  onToggle: (playing: boolean) => void;
}

/** The one line a moving picture gets, and the switch that plays it in Play and on the website. */
export const GifInspector: React.FC<GifInspectorProps> = ({ document, hash, bytes, playing, disabled, onToggle }) => {
  const { t, tCount, locale } = useI18n();
  const info = React.useMemo(() => (bytes ? gifInfo(bytes) : null), [bytes]);
  const usages = React.useMemo(() => assetUsages(document).get(hash)?.length ?? 0, [document, hash]);
  if (!info || info.frames < 2) return null;
  return (
    <div className="lh-gif-inspector">
      <p className="lh-inspector-hint">{tCount("gif.info", info.frames, { duration: formatLocaleNumber(info.duration_ms / 1000, locale) })}</p>
      <label className="lh-surface-check">
        <input type="checkbox" role="switch" aria-checked={playing} checked={playing} disabled={disabled} onChange={(event) => onToggle(event.currentTarget.checked)} />
        {t("gif.plays")}
      </label>
      {usages > 1 ? <p className="lh-inspector-hint">{tCount("gif.usedOn", usages)}</p> : null}
    </div>
  );
};
