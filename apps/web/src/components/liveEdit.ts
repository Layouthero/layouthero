import * as React from "react";

/**
 * Shows an edit in the picture while the pointer or a key is still held. `show` runs the same code as the edit
 * itself, but the commands it makes are only drawn: nothing is stored and no undo step is made. `end` takes the
 * picture back; the edit that counts is made once, after it.
 */
export interface LiveEdit {
  show: (edit: () => void) => void;
  end: () => void;
}

/** Missing outside the editor: a field then changes only when it is let go. */
export const LiveEditContext = React.createContext<LiveEdit | null>(null);
