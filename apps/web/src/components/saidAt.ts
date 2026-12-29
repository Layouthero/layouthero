import * as React from "react";

/** The revision after the last command of the editor, also before it is drawn. Missing outside the editor. */
export const LiveRevisionContext = React.createContext<React.RefObject<number> | null>(null);

/**
 * What the last action said, held with the revision it said it about. When the document has moved on, by an undo or
 * a later edit, `none` is shown: "Layers deleted: 1." would be untrue once they are back. The revision is the one of
 * the editor, or the one given with the words.
 */
export function useSaid<T>(start: T | (() => T), none: T, shownRevision: number): [T, (said: T, revision?: number) => void] {
  const live = React.useContext(LiveRevisionContext);
  const [held, setHeld] = React.useState<{ said: T; revision?: number }>(() => ({ said: typeof start === "function" ? (start as () => T)() : start }));
  const say = React.useCallback((said: T, revision = live?.current) => setHeld({ said, revision }), [live]);
  return [held.revision !== undefined && shownRevision > held.revision ? none : held.said, say];
}
