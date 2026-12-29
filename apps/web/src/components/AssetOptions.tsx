import * as React from "react";
import type { Document } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { Asset } from "./AssetPanel.tsx";
import { assetNames } from "./assetNames.ts";
import { assetUsages } from "./assetUsages.ts";

/** The pictures of the project as choices of a list, under the names the Assets panel gives them. A font is no picture. */
export const AssetOptions: React.FC<{ document: Document; assets: readonly Asset[] }> = ({ document, assets }) => {
  const { t } = useI18n();
  const pictures = React.useMemo(() => assets.filter((asset) => asset.mime_type.startsWith("image/")), [assets]);
  const names = React.useMemo(() => assetNames(pictures, assetUsages(document), (n) => t("assets.unnamed", { n })), [pictures, document, t]);
  return (
    <>
      {pictures.map(({ sha256 }) => (
        <option key={sha256} value={sha256}>{names.get(sha256)}</option>
      ))}
    </>
  );
};
