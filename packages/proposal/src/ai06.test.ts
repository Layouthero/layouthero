// AI06 — versioned operation validation: all-or-nothing batch rejection on a
// foreign-document command; index+reason errors; text is never executed as code.
import { describe, expect, it } from "vitest";
import {
  OPERATION_COMMAND_SCHEMA_VERSION,
  validateOperationBatch,
  type OperationValidationOptions,
} from "./index";

function updateNode(name: string) {
  return {
    kind: "UpdateNode",
    id: { value: "n-1" },
    patch: { name },
  };
}

function commandEntry(
  index: number,
  name = `title-${index}`,
): { id: string; document_id?: string; command: unknown } {
  return { id: `cmd-${index}`, command: updateNode(name) };
}

describe("AI06 — acceptance: last of 10 commands points to a foreign document", () => {
  it("rejects all 10 commands and reports the foreign index and reason", () => {
    const commands = Array.from({ length: 9 }, (_v, i) => commandEntry(i + 1));
    commands.push({
      id: "cmd-10",
      document_id: "doc-foreign",
      command: updateNode("title-10"),
    });

    const result = validateOperationBatch(
      {
        schema_version: OPERATION_COMMAND_SCHEMA_VERSION,
        document_id: "doc-1",
        commands,
      },
      { expected_document_id: "doc-1" },
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("batch must be rejected");
    expect(result.error.code).toBe("OPERATION_BATCH_REJECTED");
    expect(result.error.rejected_all).toBe(true);
    expect(result.error.accepted_count).toBe(0);
    expect(result.error.issues).toHaveLength(1);
    expect(result.error.issues[0]).toMatchObject({
      index: 9,
      code: "FOREIGN_DOCUMENT",
      command_id: "cmd-10",
    });
    expect(result.error.issues[0]?.reason).toContain("doc-foreign");
    expect(result.error.issues[0]?.reason).toContain("doc-1");
    expect("operations" in result).toBe(false);
  });

  it("rejects a flat command list when the last command carries a foreign document_id", () => {
    const commands = Array.from({ length: 9 }, (_v, i) => ({
      ...updateNode(`title-${i + 1}`),
    }));
    commands.push({ ...updateNode("title-10"), document_id: "doc-other" } as never);

    const result = validateOperationBatch(
      {
        schema_version: "1",
        document_id: "doc-1",
        commands,
      },
      { expected_document_id: "doc-1" },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.issues[0]).toMatchObject({ index: 9, code: "FOREIGN_DOCUMENT" });
    }
  });

  it("accepts a valid versioned batch and strips envelope fields from operations", () => {
    const result = validateOperationBatch(
      {
        schema_version: "1",
        document_id: "doc-1",
        commands: [
          { id: "cmd-a", command: updateNode("ok-name") },
          { ...updateNode("flat-name"), document_id: "doc-1" },
        ],
      },
      { expected_document_id: "doc-1" },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.schema_version).toBe("1");
    expect(result.document_id).toBe("doc-1");
    expect(result.command_ids).toEqual(["cmd-a", null]);
    expect(result.operations).toHaveLength(2);
    expect(result.operations[0]).toEqual(updateNode("ok-name"));
    expect(result.operations[1]).toEqual(updateNode("flat-name"));
    expect("document_id" in (result.operations[1] as unknown as Record<string, unknown>)).toBe(false);
  });
});

