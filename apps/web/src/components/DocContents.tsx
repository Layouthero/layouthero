import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { useMediaQuery } from "./useMediaQuery.ts";

/** How far under the top of the page a part counts as the one that is read. */
const READING_LINE = 120;

/** The part the reader is at: the last one that has passed the reading line. At the end of the page, the pressed one or the last. */
function partInSight(ids: readonly string[], scroller: HTMLElement, pressed: string): string | null {
  const { top, height } = scroller.getBoundingClientRect();
  if (height === 0) return null;
  const tops = ids.flatMap((id) => {
    const part = document.getElementById(id);
    return part ? [{ id, top: part.getBoundingClientRect().top - top }] : [];
  });
  const passed = tops.filter((part) => part.top <= READING_LINE);
  const atEnd = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
  if (!atEnd) return (passed.at(-1) ?? tops[0])?.id ?? null;
  const seen = tops.filter((part) => part.top >= 0 && part.top < height);
  return (seen.find((part) => part.id === pressed) ?? tops.at(-1))?.id ?? null;
}

/** The parts of a page to read. On a wide window they stand beside the text, stay in sight and mark the part that is read; otherwise they are one line above it that opens. */
export function DocContents({ parts }: { parts: ReadonlyArray<{ id: string; title: string }> }): React.ReactElement {
  const { t } = useI18n();
  const nav = React.useRef<HTMLElement>(null);
  const folded = useMediaQuery("(max-width: 1279px)", false);
  const [open, setOpen] = React.useState(false);
  const [current, setCurrent] = React.useState<string | null>(null);
  const ids = parts.map((part) => part.id).join(" ");

  React.useEffect(() => {
    const scroller = nav.current?.closest<HTMLElement>(".lh-main");
    if (!scroller) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      setCurrent(partInSight(ids.split(" "), scroller, decodeURIComponent(window.location.hash.slice(1))));
    };
    const later = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    scroller.addEventListener("scroll", later, { passive: true });
    window.addEventListener("hashchange", later);
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", later);
      window.removeEventListener("hashchange", later);
      window.removeEventListener("resize", later);
    };
  }, [ids]);

  const list = (
    <ul>
      {parts.map(({ id, title }) => (
        <li key={id}>
          <a href={`#${id}`} aria-current={current === id ? "location" : undefined} onClick={() => setOpen(false)}>{title}</a>
        </li>
      ))}
    </ul>
  );
  return (
    <nav ref={nav} aria-label={t("materials.toc")} className="lh-doc-contents">
      {folded ? (
        <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary>{t("materials.toc")} <span>({parts.length})</span></summary>
          {list}
        </details>
      ) : (
        <>
          <p aria-hidden="true">{t("materials.toc")}</p>
          {list}
        </>
      )}
    </nav>
  );
}
