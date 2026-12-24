// AI03 / AI04: what the person knows about one saved model: its limits and its prices. Collapsed in its row of the saved profiles.
import * as React from "react";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { RATE_KEYS, saveAiModelSettings, useAiModelSettings } from "./aiModelSettings.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

export function AiModelSettingsEditor({ profile }: { profile: SavedAiProfile }): React.ReactElement {
  const { t } = useI18n();
  const settings = useAiModelSettings(profile);
  const id = React.useId();
  const limitField = (key: "contextTokens" | "answerTokens", label: string) => (
    <div className="lh-inspector-field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        className="lh-inspector-input"
        type="number"
        min={1}
        step={1}
        value={settings[key] ?? ""}
        onChange={(event) => {
          const { [key]: _previous, ...rest } = settings;
          const value = Math.floor(Number(event.currentTarget.value));
          saveAiModelSettings(profile, value > 0 ? { ...rest, [key]: value } : rest);
        }}
      />
    </div>
  );
  return (
    <details className="lh-technical-details" data-testid={`ai-model-settings-${profile.id}`}>
      <summary>{t("ai.model.summary")}{" "}<span className="lh-sr-only">{profile.name}</span></summary>
      {limitField("contextTokens", t("ai.model.context"))}
      {limitField("answerTokens", t("ai.model.answer"))}
      <p className="lh-inspector-hint">{t("ai.model.limitHint")}</p>
      <PricesForm key={JSON.stringify(settings.prices ?? null)} profile={profile} />
    </details>
  );
}

function PricesForm({ profile }: { profile: SavedAiProfile }): React.ReactElement {
  const { t } = useI18n();
  const settings = useAiModelSettings(profile);
  const { prices } = settings;
  const id = React.useId();
  const [draft, setDraft] = React.useState<Record<string, string>>(() => ({
    date: prices?.date ?? new Date().toISOString().slice(0, 10),
    currency: prices?.currency ?? "",
    ...Object.fromEntries(RATE_KEYS.map((key) => [key, prices?.rates[key]?.toString() ?? ""])),
  }));
  const [note, setNote] = React.useState<{ text: string; error: boolean } | null>(null);
  const field = (key: string, label: string, props: React.ComponentProps<"input">) => (
    <div className="lh-inspector-field" key={key}>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        className="lh-inspector-input"
        value={draft[key]}
        onChange={(event) => {
          const { value } = event.currentTarget;
          setDraft((previous) => ({ ...previous, [key]: value }));
        }}
        {...props}
      />
    </div>
  );
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const rates = Object.fromEntries(RATE_KEYS.filter((key) => draft[key]!.trim() !== "").map((key) => [key, Number(draft[key])]));
    const saved = saveAiModelSettings(profile, { ...settings, prices: { date: draft.date!, currency: draft.currency!, rates } });
    if (!saved) setNote({ text: t("ai.price.invalid"), error: true });
  };
  return (
    <form onSubmit={save} aria-label={t("ai.price.heading")} noValidate>
      <h4>{t("ai.price.heading")}</h4>
      <p className="lh-inspector-hint">{t("ai.price.hint")}</p>
      {field("date", t("ai.price.date"), { type: "date", required: true })}
      {field("currency", t("ai.price.currency"), { maxLength: 12, required: true })}
      {RATE_KEYS.map((key) => field(key, t(`ai.price.${key}`), { type: "number", min: 0, step: "any" }))}
      <div className="lh-editor-actions">
        <Button type="submit" variant="primary" size="compact">
          {t("ai.price.save")}
        </Button>
        {prices ? (
          <Button
            type="button"
            variant="ghost"
            size="compact"
            onClick={() => {
              const { prices: _removed, ...rest } = settings;
              saveAiModelSettings(profile, rest);
            }}
          >
            {t("ai.price.remove")}
          </Button>
        ) : null}
      </div>
      {note ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error">
          {note.text}
        </p>
      ) : prices ? (
        <p role="status" className="lh-inspector-hint">
          {t("ai.price.saved")}
        </p>
      ) : null}
    </form>
  );
}
