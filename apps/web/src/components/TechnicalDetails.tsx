import { useI18n } from "../i18n/index.ts";

/** Developer text (an error message, an artifact diagnostic) kept behind a disclosure, never as the headline. */
export function TechnicalDetails({ text, className, testId }: { text: string; className?: string; testId?: string }) {
  const { t } = useI18n();
  return (
    <details data-testid={testId} className={className ? `lh-technical-details ${className}` : "lh-technical-details"}>
      <summary>{t("state.technicalDetails")}</summary>
      <pre>{text}</pre>
    </details>
  );
}
