import * as React from "react";
import { X } from "lucide-react";
import { Button } from "./Button";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../preferences";
import { formatShortcut } from "../editor/commands.ts";
import { useI18n } from "../i18n/index.ts";

export const ONBOARDING_STORAGE_KEY = "layouthero:onboarding-dismissed-v1";
export const ONBOARDING_CHANGED_EVENT = "layouthero:onboarding-changed";

/** Set while someone who has more than a few projects has asked for the hints again in the help. */
let askedAgain = false;

export function resetOnboardingHints(): void {
  askedAgain = true;
  safeStorageRemove(ONBOARDING_STORAGE_KEY);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ONBOARDING_CHANGED_EVENT));
  }
}

export interface TutorialPanelProps {
  step: number;
  totalSteps: number;
  title: string;
  body: string;
  onNext: () => void;
  onSkip: () => void;
}

interface OnboardingHintsProps {
  onDismiss: () => void;
  /** A person with a few projects knows their way: the hints come back only when they ask for them. */
  newcomer?: boolean;
  /** For tests; the platform of the browser otherwise. */
  platform?: string;
  tutorial?: TutorialPanelProps | null;
}

export const OnboardingHints: React.FC<OnboardingHintsProps> = ({
  onDismiss,
  newcomer = true,
  platform,
  tutorial,
}) => {
  const [dismissed, setDismissed] = React.useState<boolean | null>(null);
  const [asked, setAsked] = React.useState(askedAgain);
  const { t } = useI18n();

  React.useEffect(() => {
    const sync = () => {
      setDismissed(safeStorageGet(ONBOARDING_STORAGE_KEY) === "1");
      setAsked(askedAgain);
    };
    sync();
    window.addEventListener(ONBOARDING_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ONBOARDING_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const dismissAll = () => {
    safeStorageSet(ONBOARDING_STORAGE_KEY, "1");
    askedAgain = false;
    setDismissed(true);
    window.dispatchEvent(new Event(ONBOARDING_CHANGED_EVENT));
    onDismiss();
  };

  if (tutorial) {
    const isLast = tutorial.step >= tutorial.totalSteps - 1;
    return (
      <div className="lh-onboarding-hints lh-tutorial" role="region" aria-label={t("tutorial.aria")}>
        <div className="lh-onboarding-hint">
          <p className="lh-tutorial-progress">
            {t("tutorial.progress", { current: tutorial.step + 1, total: tutorial.totalSteps })}
          </p>
          <h2 className="lh-onboarding-title">{tutorial.title}</h2>
          <p className="lh-onboarding-body">{tutorial.body}</p>
          <div className="lh-onboarding-actions">
            <Button variant="primary" size="compact" onClick={tutorial.onNext}>
              {isLast ? t("tutorial.finish") : t("tutorial.next")}
            </Button>
            {/* One way out: Help goes on from this step at any time. */}
            {isLast ? null : (
              <Button variant="ghost" size="compact" onClick={tutorial.onSkip} aria-label={t("tutorial.skip")} title={t("tutorial.skipTitle")}>
                <span className="lh-tutorial-skip-word">{t("tutorial.skip")}</span>
                <X className="lh-tutorial-skip-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (dismissed || (!newcomer && !asked)) return null;

  return (
    <div className="lh-onboarding-hints" role="region" aria-label={t("onboarding.aria")}>
      <div className="lh-onboarding-hint">
        <h2 className="lh-onboarding-title">{t("onboarding.welcomeTitle")}</h2>
        <p className="lh-onboarding-body">
          {t("onboarding.welcomeBody")}
        </p>
        <div className="lh-onboarding-actions">
          <Button variant="ghost" size="compact" onClick={dismissAll}>
            {t("onboarding.dismiss")}
          </Button>
        </div>
      </div>

      <div className="lh-onboarding-hint">
        <h2 className="lh-onboarding-title">{t("onboarding.shortcutsTitle")}</h2>
        <p className="lh-onboarding-body">
          {t("onboarding.shortcutsBody", { palette: formatShortcut("Mod+K", platform) ?? "", undo: formatShortcut("Mod+Z", platform) ?? "" })}
        </p>
      </div>

      <div className="lh-onboarding-hint">
        <h2 className="lh-onboarding-title">{t("onboarding.themeTitle")}</h2>
        <p className="lh-onboarding-body">
          {t("onboarding.themeBody")}
        </p>
      </div>
    </div>
  );
};

OnboardingHints.displayName = "OnboardingHints";
