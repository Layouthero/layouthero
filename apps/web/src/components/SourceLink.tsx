import * as React from "react";
import { useI18n } from "../i18n/index.ts";

// SE02 — visible source link (AGPL §13). A deployment sets VITE_SOURCE_OFFER_URL
// to the exact deployed revision's source tree; without it the link falls back
// to the public repository. The release source offer record
// (@layouthero/platform sourceOffer) carries the exact SHA, archive and build
// instructions for the deployed version.
const REPOSITORY_URL = "https://github.com/layouthero/layouthero";

export function sourceOfferUrl(): string {
  const configured = import.meta.env.VITE_SOURCE_OFFER_URL;
  if (typeof configured === "string" && configured.startsWith("https://")) {
    return configured;
  }
  return REPOSITORY_URL;
}

export const SourceLink: React.FC = () => {
  const { t } = useI18n();
  return (
  <a
    className="lh-help-source-link"
    href={sourceOfferUrl()}
    target="_blank"
    rel="noopener noreferrer"
  >
    {t("sourceLink.label")}
  </a>
  );
};

SourceLink.displayName = "SourceLink";
