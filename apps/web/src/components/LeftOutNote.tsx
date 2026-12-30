import { TriangleAlert } from "lucide-react";
import { useI18n } from "../i18n/index.ts";

/** How many layers the line names. */
const NAMED = 4;

/** Which layers a picture lacks, in words; empty when it is whole. */
export function leftOutWords(t: ReturnType<typeof useI18n>["t"], names: readonly string[] = []): string {
  if (names.length === 0) return "";
  const rest = names.length > NAMED ? ` ${t("viewport.note.more", { count: names.length - NAMED })}` : "";
  return t("picture.leftOut", { names: `${names.slice(0, NAMED).map((name) => name.trim() || t("ai.subject.unnamedLayer")).join(", ")}${rest}` });
}

/** Under a picture that lacks layers: which ones. Nothing when it is whole. */
export function LeftOutNote({ names }: { names?: readonly string[] | undefined }) {
  const { t } = useI18n();
  const words = leftOutWords(t, names);
  return words ? (
    <p className="lh-inspector-status lh-inspector-status--warning" data-testid="picture-left-out">
      {words}
    </p>
  ) : null;
}

/** On a small picture, where a line has no room: a sign with the same words in its tip and for a screen reader. */
export function LeftOutMark({ names }: { names?: readonly string[] | undefined }) {
  const { t } = useI18n();
  const words = leftOutWords(t, names);
  return words ? (
    <span className="lh-left-out-mark" title={words} data-testid="picture-left-out">
      <TriangleAlert size={14} aria-hidden="true" />
      <span className="lh-sr-only">{words}</span>
    </span>
  ) : null;
}
