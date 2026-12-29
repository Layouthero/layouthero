import * as React from "react";
import { BookOpen, Info, MessageSquareWarning, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { Drawer } from "./Drawer";
import { Button } from "./Button";
import { formatShortcut, KEYMAP_ENTRIES, needsNoSelection, stripBindingHint } from "../editor/commands";
import { CANVAS_GESTURES, heldKeys } from "../editor/helpShortcuts.ts";
import { resolveBinding } from "../editor/keymap.ts";
import { keymapGroup } from "../editor/keymapGroups.ts";
import { useKeymap, useNudge } from "../preferences.ts";
import type { TutorialStatus } from "../tutorial";
import { resetOnboardingHints } from "./OnboardingHints";
import { SourceLink } from "./SourceLink";
import { NoticesLink } from "./NoticesLink";
import { TechnicalDetails } from "./TechnicalDetails.tsx";
import { formatLocaleNumber } from "../i18n/format.ts";
import { translateNow, useI18n } from "../i18n/index.ts";
import { currentBuildIdentity, currentBuildVersion } from "../product/buildIdentity";

export interface HelpTutorialControls {
  status: TutorialStatus | "not-started";
  step: number;
  totalSteps: number;
  onResume: () => void;
}

interface HelpDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLElement | null>;
  tutorial?: HelpTutorialControls | null;
  /** GO11: opens the support form (the caller closes the drawer first). */
  onReportProblem?: () => void;
}

function tutorialStatusText(tutorial: HelpTutorialControls): string {
  switch (tutorial.status) {
    case "paused":
      return translateNow("help.tutorialStatus.paused", { step: tutorial.step + 1, total: tutorial.totalSteps });
    case "active":
      return translateNow("help.tutorialStatus.active", { step: tutorial.step + 1, total: tutorial.totalSteps });
    case "completed":
      return translateNow("help.tutorialStatus.completed");
    case "skipped":
      return translateNow("help.tutorialStatus.skipped");
    default:
      return translateNow("help.tutorialStatus.other");
  }
}

function tutorialActionLabel(status: HelpTutorialControls["status"]): string {
  if (status === "paused" || status === "active") return translateNow("help.tutorialResume");
  if (status === "completed") return translateNow("help.tutorialRestart");
  return translateNow("help.tutorialStart");
}

export const HelpDrawer: React.FC<HelpDrawerProps> = ({ isOpen, onClose, triggerRef, tutorial, onReportProblem }) => {
  const { t, locale } = useI18n();
  const buildIdentity = currentBuildIdentity();
  const buildIdentityText =
    buildIdentity.identity === "official"
      ? t("build.identity.official")
      : t("build.identity.unofficial");
  const keymap = useKeymap();
  const steps = useNudge();
  /** Every command with a key, with the keys this person has. The arrows are one row, with the mouse. */
  const commands = (group: ReturnType<typeof keymapGroup>) =>
    KEYMAP_ENTRIES.filter((entry) => keymapGroup(entry.id) === group).flatMap((entry) => {
      const binding = resolveBinding(entry.id, entry.defaultShortcut, keymap);
      const keys = formatShortcut(binding);
      const label = stripBindingHint(t(entry.label));
      const name = needsNoSelection(entry.id, binding) ? t("help.keys.nothingSelected", { name: label }) : label;
      return keys ? [{ id: entry.id, name, keys }] : [];
    });
  const held = heldKeys();
  const groups = [
    { id: "tools", title: t("prefs.keys.group.tools"), rows: commands("tools") },
    { id: "canvas", title: t("help.group.canvas"), rows: CANVAS_GESTURES.map((id) => ({ id, name: t(`help.gesture.${id}`, { small: formatLocaleNumber(steps.small, locale), big: formatLocaleNumber(steps.big, locale) }), keys: t(`help.gesture.${id}.how`, held) })) },
    { id: "layers", title: t("prefs.keys.group.layers"), rows: commands("layers") },
    { id: "edit", title: t("prefs.keys.group.edit"), rows: commands("edit") },
    { id: "view", title: t("prefs.keys.group.view"), rows: commands("view") },
  ];

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title={t("help.title")}
      triggerRef={triggerRef}
      drawerId="help-drawer"
    >
      <section className="lh-help-section">
        <h3 className="lh-help-section-title">{t("help.headingOnboarding")}</h3>
        <ul className="lh-help-links">
          <li>
            <Link to="/starter-materials" onClick={onClose} data-testid="help-starter-materials-link">
              <BookOpen size={16} aria-hidden="true" />
              {t("help.starterMaterials")}
            </Link>
          </li>
          <li>
            <Link to="/product" onClick={onClose} data-testid="help-product-link">
              <Info size={16} aria-hidden="true" />
              {t("help.productPage")}
            </Link>
          </li>
          <li>
            <button
              type="button"
              onClick={() => {
                resetOnboardingHints();
                onClose();
              }}
            >
              <RotateCcw size={16} aria-hidden="true" />
              {t("help.restoreHints")}
            </button>
          </li>
          {onReportProblem ? (
            <li>
              <button type="button" onClick={onReportProblem}>
                <MessageSquareWarning size={16} aria-hidden="true" />
                {t("supportForm.open")}
              </button>
            </li>
          ) : null}
        </ul>
      </section>

      {tutorial && (
        <section className="lh-help-section">
          <h3 className="lh-help-section-title">{t("help.tutorialTitle")}</h3>
          <p className="lh-help-hint" data-testid="help-tutorial-status">
            {tutorialStatusText(tutorial)}
          </p>
          <Button variant="primary" size="compact" onClick={tutorial.onResume}>
            {tutorialActionLabel(tutorial.status)}
          </Button>
        </section>
      )}

      <section className="lh-help-section">
        <h3 className="lh-help-section-title">{t("help.headingShortcuts")}</h3>
        <p className="lh-help-hint">
          {t("help.paletteHint", { shortcut: formatShortcut(resolveBinding("palette", "Mod+K", keymap)) ?? "" })}{" "}
          <Link to="/settings/preferences" onClick={onClose}>{t("help.changeShortcuts")}</Link>
        </p>
        <div className="lh-help-shortcuts-grid">
          {groups.map((group) => (
            <div key={group.id} data-testid={`help-keys-${group.id}`}>
              <h4 className="lh-help-group-title">{group.title}</h4>
              <ul className="lh-help-shortcut-list">
                {group.rows.map((row) => (
                  <li key={row.id} className="lh-help-shortcut-item">
                    <span className="lh-help-shortcut-label">{row.name}</span>
                    <kbd className="lh-kbd">{row.keys}</kbd>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="lh-help-section">
        <h3 className="lh-help-section-title">{t("help.headingAbout")}</h3>
        <p className="lh-help-hint">
          {t("help.aboutBody1")}
        </p>
        <p className="lh-help-hint">
          {t("help.aboutBody2")}
        </p>
        <p className="lh-help-hint" data-testid="help-version">
          {t("help.version", { version: currentBuildVersion() })}
        </p>
        <p className="lh-help-hint" data-testid="help-build-identity">
          {t("build.identity.label")}: {buildIdentityText}
        </p>
        {buildIdentity.reasons.length > 0 ? <TechnicalDetails text={buildIdentity.reasons.join(", ")} /> : null}
        <p className="lh-help-hint">
          <SourceLink />
        </p>
        <p className="lh-help-hint">
          <NoticesLink />
        </p>
      </section>
    </Drawer>
  );
};

HelpDrawer.displayName = "HelpDrawer";
