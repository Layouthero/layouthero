// V5-E03: the symbols of an icon font, drawn with the file itself and put into a text by choice.
// Like the icon grid, only the rows on screen are built, so ten thousand symbols scroll without a stall.
import * as React from "react";
import { fontSymbols, type FontSymbol, type ProjectFont } from "@layouthero/core";
import { keptFontFile } from "@layouthero/renderer";
import { useI18n } from "../i18n/index.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { addSampleFace, fileFontFamily } from "./engineFaces.ts";
import { listSymbols, searchSymbols } from "./symbolPicker.ts";
import type { SymbolChoice } from "./symbolCommands.ts";

export interface SymbolPickerDialogProps {
  /** The font whose symbols are shown. */
  font: ProjectFont;
  /** The file, when a test or a caller already has it; otherwise the kept file of the project. */
  bytes?: Uint8Array;
  onClose: () => void;
  /** Answers what was wrong, or null when the symbol went in. */
  onChoose: (choice: SymbolChoice) => string | null;
}

/** A finger needs 44 px, and a name under the glyph needs the rest. */
const CELL = 56;
const EXTRA_ROWS = 3;

export const SymbolPickerDialog: React.FC<SymbolPickerDialogProps> = ({ font, bytes: given, onClose, onChoose }) => {
  const { t } = useI18n();
  const id = React.useId();
  const [query, setQuery] = React.useState("");
  const [message, setMessage] = React.useState<string | null>(null);

  const bytes = given ?? keptFontFile(font.sha256);
  const symbols = React.useMemo(() => (bytes ? listSymbols(fontSymbols(bytes)) : []), [bytes]);
  const family = fileFontFamily(font.sha256);
  const visible = React.useMemo(() => searchSymbols(symbols, query), [symbols, query]);

  // The file is on the page until the dialog closes.
  React.useEffect(() => {
    if (!bytes) return undefined;
    let remove: (() => void) | null = null;
    let closed = false;
    addSampleFace(font.sha256, bytes, String(font.weight)).then(
      (done) => {
        if (closed) done();
        else remove = done;
      },
      () => undefined,
    );
    return () => {
      closed = true;
      remove?.();
    };
  }, [font.sha256, font.weight, bytes]);

  const box = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState({ columns: 6, height: 480 });
  const [top, setTop] = React.useState(0);
  const [active, setActive] = React.useState(0);
  const focusWanted = React.useRef(false);

  React.useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setSize({ columns: Math.max(1, Math.floor(element.clientWidth / CELL)), height: element.clientHeight || 480 });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    setActive(0);
    setTop(0);
    if (box.current) box.current.scrollTop = 0;
  }, [visible]);

  const { columns } = size;
  const rows = Math.ceil(visible.length / columns);
  const first = Math.max(0, Math.floor(top / CELL) - EXTRA_ROWS);
  const last = Math.min(rows, Math.ceil((top + size.height) / CELL) + EXTRA_ROWS);
  const current = Math.min(active, Math.max(0, visible.length - 1));

  React.useEffect(() => {
    if (!focusWanted.current) return;
    const cell = box.current?.querySelector<HTMLButtonElement>(`[data-index="${current}"]`);
    if (!cell) return;
    focusWanted.current = false;
    cell.focus();
  });

  const move = (to: number) => {
    const next = Math.max(0, Math.min(visible.length - 1, to));
    const element = box.current!;
    const row = Math.floor(next / columns) * CELL;
    if (row < element.scrollTop) element.scrollTop = row;
    else if (row + CELL > element.scrollTop + element.clientHeight) element.scrollTop = row + CELL - element.clientHeight;
    setTop(element.scrollTop);
    focusWanted.current = true;
    setActive(next);
  };

  const choose = (symbol: FontSymbol) => {
    const fault = onChoose({ codePoint: symbol.codePoint, ...(symbol.name ? { name: symbol.name } : {}), sha256: font.sha256, weight: font.weight });
    setMessage(fault);
    if (!fault) onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const page = columns * Math.max(1, Math.floor(size.height / CELL));
    const by: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
      PageUp: -page,
      PageDown: page,
      Home: -current,
      End: visible.length - 1 - current,
    };
    if (event.key === "Enter" && visible[current]) {
      event.preventDefault();
      choose(visible[current]);
      return;
    }
    const step = by[event.key];
    if (step === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    move(current + step);
  };

  const stop = current >= first * columns && current < last * columns ? current : first * columns;

  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("symbols.title", { family: font.family })}
      size="medium"
      actions={
        <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={onClose}>
          {t("symbols.close")}
        </button>
      }
    >
      <div className="lh-symbols" data-testid="symbol-picker">
        <label className="lh-sr-only" htmlFor={`${id}-query`}>
          {t("symbols.search")}
        </label>
        <input
          id={`${id}-query`}
          type="search"
          data-autofocus=""
          className="lh-inspector-input lh-icons-search"
          placeholder={t("symbols.search")}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        {!bytes ? <p className="lh-inspector-hint" role="status">{t("symbols.noFile")}</p> : null}
        {message ? (
          <p className="lh-inspector-hint" role="alert">
            {message}
          </p>
        ) : null}
        {bytes ? (
          <>
            <p className="lh-inspector-hint" aria-live="polite" data-testid="symbol-count">
              {visible.length === 0 ? t("symbols.none") : t("symbols.count", { count: visible.length })}
            </p>
            <div ref={box} className="lh-symbols-scroll" data-testid="symbol-grid" onScroll={(event) => setTop(event.currentTarget.scrollTop)}>
              <div role="grid" aria-label={t("symbols.grid")} aria-rowcount={rows} className="lh-icons-rows" style={{ height: rows * CELL }} onKeyDown={onKeyDown}>
                {Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
                  const row = first + offset;
                  return (
                    <div key={row} role="row" aria-rowindex={row + 1} className="lh-symbols-row" style={{ top: row * CELL }}>
                      {visible.slice(row * columns, (row + 1) * columns).map((symbol, column) => {
                        const index = row * columns + column;
                        const label = symbol.name ? symbol.label : t("symbols.symbol", { code: symbol.label });
                        return (
                          <div key={symbol.codePoint} role="gridcell">
                            <button
                              type="button"
                              className="lh-symbols-cell"
                              data-index={index}
                              tabIndex={index === stop ? 0 : -1}
                              aria-label={label}
                              title={label}
                              onFocus={() => setActive(index)}
                              onClick={() => choose(symbol)}
                            >
                              <span className="lh-symbols-glyph" style={{ fontFamily: family, fontWeight: font.weight }} aria-hidden="true">
                                {String.fromCodePoint(symbol.codePoint)}
                              </span>
                              <span className="lh-symbols-name">{symbol.label}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </ConfirmDialog>
  );
};

export default SymbolPickerDialog;
