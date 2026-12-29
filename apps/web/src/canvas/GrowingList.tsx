// A list that may hold thousands of rows: it draws a part and the rest as the person scrolls or asks.
import * as React from "react";

/** As many rows as are drawn before the person goes further. */
export const SHOWN_AT_ONCE = 200;

export function GrowingList<T>({ items, label, more, render, showFrom }: {
  items: readonly T[];
  label: string;
  /** The words of the button that gives the next rows, told how many are left. */
  more: (left: number) => string;
  /** One `li` with its key, and its index among all the items. */
  render: (item: T, index: number) => React.ReactElement;
  /** An index that must be drawn from the start, past the first part. */
  showFrom?: number;
}) {
  const [shown, setShown] = React.useState(showFrom !== undefined ? Math.max(SHOWN_AT_ONCE, showFrom + 1) : SHOWN_AT_ONCE);
  const grow = () => setShown((count) => count + SHOWN_AT_ONCE);
  const list = React.useRef<HTMLUListElement>(null);
  // The button moves down with the rows it brings and goes away with the last ones: the keyboard and the screen
  // reader go on from the first new row.
  const [goOn, setGoOn] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (goOn === null) return;
    const row = list.current?.children[goOn] as HTMLElement | undefined;
    if (row) {
      row.tabIndex = -1;
      row.focus();
    }
    setGoOn(null);
  }, [goOn]);
  return (
    <ul
      ref={list}
      tabIndex={0}
      className="lh-command-list lh-change-list"
      aria-label={label}
      onScroll={(event) => {
        // Not while the button holds the keyboard: new rows would push it out of sight.
        const view = event.currentTarget;
        if (view.querySelector("button") !== document.activeElement && view.scrollTop + view.clientHeight > view.scrollHeight - 200) grow();
      }}
    >
      {items.slice(0, shown).map((item, index) => render(item, index))}
      {items.length > shown ? (
        <li>
          <button
            type="button"
            className="lh-button lh-button--ghost lh-button--compact"
            onClick={() => {
              setGoOn(shown);
              grow();
            }}
          >
            {more(items.length - shown)}
          </button>
        </li>
      ) : null}
    </ul>
  );
}
