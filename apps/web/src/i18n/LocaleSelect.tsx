import * as React from "react";
import { setLayoutStress, setLocale, useI18n, type Locale } from "./index.ts";

export const LocaleSelect: React.FC = () => {
  const { locale, t } = useI18n();
  return (
    <label className="lh-locale-switch">
      <span className="lh-sr-only">{t("prefs.locale.label")}</span>
      <select
        data-testid="locale-switch"
        aria-label={t("prefs.locale.label")}
        value={locale}
        onChange={(event) => {
          const next = event.currentTarget.value;
          if (next === "pl" || next === "en") setLocale(next as Locale);
        }}
      >
        <option value="pl">{t("prefs.locale.pl")}</option>
        <option value="en">{t("prefs.locale.en")}</option>
      </select>
    </label>
  );
};

export const LayoutStressToggle: React.FC = () => {
  const { stress, t } = useI18n();
  return (
    <button
      type="button"
      className="lh-button lh-button--ghost lh-button--compact lh-layout-stress"
      data-testid="layout-stress"
      aria-pressed={stress}
      onClick={() => setLayoutStress(!stress)}
    >
      {stress ? t("layout.stress.off") : t("layout.stress.on")}
    </button>
  );
};
