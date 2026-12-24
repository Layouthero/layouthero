import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "./Button";
import { useI18n } from "../i18n/index.ts";

export interface ThemeToggleProps {
  theme: "light" | "dark";
  onToggle: () => void;
  "aria-label"?: string;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ theme, onToggle, "aria-label": ariaLabelProp }) => {
  const { t } = useI18n();
  const ariaLabel = ariaLabelProp ?? t("theme.toggleAria");
  return (
    <Button variant="ghost" size="compact" onClick={onToggle} aria-label={ariaLabel} aria-pressed={theme === "dark"}>
      {theme === "dark" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
      <span className="visually-hidden">{theme === "dark" ? t("theme.switchLight") : t("theme.switchDark")}</span>
    </Button>
  );
};
