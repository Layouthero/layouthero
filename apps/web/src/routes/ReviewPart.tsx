// A part of Review that is not needed on every visit: one row that says what it is for, open on a press, from the menu of the
// stage, or by itself when something waits there. What is inside stays in the page, so find-in-page reaches it.
import * as React from "react";

export function ReviewPart({ headingId, testId, title, lead, wanted = false, children }: { headingId: string; testId: string; title: string; lead: string; /** Something is going on or waits for a decision in it. */ wanted?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(wanted);
  React.useEffect(() => {
    if (wanted) setOpen(true);
  }, [wanted]);
  return (
    <section className="lh-review-card lh-review-part" aria-labelledby={headingId} data-testid={testId}>
      <details open={open} onToggle={(event) => event.target === event.currentTarget && setOpen(event.currentTarget.open)}>
        <summary>
          <h2 id={headingId}>{title}</h2>
          <span>{lead}</span>
        </summary>
        <div className="lh-review-panel">{children}</div>
      </details>
    </section>
  );
}
