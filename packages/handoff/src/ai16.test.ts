// AI16 — project to existing code: design component instances map to existing
// repository components (Button reused instead of a second implementation),
// target repo conventions are respected and the patch compiles; a missing
// required prop blocks the change before any write.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  parseId,
  type Component,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import {
  createDirectoryReadAccess,
  createMappingReadGate,
  extractDesignComponentUsages,
  projectToCode,
  type ComponentMappingRecord,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const tscPath = path.resolve(here, "../node_modules/.bin/tsc");

const BUTTON_SOURCE = `export interface ButtonProps {
  label: string;
  variant?: 'primary' | 'secondary';
}

export function Button(props: ButtonProps): string {
  return \`<button data-variant="\${props.variant ?? 'primary'}">\${props.label}</button>\`;
}
`;

const TSCONFIG = JSON.stringify(
  {
    compilerOptions: {
      target: "ES2022",
      module: "ES2022",
      moduleResolution: "bundler",
      strict: true,
      noEmit: true,
      paths: { "@/*": ["./src/*"] },
      skipLibCheck: true,
    },
    include: ["src"],
  },
  null,
  2,
);

const APP_BEFORE = `import { appName } from '@/lib/labels';

export function renderApp(): string {
  return appName;
}
`;

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "frame",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 320, height: 48, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
  };
}

function makeDesignDocument(instanceId: string, overrides: Record<string, unknown>): Document {
  const root = makeNode("page-frame", {
    kind: "frame",
    children: [parseId(instanceId)],
  });
  const instance = makeNode(instanceId, {
    kind: "instance",
    name: "Button instance",
    parent_id: parseId("page-frame"),
    component_ref: parseId("cmp-button"),
    overrides,
  });
  const componentRoot = makeNode("btn-root", { kind: "frame" });
  const component: Component = {
    id: parseId("cmp-button"),
    name: "Button",
    root_node_id: parseId("btn-root"),
    nodes: [componentRoot],
    overrides_whitelist: ["label", "variant"],
  };
  const page: Page = {
    id: parseId("page-1"),
    name: "Page 1",
    nodes: [root, instance],
    ordered_root_ids: [parseId("page-frame")],
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-ai16"),
      project_id: parseId("proj-ai16"),
      title: "AI16 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [component],
  };
}

const mappings: ComponentMappingRecord[] = [
  {
    designId: "cmp-button",
    path: "src/components/Button.ts",
    exportName: "Button",
    props: ["label", "variant"],
    commit: "abc123",
    ref: "main",
  },
];

const permission = createMappingReadGate({ actorId: "agent-ai16", scopes: ["repo:read"] });

let appDir = "";

beforeAll(() => {
  appDir = fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-ai16-"));
  fs.mkdirSync(path.join(appDir, "src/components"), { recursive: true });
  fs.mkdirSync(path.join(appDir, "src/lib"), { recursive: true });
  fs.writeFileSync(path.join(appDir, "tsconfig.json"), TSCONFIG);
  fs.writeFileSync(path.join(appDir, "src/components/Button.ts"), BUTTON_SOURCE);
  fs.writeFileSync(path.join(appDir, "src/lib/labels.ts"), "export const appName = 'Trial app';\n");
  fs.writeFileSync(path.join(appDir, "src/App.ts"), APP_BEFORE);
});

afterAll(() => {
  if (appDir) fs.rmSync(appDir, { recursive: true, force: true });
});

