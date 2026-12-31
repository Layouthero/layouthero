import { useI18n } from "../i18n/index.ts";
import { shortList } from "../i18n/shownName.ts";

/** What deleting a variable changes beyond the variable: layers that will look different, and what copies may change from now on. */
export function TokenDeletionNotes({ changed, allowed }: { changed: readonly string[]; allowed: readonly string[] }) {
  const { t } = useI18n();
  return (
    <>
      {changed.length > 0 ? <p>{t("library.deleteToken.changes", { layers: shortList(changed) })}</p> : null}
      {allowed.length > 0 ? <p>{t("library.deleteToken.allows", { layers: shortList(allowed) })}</p> : null}
    </>
  );
}
