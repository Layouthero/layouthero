// A110: with layers selected, 1 to 9 set 10 to 90% of opacity and 0 sets 100%; two digits typed quickly set the exact
// percent, and the two together are one step of undo.

export const TWO_DIGITS_MS = 600;

/** The first digit, waiting for a second one. `revision` is that of the document after the digit was applied. */
export interface FirstDigit {
  digit: number;
  at: number;
  revision: number;
}

export interface OpacityKey {
  percent: number;
  /** The change of the first digit is to be undone before this one is applied. */
  replaces: boolean;
  next: FirstDigit | null;
}

export function readOpacityKey(previous: FirstDigit | null, digit: number, now: number, revision: number): OpacityKey {
  if (previous && now - previous.at <= TWO_DIGITS_MS && previous.revision === revision) {
    return { percent: previous.digit * 10 + digit, replaces: true, next: null };
  }
  return { percent: digit === 0 ? 100 : digit * 10, replaces: false, next: { digit, at: now, revision } };
}