describe("AI06 — negative set: index and reason, never execute text as code", () => {
  const base = (command: unknown, extra: Record<string, unknown> = {}) => ({
    schema_version: "1",
    document_id: "doc-1",
    commands: [{ id: "bad-cmd", command, ...extra }],
  });

  it("rejects script text command and does not execute it", () => {
    const marker = "__ai06Pwned";
    delete (globalThis as Record<string, unknown>)[marker];
    const result = validateOperationBatch({
      schema_version: "1",
      document_id: "doc-1",
      commands: [`process.exit(1); globalThis.${marker} = true;`],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.rejected_all).toBe(true);
      expect(result.error.issues[0]).toMatchObject({ index: 0, code: "INVALID_COMMAND_TYPE" });
      expect(result.error.issues[0]?.reason).toContain("never executed as code");
    }
    expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();

    const wrapped = validateOperationBatch({
      schema_version: "1",
      document_id: "doc-1",
      commands: [{ id: "bad-cmd", command: `(() => { globalThis.${marker} = true; })()` }],
    });
    expect(wrapped.ok).toBe(false);
    if (!wrapped.ok) {
      expect(wrapped.error.issues[0]).toMatchObject({
        index: 0,
        code: "INVALID_COMMAND_TYPE",
        command_id: "bad-cmd",
      });
    }
    expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();

    // Script-like field text stays literal data and is never evaluated.
    const literal = validateOperationBatch({
      schema_version: "1",
      document_id: "doc-1",
      commands: [commandEntry(1, `'; globalThis.${marker} = true; //`)],
    });
    expect(literal.ok).toBe(true);
    if (literal.ok) {
      const patch = (literal.operations[0] as { patch: { name: string } }).patch;
      expect(patch.name).toBe(`'; globalThis.${marker} = true; //`);
    }
    expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();
  });

  it("reports unknown command kind with index and reason", () => {
    const result = validateOperationBatch(
      base({ kind: "RunShell", command: "rm -rf /" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.issues[0]).toMatchObject({
        index: 0,
        code: "UNKNOWN_COMMAND",
        command_id: "bad-cmd",
      });
      expect(result.error.issues[0]?.reason).toContain("RunShell");
    }
  });

  it("refuses an alignment or line height outside the format, wherever a text body can be", () => {
    const body = (extra: object) => ({ characters: "A", font_size: 16, font_id: "inter-regular-4.0", ...extra });
    const commands = (text: object): Record<string, unknown>[] => [
      { kind: "UpdateNode", id: { value: "n-1" }, patch: { text } },
      { kind: "CreateNode", node: { id: { value: "n-2" }, name: "A", kind: "text", text } },
      { kind: "SetOverride", instance_id: { value: "i-1" }, key: "label.text", value: text },
      { kind: "UpdateComponent", id: { value: "c-1" }, patch: { node_patches: [{ id: { value: "l" }, patch: { text } }] } },
    ];
    for (const command of commands(body({ align: "center", line_height: 24 }))) {
      expect(validateOperationBatch(base(command)).ok, String(command.kind)).toBe(true);
    }
    for (const bad of [{ align: "justify" }, { line_height: 1.4 }, { line_height: "24px" }]) {
      for (const command of commands(body(bad))) {
        const result = validateOperationBatch(base(command));
        expect(result.ok, `${String(command.kind)} ${JSON.stringify(bad)}`).toBe(false);
        if (!result.ok) expect(result.error.issues[0]).toMatchObject({ code: "INVALID_FIELD_TYPE", path: "command.text" });
      }
    }
    const side = validateOperationBatch(base({ kind: "SetOverride", instance_id: { value: "i-1" }, key: "label.text.align", value: "end" }));
    expect(side.ok).toBe(false);
  });

  it("reports missing required field and invalid field type with index and path", () => {
    const missing = validateOperationBatch(base({ kind: "UpdateNode", id: { value: "n-1" } }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.issues[0]).toMatchObject({
        index: 0,
        code: "MISSING_FIELD",
        path: "command.patch",
      });
    }

    const badType = validateOperationBatch(
      base({ kind: "UpdateNode", id: "n-1", patch: {} }),
    );
    expect(badType.ok).toBe(false);
    if (!badType.ok) {
      expect(badType.error.issues[0]).toMatchObject({
        index: 0,
        code: "INVALID_FIELD_TYPE",
        path: "command.id",
      });
    }
  });

  it("enforces string length, coordinate, collection and depth limits", () => {
    const longString = validateOperationBatch(
      base({ kind: "UpdateNode", id: { value: "n-1" }, patch: { name: "x".repeat(501) } }),
    );
    expect(longString.ok).toBe(false);
    if (!longString.ok) {
      expect(longString.error.issues.map((i) => i.code)).toContain("STRING_TOO_LONG");
      expect(longString.error.issues[0]).toMatchObject({
        index: 0,
        path: "command.patch.name",
      });
    }

    const coordinate = validateOperationBatch(
      base({
        kind: "UpdateNode",
        id: { value: "n-1" },
        patch: {
          geometry: { x: 2_000_000, y: 0, width: 10, height: 10, rotation: 0 },
        },
      }),
    );
    expect(coordinate.ok).toBe(false);
    if (!coordinate.ok) {
      expect(coordinate.error.issues[0]).toMatchObject({
        index: 0,
        code: "COORDINATE_OUT_OF_RANGE",
        path: "command.patch.geometry.x",
      });
    }

    const collection = validateOperationBatch(
      base({ kind: "UpdateNode", id: { value: "n-1" }, patch: { name: "ok", extra: [1, 2, 3] } }),
      { limits: { max_collection_items: 2 } },
    );
    expect(collection.ok).toBe(false);
    if (!collection.ok) {
      expect(collection.error.issues.map((i) => i.code)).toContain("COLLECTION_TOO_LARGE");
    }

    let nested: Record<string, unknown> = { value: 1 };
    for (let i = 0; i < 6; i += 1) nested = { nest: nested };
    const depth = validateOperationBatch(
      base({ kind: "UpdateNode", id: { value: "n-1" }, patch: { name: "ok", data: nested } }),
      { limits: { max_depth: 3 } },
    );
    expect(depth.ok).toBe(false);
    if (!depth.ok) {
      expect(depth.error.issues.map((i) => i.code)).toContain("DEPTH_EXCEEDED");
    }
  });

  it("rejects unsupported schema version, too many commands, empty batch, foreign batch and forbidden keys", () => {
    const version = validateOperationBatch({
      schema_version: "2",
      document_id: "doc-1",
      commands: [],
    });
    expect(version.ok).toBe(false);
    if (!version.ok) {
      expect(version.error.issues[0]).toMatchObject({
        index: null,
        code: "UNSUPPORTED_SCHEMA_VERSION",
      });
    }

    const tooManyOptions: OperationValidationOptions = { limits: { max_commands: 2 } };
    const tooMany = validateOperationBatch(
      {
        schema_version: "1",
        document_id: "doc-1",
        commands: [commandEntry(1), commandEntry(2), commandEntry(3)],
      },
      tooManyOptions,
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) {
      expect(tooMany.error.issues.map((i) => i.code)).toContain("TOO_MANY_COMMANDS");
    }

    const empty = validateOperationBatch({
      schema_version: "1",
      document_id: "doc-1",
      commands: [],
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.error.issues[0]).toMatchObject({ index: null, code: "EMPTY_COMMANDS" });
    }

    const foreignBatch = validateOperationBatch(
      {
        schema_version: "1",
        document_id: "doc-9",
        commands: [commandEntry(1)],
      },
      { expected_document_id: "doc-1" },
    );
    expect(foreignBatch.ok).toBe(false);
    if (!foreignBatch.ok) {
      expect(foreignBatch.error.issues[0]).toMatchObject({
        index: null,
        code: "FOREIGN_DOCUMENT",
      });
    }

    const proto = JSON.parse(
      '{"schema_version":"1","document_id":"doc-1","commands":[{"id":"bad","command":{"kind":"UpdateNode","id":{"value":"n-1"},"patch":{"__proto__":{"polluted":true}}}}]}',
    ) as unknown;
    const forbidden = validateOperationBatch(proto);
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) {
      expect(forbidden.error.issues.some((i) => i.code === "UNSUPPORTED_KEY")).toBe(true);
    }
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});
