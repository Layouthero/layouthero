// Settings → Connections shows one panel at a time; this opens one the way a person does.
import { fireEvent, screen } from "@testing-library/react";

export function openConnection(id: "model" | "mcp" | "agents" | "keys" | "memory"): void {
  fireEvent.click(screen.getByTestId(`connection-entry-${id}`));
}
