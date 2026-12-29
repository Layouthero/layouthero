// V5-F11: the state of "Show only selection" in the editor. It lasts as long as the page is open, its layers are on
// it and nothing it hides is chosen, and it counts what changes where nobody looks.

import * as React from "react";
import type { Node, Page } from "@layouthero/core";
import { enterFocus, focusStands, hiddenInFocus, type Focus } from "./focus.ts";

export interface FocusView {
  focus: Focus | null;
  /** The layers of the open page that are not shown; null when all are. */
  hidden: ReadonlySet<string> | null;
  /** How many of them were changed, added or removed since the view began. */
  changedOutside: number;
  /** Shows only `ids`, or everything again. False when there is nothing to hide. */
  toggle: (ids: readonly string[]) => boolean;
  end: () => void;
}

const same = (left: Node, right: Node): boolean => left === right || JSON.stringify(left) === JSON.stringify(right);

export function useFocusView(page: Page | null | undefined, selection: readonly string[]): FocusView {
  const [focus, setFocus] = React.useState<Focus | null>(null);
  const standing = focus && page && focusStands(page, focus) ? focus : null;
  const outside = React.useMemo(() => (standing && page ? hiddenInFocus(page, standing) : null), [standing, page]);
  // What is edited has to be in sight. A button of the list, a comment or a teammate's move can choose a hidden layer.
  const unseen = React.useMemo(() => outside !== null && selection.some((id) => outside.has(id)), [outside, selection]);
  const active = unseen ? null : standing;
  const hidden = unseen ? null : outside;
  // A change of page, the end of the shown layers and a choice of a hidden one leave the view for good.
  React.useEffect(() => {
    if (focus && page && (unseen || !focusStands(page, focus))) setFocus(null);
  }, [focus, page, unseen]);

  const [changed, setChanged] = React.useState<ReadonlySet<string>>(() => new Set());
  const before = React.useRef<{ focus: Focus; nodes: ReadonlyMap<string, Node> } | null>(null);
  React.useEffect(() => {
    if (!active || !page || !hidden) {
      before.current = null;
      setChanged((current) => (current.size === 0 ? current : new Set()));
      return;
    }
    const nodes = new Map(page.nodes.filter((node) => hidden.has(node.id.value)).map((node) => [node.id.value, node]));
    const last = before.current;
    before.current = { focus: active, nodes };
    if (last?.focus !== active) {
      setChanged(new Set());
      return;
    }
    const found = [...nodes].filter(([id, node]) => !last.nodes.has(id) || !same(last.nodes.get(id)!, node)).map(([id]) => id);
    const gone = [...last.nodes.keys()].filter((id) => !nodes.has(id));
    if (found.length + gone.length > 0) setChanged((current) => new Set([...current, ...found, ...gone]));
  }, [active, page, hidden]);

  const toggle = (ids: readonly string[]): boolean => {
    if (active) {
      setFocus(null);
      return true;
    }
    const next = page ? enterFocus(page, ids) : null;
    setFocus(next);
    return next !== null;
  };

  return { focus: active, hidden, changedOutside: changed.size, toggle, end: React.useCallback(() => setFocus(null), []) };
}
