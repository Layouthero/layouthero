import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeNode, textCard } from "./dsUi.fixture.tsx";
import { DeleteComponentDialog } from "./DeleteComponentDialog.tsx";

const inst = (id: string): Node => makeNode(id, "instance", null, { component_ref: parseId("badge"), paint: { kind: "none" } });

const document = (): Document => ({
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    pages: [{ id: parseId("p1"), name: "Main", nodes: [inst("a")], ordered_root_ids: [parseId("a")] }],
    active_branch: null, revision: 1, artwork_theme: "light",
  },
  tokens: [], components: [textCard("badge", "Badge", "New")],
});

describe("delete a component dialog", () => {
  it("lists the instances and sends one DeleteComponent with detach", () => {
    const onDelete = vi.fn(() => null);
    const doc = document();
    render(<DeleteComponentDialog open document={doc} component={doc.components[0]!} onClose={vi.fn()} onDelete={onDelete} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("Badge");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Usuń komponent · Badge");
    fireEvent.click(screen.getByText(/Zamień 1 instancję na warstwy i usuń/));
    expect(onDelete).toHaveBeenCalledTimes(1);
    const built = onDelete.mock.calls[0]![0];
    expect(built.batch.operations).toEqual([{ kind: "DeleteComponent", id: { value: "badge" }, detach_instances: true }]);
  });

  it("hides the replace choice when there is no other component to choose from", () => {
    const doc = document();
    render(<DeleteComponentDialog open document={doc} component={doc.components[0]!} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText(/Zamień je na|Replace them with/)).toBeNull();
  });

  it("refuses in words while another component contains it", () => {
    const host = { ...textCard("host", "Host", "H"), nodes: [...textCard("host", "Host", "H").nodes, inst("nested")] };
    const doc = document();
    doc.components.push(host);
    render(<DeleteComponentDialog open document={doc} component={doc.components[0]!} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Host");
  });

  it("names every kind of place in Polish, grouped by kind with short items", () => {
    const host = {
      ...textCard("host", "Host", "H"),
      properties: [{ id: "mark", name: "Mark", type: "instance" as const, default: "badge", targets: [] }],
      nodes: [...textCard("host", "Host", "H").nodes, inst("nested")],
    };
    const doc = document();
    doc.components.push(host);
    render(<DeleteComponentDialog open document={doc} component={doc.components[0]!} onClose={vi.fn()} onDelete={vi.fn()} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Badge jest wartością domyślną tych właściwości. Najpierw wybierz inną wartość domyślną:");
    expect(alert).toHaveTextContent("Mark komponentu Host");
    expect(alert).toHaveTextContent("Badge jest używany wewnątrz tych komponentów. Najpierw wyjmij instancję z każdego z nich:");
    expect(alert).toHaveTextContent("Host");
    expect(alert).not.toHaveTextContent("used inside");
    expect(alert).not.toHaveTextContent("on page");
    expect(alert).not.toHaveTextContent("a variant of component");
    // The foot offers only a way out.
    expect(screen.getByRole("button", { name: "Zamknij" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Anuluj" })).toBeNull();
  });

  it("keeps one place as one sentence", () => {
    const host = {
      ...textCard("host", "Host", "H"),
      nodes: [...textCard("host", "Host", "H").nodes, inst("nested")],
    };
    const doc = document();
    doc.components.push(host);
    render(<DeleteComponentDialog open document={doc} component={doc.components[0]!} onClose={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Badge jest używany wewnątrz komponentu Host. Najpierw wyjmij instancję z Host.");
  });

  it("groups twenty property places under one heading, six items and the rest counted", () => {
    const doc = document();
    for (let index = 0; index < 20; index += 1) {
      doc.components.push({
        ...textCard(`holder-${index}`, `Holder ${index}`, "H"),
        properties: [{ id: "icon", name: "Icon", type: "instance" as const, default: "badge", targets: [] }],
      });
    }
    render(<DeleteComponentDialog open document={doc} component={doc.components[0]!} onClose={vi.fn()} onDelete={vi.fn()} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Badge jest wartością domyślną tych właściwości. Najpierw wybierz inną wartość domyślną:");
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(alert).toHaveTextContent("i 14 innych miejsc");
    expect((alert.textContent ?? "").match(/Najpierw wybierz inną wartość domyślną/g)).toHaveLength(1);
  });
});
