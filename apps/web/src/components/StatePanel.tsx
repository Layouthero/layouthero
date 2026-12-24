import * as React from "react";
import { clsx } from "clsx";

export type StatePanelKind = "error" | "warning" | "info" | "loading";

export interface StatePanelProps {
  /** error: something failed (red). warning: blocked until the user acts (amber). info: nothing here yet (accent). loading: work in progress. */
  kind: StatePanelKind;
  title: string;
  /** Heading level of the title. Route-level states use 1, states inside a view use 2. Default 1. */
  headingLevel?: 1 | 2 | 3;
  /** Explanation and cause. Plain text or short paragraphs. */
  children?: React.ReactNode;
  /** Recovery actions (links and buttons). The first one is the primary action. */
  actions?: React.ReactNode;
  /**
   * Live region role. Leave it out when another element of the page already announces the same
   * state (a second live region would be read twice).
   */
  role?: "alert" | "status";
  testId?: string;
  className?: string;
  /** Extra attributes, for example `data-safe-mode`. */
  extra?: Record<string, string | undefined>;
}

/**
 * Forma state panel: a mark, a title, the cause and one or more recovery actions, centred in the
 * content area. The mark is decorative (aria-hidden); the title and text carry the meaning, so the
 * state is never colour alone. Used for route-level empty, loading, error and blocked states.
 */
export function StatePanel({
  kind,
  title,
  headingLevel = 1,
  children,
  actions,
  role,
  testId,
  className,
  extra,
}: StatePanelProps) {
  const headingId = React.useId();
  const Heading = `h${headingLevel}` as "h1" | "h2" | "h3";
  return (
    <section
      className={clsx("lh-state", `lh-state--${kind}`, className)}
      role={role}
      aria-labelledby={headingId}
      aria-busy={kind === "loading" ? true : undefined}
      data-testid={testId}
      {...extra}
    >
      <span className="lh-state__mark" aria-hidden="true" />
      <Heading id={headingId} className="lh-state__title">
        {title}
      </Heading>
      {children ? <div className="lh-state__body">{children}</div> : null}
      {actions ? <div className="lh-state__actions">{actions}</div> : null}
    </section>
  );
}
