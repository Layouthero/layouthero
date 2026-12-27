// A field that has just appeared: React puts it on the page first and runs its effects a moment later. Letters that
// arrive in between stay, and a new value from outside still ends them.
import * as React from "react";
import { createRoot } from "react-dom/client";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, it } from "vitest";
import { CommitInput } from "../canvas/CommitInput.tsx";
import { IconLabelField } from "../canvas/IconLabelField.tsx";
import { TextOverrideField } from "../canvas/TextOverrideField.tsx";
import { ColourField } from "./ColourField.tsx";
import { NumberField } from "./NumberField.tsx";

const none = () => {};
const FIELDS: Record<string, React.ReactElement> = {
  "a number": <NumberField ariaLabel="X" value={12} onCommit={none} />,
  "a name": <CommitInput value="Old" disabled={false} onCommit={none} />,
  "a text of an instance": <TextOverrideField id="t" value="" overridden={false} placeholder="Label" disabled={false} onCommit={none} onClear={none} />,
  "a label of an icon": <IconLabelField id="i" value="" disabled={false} onCommit={none} />,
  "a color": <ColourField name="Fill" value={{ r: 20, g: 40, b: 200, a: 255 }} onChange={none} />,
};

it.each(Object.keys(FIELDS))("%s keeps letters that arrive before the effects of the new field have run", async (name) => {
  // Outside `act`, as in the app.
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const before = scope.IS_REACT_ACT_ENVIRONMENT;
  scope.IS_REACT_ACT_ENVIRONMENT = false;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    const written = new Promise<string>((resolve) => {
      const seen = new MutationObserver(() => {
        const input = host.querySelector<HTMLInputElement>('input[type="text"], input:not([type])');
        if (!input) return;
        seen.disconnect();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "123");
        input.dispatchEvent(new Event("input", { bubbles: true }));
        setTimeout(() => resolve(input.value), 50);
      });
      seen.observe(host, { childList: true, subtree: true });
    });
    root.render(FIELDS[name]);
    expect(await written).toBe("123");
  } finally {
    root.unmount();
    host.remove();
    scope.IS_REACT_ACT_ENVIRONMENT = before;
  }
});

it("a value that comes from outside ends the letters, and they do not come back with the old value", () => {
  let show: (value: string) => void = none;
  const Host = () => {
    const [value, setValue] = React.useState("One");
    show = setValue;
    return <TextOverrideField id="t" value={value} overridden placeholder="" disabled={false} onCommit={setValue} onClear={none} />;
  };
  const input = render(<Host />).container.querySelector("input")!;
  fireEvent.change(input, { target: { value: "Two" } });
  fireEvent.blur(input);
  expect(input.value).toBe("Two");
  // Undo.
  act(() => show("One"));
  expect(input.value).toBe("One");
});
