import * as React from "react";

/**
 * A `±` button beside a number field that may go below zero. Number keyboards on phones
 * often lack a minus, so the button flips the sign of the committed value. It is shown only
 * with a coarse pointer; arrows already step through zero on a keyboard.
 */
export const SignToggle: React.FC<{
  /** The committed value; `null` (mixed) and 0 leave nothing to flip. */
  value: number | null;
  disabled?: boolean;
  ariaLabel: string;
  testId: string;
  onToggle: (next: number) => void;
}> = ({ value, disabled, ariaLabel, testId, onToggle }) => (
  <button
    type="button"
    className="lh-sign-toggle"
    data-testid={testId}
    aria-label={ariaLabel}
    title={ariaLabel}
    disabled={disabled || value === null || value === 0}
    onClick={() => onToggle(-(value as number))}
  >
    ±
  </button>
);