describe("AI16 — project components map to existing repository code and compile", () => {
  it("uses the existing Button instead of a second implementation and the generated patch compiles", () => {
    const document = makeDesignDocument("btn-instance", { label: "Save", variant: "primary" });
    const usages = extractDesignComponentUsages(document, "page-1");
    expect(usages).toEqual([
      {
        usage_id: "btn-instance",
        design_id: "cmp-button",
        props: { label: "Save", variant: "primary" },
      },
    ]);
    const repo = createDirectoryReadAccess(appDir, { ref: "main", commit: "abc123" });

    const result = projectToCode({
      document,
      mappings,
      repo,
      permission,
      target_path: "src/App.ts",
      proposal: {
        id: "prop-ai16",
        task_id: "AI16",
        base_branch: "main",
        base_commit: "abc123",
        target_branch: "t3/ai16-demo",
        commit_message: "AI16: use existing Button",
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.message);

    expect(result.schema).toBe("layouthero.project-to-code.v1");
    expect(result.reused_existing_components).toEqual(["src/components/Button.ts#Button"]);
    expect(result.created_component_files).toEqual([]);
    expect(result.components).toHaveLength(1);
    expect(result.components[0]).toMatchObject({
      usage_id: "btn-instance",
      design_id: "cmp-button",
      export_name: "Button",
      repository_path: "src/components/Button.ts",
      import_specifier: "@/components/Button",
      required_props: ["label"],
      received_props: ["label", "variant"],
    });
    expect(result.conventions).toEqual({
      quote_style: "'",
      semicolons: true,
      path_alias: { prefix: "@/", replacement: "src/" },
      import_extension: "",
    });

    // Only the target page changes; no second Button implementation is created.
    expect(result.files).toHaveLength(1);
    expect(result.files[0]!.path).toBe("src/App.ts");
    expect(result.files[0]!.before).toBe(APP_BEFORE);
    expect(result.files[0]!.after).toContain("import { Button } from '@/components/Button';");
    expect(result.files[0]!.after).toContain(
      "return [Button({ label: 'Save', variant: 'primary' })].join(\"\");",
    );
    expect(result.files[0]!.after).not.toContain("function Button(");
    expect(result.files.every((file) => !file.path.includes("components/Button"))).toBe(true);
    expect(result.patch).toContain("diff --git a/src/App.ts b/src/App.ts");
    expect(result.patch).toContain("+import { Button } from '@/components/Button';");
    expect(result.patch).toContain("+export function renderDesignPage(): string {");
    expect(result.proposal.files).toHaveLength(1);
    expect(result.proposal.patchDigest).toBe(result.patch_digest);
    expect(result.proposal.commitMessage).toBe("AI16: use existing Button");

    // Apply the proposed file change to the trial app and run its build check.
    fs.writeFileSync(path.join(appDir, "src/App.ts"), result.files[0]!.after);
    let buildOutput = "";
    let buildStatus: number | "ok" = "ok";
    try {
      buildOutput = execFileSync(tscPath, ["-p", path.join(appDir, "tsconfig.json"), "--noEmit"], {
        cwd: appDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      buildStatus = (cause as { status?: number }).status ?? 1;
      buildOutput = String((cause as { stdout?: string }).stdout ?? (cause as Error).message);
    }
    expect(buildStatus).toBe("ok");
    expect(buildOutput.trim()).toBe("");
    expect(fs.existsSync(path.join(appDir, "src/components/Button.ts"))).toBe(true);
    expect(fs.readFileSync(path.join(appDir, "src/components/Button.ts"), "utf8")).toBe(BUTTON_SOURCE);
    // Restore the trial app file for other tests.
    fs.writeFileSync(path.join(appDir, "src/App.ts"), APP_BEFORE);
  });

  it("stops the change before any write when a required component prop is missing", () => {
    const document = makeDesignDocument("btn-missing", { variant: "primary" });
    const repo = createDirectoryReadAccess(appDir, { ref: "main", commit: "abc123" });
    const before = fs.readFileSync(path.join(appDir, "src/App.ts"), "utf8");

    const result = projectToCode({
      document,
      mappings,
      repo,
      permission,
      target_path: "src/App.ts",
      proposal: {
        id: "prop-ai16-missing",
        task_id: "AI16",
        base_branch: "main",
        base_commit: "abc123",
        target_branch: "t3/ai16-missing",
      },
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected missing prop block");
    expect(result.code).toBe("MISSING_REQUIRED_PROP");
    expect(result.written).toBe(false);
    expect(result.files).toEqual([]);
    expect(result.patch).toBeNull();
    expect(result.details).toEqual({
      missing: [
        {
          usage_id: "btn-missing",
          design_id: "cmp-button",
          export_name: "Button",
          prop: "label",
        },
      ],
    });
    expect(fs.readFileSync(path.join(appDir, "src/App.ts"), "utf8")).toBe(before);

    // A partly valid design is still blocked as a whole before writing.
    const mixedDocument = makeDesignDocument("btn-instance", { label: "Save", variant: "primary" });
    const mixedUsages = [
      ...extractDesignComponentUsages(mixedDocument, "page-1"),
      { usage_id: "btn-missing", design_id: "cmp-button", props: { variant: "primary" } },
    ];
    const mixed = projectToCode({
      document: mixedDocument,
      usages: mixedUsages,
      mappings,
      repo,
      permission,
      target_path: "src/App.ts",
      proposal: {
        id: "prop-ai16-mixed",
        task_id: "AI16",
        base_branch: "main",
        base_commit: "abc123",
        target_branch: "t3/ai16-mixed",
      },
    });
    expect(mixed.ok).toBe(false);
    if (mixed.ok) throw new Error("expected missing prop block");
    expect(mixed.code).toBe("MISSING_REQUIRED_PROP");
    expect(mixed.files).toEqual([]);
    expect(fs.readFileSync(path.join(appDir, "src/App.ts"), "utf8")).toBe(before);
  });
});
