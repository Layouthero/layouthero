// The small badge on a linked layer that is chosen or under the pointer. It hangs above the
// box, clear of the handles and the size chip, and its tooltip says where the link leads.
import * as React from "react";
import { Link2 } from "lucide-react";

export const LinkBadge: React.FC<{ label: string }> = ({ label }) => (
  <span
    className="lh-canvas-link-badge"
    data-testid="link-badge"
    role="img"
    aria-label={label}
    title={label}
  >
    <Link2 size={12} aria-hidden="true" />
  </span>
);
