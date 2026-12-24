import * as React from "react";
import { useI18n } from "../i18n/index.ts";

// SE01 — link to THIRD-PARTY-NOTICES.txt, generated into the build from the production dependency
// trees (scripts/se01/build-notices.mts). It is a precached static file, opened in a new tab.
export const NOTICES_FILE_NAME = "THIRD-PARTY-NOTICES.txt";

export function noticesUrl(): string {
  return `${import.meta.env.BASE_URL}${NOTICES_FILE_NAME}`;
}

export const NoticesLink: React.FC = () => {
  const { t } = useI18n();
  return (
    <a className="lh-help-source-link" href={noticesUrl()} target="_blank" rel="noopener noreferrer" data-testid="help-notices-link">
      {t("help.noticesLink")}
    </a>
  );
};

NoticesLink.displayName = "NoticesLink";
