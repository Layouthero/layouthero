// V5-F11: the line that says "Show only selection" is on, with the way out. It stands over the canvas and over the
// list of layers, so that nobody takes the hidden layers for deleted ones.

import type { Page } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { pluralLayers, useI18n } from "../i18n/index.ts";
import type { Focus } from "./focus.ts";

export function FocusBanner({ page, focus, changedOutside = 0, onShowAll }: {
  page: Page;
  focus: Focus;
  /** Layers changed where nobody looks, so that no work goes unseen. */
  changedOutside?: number;
  onShowAll: () => void;
}) {
  const { t, locale } = useI18n();
  const left = focus.chosen.flatMap((id) => page.nodes.find((node) => node.id.value === id) ?? []);
  const what = left.length === 1 ? left[0]!.name : pluralLayers(left.length, locale);
  return (
    <div className="lh-focus-banner" data-focus-banner="true">
      <span className="lh-focus-banner-words">
        <span className="lh-focus-banner-text">{t("focus.showingOnly", { what })}</span>
        <span className="lh-focus-banner-changed" role="status">
          {changedOutside > 0 ? t("focus.changedOutside", { count: changedOutside }) : ""}
        </span>
      </span>
      <Button variant="ghost" size="compact" type="button" className="lh-focus-banner-leave" onClick={onShowAll}>
        {t("focus.showAll")}
      </Button>
    </div>
  );
}
