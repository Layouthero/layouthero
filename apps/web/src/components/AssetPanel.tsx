// Screen 25: Asset browser — M2-02.
// Search assets, preview license and dimensions, place selection.
// Placed node references stable asset ID and license metadata.

import * as React from "react";
import { FileText, Images, Layers2, Trash2 } from "lucide-react";
import { formatBytes } from "./formatBytes.ts";
import { Button } from "./Button";
import { Drawer } from "./Drawer";
import { useI18n } from "../i18n/index.ts";
import type { AssetUsage } from "./assetUsages.ts";
import { assetFormat, assetNames } from "./assetNames.ts";
import { AssetVersions, type AssetVersionHost } from "./AssetVersions.tsx";

export interface Asset {
  id: string;
  sha256: string;
  mime_type: string;
  byte_size: number;
  width?: number;
  height?: number;
  license?: string;
  source?: string;
  url: string; // data URL or blob URL for preview
}

interface AssetPanelProps {
  isOpen: boolean;
  onClose: () => void;
  assets: Asset[];
  onPlace: (asset: Asset) => void;
  onImport: () => void;
  /** Opens the fonts of the project; absent when the project cannot be changed. */
  onManageFonts?: (() => void) | undefined;
  onRemove: (sha256: string) => void;
  /** Layers that use each asset (by SHA-256). Removing a used one is warned about. */
  usages?: ReadonlyMap<string, readonly AssetUsage[]>;
  /** Page whose layers can be selected from the list. */
  currentPageId?: string | undefined;
  onShowUsage?: (nodeId: string) => void;
  /** X.03: versions of a picture; absent when assets are not stored with the project. */
  versions?: AssetVersionHost | undefined;
}

const NO_USAGES: ReadonlyMap<string, readonly AssetUsage[]> = new Map();

export const AssetPanel: React.FC<AssetPanelProps> = ({
  isOpen,
  onClose,
  assets,
  onPlace,
  onImport,
  onManageFonts,
  onRemove,
  usages = NO_USAGES,
  currentPageId,
  onShowUsage,
  versions,
}) => {
  const { t, locale } = useI18n();
  const [search, setSearch] = React.useState("");
  const [view, setView] = React.useState<"grid" | "list">("grid");
  const [versionsOf, setVersionsOf] = React.useState<string | null>(null);

  const names = React.useMemo(() => assetNames(assets, usages, (n) => t("assets.unnamed", { n })), [assets, usages, t]);
  const nameOf = (asset: Asset) => names.get(asset.sha256)!;

  const filtered = assets.filter(
    (a) =>
      !search ||
      a.id.toLowerCase().includes(search.toLowerCase()) ||
      nameOf(a).toLowerCase().includes(search.toLowerCase()) ||
      (a.license ?? "").toLowerCase().includes(search.toLowerCase()) ||
      a.sha256.toLowerCase().includes(search.toLowerCase()),
  );

  if (!isOpen) return null;

  const versioned = assets.find((asset) => asset.sha256 === versionsOf);
  const usageList = (asset: Asset) => {
    const list = usages.get(asset.sha256) ?? [];
    if (list.length === 0) return <p className="lh-asset-meta">{t("assets.unused")}</p>;
    return (
      <details className="lh-asset-usages" data-asset-usages={asset.sha256}>
        <summary>{t("assets.usedIn", { count: list.length })}</summary>
        <ul>
          {list.map((usage) => (
            <li key={`${usage.container}/${usage.nodeId}`}>
              {usage.pageId !== null && usage.pageId === currentPageId ? (
                <button type="button" className="lh-link-button" onClick={() => onShowUsage?.(usage.nodeId)}>
                  {t("assets.usage", { container: usage.container, layer: usage.nodeName })}
                </button>
              ) : (
                <span>{t("assets.usage", { container: usage.container, layer: usage.nodeName })}</span>
              )}
            </li>
          ))}
        </ul>
      </details>
    );
  };

  const card = (asset: Asset) => {
    const name = nameOf(asset);
    const facts = [
      assetFormat(asset.mime_type),
      asset.width && asset.height ? `${asset.width}\u00a0×\u00a0${asset.height}` : null,
      formatBytes(asset.byte_size, locale),
    ];
    return (
      <li key={asset.sha256} className="lh-asset-card" data-asset={asset.id}>
        <div className="lh-asset-thumb">
          {asset.mime_type.startsWith("image/") ? (
            <img src={asset.url} alt="" />
          ) : (
            <FileText size={22} aria-hidden="true" />
          )}
        </div>
        <div className="lh-asset-text">
          <strong title={name}>{name}</strong>
          <p className="lh-asset-meta">{facts.filter(Boolean).join(" · ")}</p>
          {asset.license ? <p className="lh-asset-meta">{t("assets.license", { license: asset.license })}</p> : null}
        </div>
        {usageList(asset)}
        <div className="lh-asset-actions">
          <Button
            variant="ghost"
            size="compact"
            aria-label={t("assets.placeNamed", { id: name })}
            onClick={() => onPlace(asset)}
          >
            {t("assets.place")}
          </Button>
          {versions && (asset.mime_type === "image/png" || asset.mime_type === "image/jpeg") ? (
            <button
              type="button"
              className="lh-asset-icon"
              aria-label={t("assets.versions.openNamed", { id: name })}
              title={t("assets.versions.open")}
              onClick={() => setVersionsOf(asset.sha256)}
            >
              <Layers2 size={15} aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            className="lh-asset-icon lh-asset-icon--danger"
            aria-label={t("assets.removeNamed", { id: name })}
            // Not disabled: a removed asset shows as missing on its layers, and Review reports it.
            title={usages.has(asset.sha256) ? t("assets.removeUsed") : t("assets.remove")}
            onClick={() => onRemove(asset.sha256)}
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </div>
      </li>
    );
  };

  return (
    <Drawer isOpen={isOpen} onClose={onClose} title={t("assets.title")}>
      {versions && versioned ? (
        <AssetVersions asset={versioned} assets={assets} names={names} host={versions} onBack={() => setVersionsOf(null)} />
      ) : (
        <div className="lh-assets">
          <div className="lh-assets-tools">
            <input
              type="text"
              aria-label={t("assets.search")}
              placeholder={t("assets.searchPlaceholder")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="lh-segmented">
              <Button variant="ghost" size="compact" aria-pressed={view === "grid"} onClick={() => setView("grid")}>
                {t("assets.grid")}
              </Button>
              <Button variant="ghost" size="compact" aria-pressed={view === "list"} onClick={() => setView("list")}>
                {t("assets.list")}
              </Button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="lh-assets-empty">
              <Images size={24} aria-hidden="true" />
              <p>{t(search || assets.length > 0 ? "assets.empty" : "assets.none")}</p>
              {search ? <p className="lh-asset-meta">{t("assets.emptyHint")}</p> : null}
            </div>
          ) : (
            <ul className="lh-asset-list" data-view={view} aria-label={t("assets.title")}>
              {filtered.map(card)}
            </ul>
          )}

          <div className="lh-drawer-actions">
            <Button variant="ghost" size="compact" onClick={onClose}>
              {t("assets.close")}
            </Button>
            {onManageFonts ? (
              <Button variant="ghost" size="compact" onClick={onManageFonts}>
                {t("fonts.manage")}
              </Button>
            ) : null}
            <Button variant="primary" size="compact" onClick={onImport}>
              {t("assets.import")}
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
};
