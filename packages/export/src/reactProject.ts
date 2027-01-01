// Runnable React project from a Document: package.json, Vite entry, components, styles, README.
// Everything is derived from the document and the React exporter, so the output is deterministic
// (no timestamps, sorted keys). Only dependencies the LayoutHero repo itself already uses are listed.
import { iconNoticeFiles } from "./iconNotice";
import type { Document } from "@layouthero/core";
import type { ExportBinaryFile, ExportDiagnostic, ExportOptions } from "./types";
import { exportBaseCss, exportReact, exportReactResponsiveCss, exportReactStateCss, htmlPage, reactRootComponentNames } from "./html";
import { exportPages, pageClass } from "./pages";
import { EMPTY_PREPARED_SITE, pageHead, REACT_SITE_NO_HEAD_MESSAGE, siteDocumentFiles, unpreparedSiteNotes } from "./siteSharing";
import { slugOf } from "@layouthero/core";

/** Exact versions of the toolchain LayoutHero's own web app builds with. */
export const REACT_PROJECT_DEPENDENCIES: Readonly<Record<string, string>> = {
  react: "19.3.1",
  "react-dom": "19.3.1",
};
export const REACT_PROJECT_DEV_DEPENDENCIES: Readonly<Record<string, string>> = {
  "@types/react": "19.3.4",
  "@types/react-dom": "19.3.0",
  "@vitejs/plugin-react": "6.3.1",
  typescript: "7.0.2",
  vite: "8.4.4",
};

export interface ReactProjectFile {
  path: string;
  content: string;
}

export interface ReactProjectResult {
  /** Sorted by path. */
  files: ReactProjectFile[];
  /** Site icon, social pictures, sitemap.xml and robots.txt: served from `public/`. */
  siteFiles?: ExportBinaryFile[];
  diagnostics: ExportDiagnostic[];
}

function sortedObject(input: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(input).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function exportReactProject(document: Document, options: Omit<ExportOptions, "format"> = {}): ReactProjectResult {
  const opts: ExportOptions = { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, ...options, format: "react" };
  const prepared = opts.site ?? EMPTY_PREPARED_SITE;
  const react = exportReact(document, opts);
  const pages = exportPages(document);
  const siteDocs = siteDocumentFiles(
    document,
    pages.map((page, index) => ({ id: document.manifest.pages[index]?.id.value ?? page.document.manifest.pages[0]!.id.value, slug: page.slug, page: document.manifest.pages[index] ?? page.document.manifest.pages[0]! })),
    pages.map((page, index) => ({ path: `${page.slug}.html`, pageName: (document.manifest.pages[index] ?? page.document.manifest.pages[0]!).name })),
  );
  const diagnostics: ExportDiagnostic[] = [
    ...react.diagnostics.filter((entry) => !(entry.ruleId === "SITE_SHARING_NOTE" && entry.message === REACT_SITE_NO_HEAD_MESSAGE)),
    ...prepared.diagnostics,
    ...siteDocs.diagnostics,
    ...(options.site === undefined ? unpreparedSiteNotes(document) : []),
  ];
  const styles = exportBaseCss(document, opts) + exportReactResponsiveCss(document, opts) + exportReactStateCss(document, opts);
  const title = document.manifest.title;
  const name = slugOf(title) || "layouthero-export";
  const box = (page: (typeof pages)[number], index: number, indent: string): string[] => [
    `${indent}<div className="${["lh-document", pageClass(document, index)].filter(Boolean).join(" ")}" id=${JSON.stringify(document.manifest.document_id.value)}>`,
    ...reactRootComponentNames(page.document).map((root) => `${indent}  <${root} />`),
    `${indent}</div>`,
  ];
  // The project keeps every rule in src/styles.css, so the single-file export's import goes.
  const components = react.files[0]!.content.replace(/^import "\.\/Document-[^"]+\.css";\n/, "");

  const pkg = {
    name,
    private: true,
    version: "0.0.0",
    type: "module",
    scripts: { dev: "vite", build: "tsc --noEmit && vite build", typecheck: "tsc --noEmit", preview: "vite preview" },
    dependencies: sortedObject(REACT_PROJECT_DEPENDENCIES),
    devDependencies: sortedObject(REACT_PROJECT_DEV_DEPENDENCIES),
  };

  const files: ReactProjectFile[] = [
    ...iconNoticeFiles(document),
    { path: "package.json", content: `${JSON.stringify(pkg, null, 2)}\n` },
    ...pages.map((page, index) => {
      const sourcePage = document.manifest.pages[index] ?? page.document.manifest.pages[0]!;
      const head = pageHead(document, sourcePage, page.slug, page.title, prepared);
      return {
        path: `${page.slug}.html`,
        content: `${htmlPage({ title: head.title, lang: page.lang, meta: head.meta }, [], [`<div id="root"${pages.length === 1 ? "" : ` data-page="${page.slug}"`}></div>`, '<script type="module" src="/src/main.tsx"></script>'].join("\n"))}\n`,
      };
    }),
    {
      path: "vite.config.ts",
      content: [
        'import react from "@vitejs/plugin-react";',
        'import { defineConfig } from "vite";',
        "",
        "// base './' keeps the build relocatable (open dist/ from any folder or static host).",
        ...(pages.length === 1
          ? ['export default defineConfig({ base: "./", plugins: [react()] });']
          : [
              "export default defineConfig({",
              '  base: "./",',
              "  plugins: [react()],",
              "  // One HTML file per page of the design.",
              `  build: { rolldownOptions: { input: ${JSON.stringify(pages.map((page) => `${page.slug}.html`))} } },`,
              "});",
            ]),
        "",
      ].join("\n"),
    },
    {
      path: "tsconfig.json",
      content: `${JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            lib: ["ES2022", "DOM"],
            module: "ESNext",
            moduleResolution: "bundler",
            jsx: "react-jsx",
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            types: ["vite/client"],
          },
          include: ["src", "vite.config.ts"],
        },
        null,
        2,
      )}\n`,
    },
    {
      path: "src/main.tsx",
      content: [
        'import { StrictMode } from "react";',
        'import { createRoot } from "react-dom/client";',
        'import { App } from "./App";',
        'import "./styles.css";',
        "",
        ...(pages.length === 1
          ? ['createRoot(document.getElementById("root")!).render(', "  <StrictMode>", "    <App />"]
          : ['const root = document.getElementById("root")!;', "createRoot(root).render(", "  <StrictMode>", "    <App page={root.dataset.page} />"]),
        "  </StrictMode>,",
        ");",
        "",
      ].join("\n"),
    },
    {
      path: "src/App.tsx",
      content: [
        ...(pages.length === 1 ? [] : ['import type { JSX } from "react";']),
        `import { ${reactRootComponentNames(document).join(", ")} } from "./components/Document";`,
        "",
        ...(pages.length === 1
          ? ["export function App() {", "  return (", ...box(pages[0]!, 0, "    "), "  );", "}"]
          : [
              "/** The pages by the name of their HTML file. */",
              "const pages: Record<string, () => JSX.Element> = {",
              ...pages.flatMap((page, index) => [`  ${JSON.stringify(page.slug)}: () => (`, ...box(page, index, "    "), "  ),"]),
              "};",
              "",
              'export function App({ page = "index" }: { page?: string }) {',
              '  return (pages[page] ?? pages["index"]!)();',
              "}",
            ]),
        "",
      ].join("\n"),
    },
    { path: "src/components/Document.tsx", content: components },
    { path: "src/styles.css", content: styles },
    {
      path: "README.md",
      content: [
        `# ${title}`,
        "",
        "React project exported from LayoutHero. The layers are absolutely positioned or flow in",
        "auto-layout frames exactly as the exporter computed them; edit `src/components/Document.tsx`.",
        ...(pages.length === 1 ? [] : ["", "Each page of the design has its own HTML file:", "", ...pages.map((page) => `- \`${page.slug}.html\`: ${page.title.replace(/\s+/g, " ")}`)]),
        "",
        "## Run",
        "",
        "```sh",
        "npm install",
        "npm run dev        # development server",
        "npm run build      # typecheck + production build into dist/",
        "```",
        "",
        "Needs Node.js 22 or newer. Dependency versions are pinned to the ones LayoutHero builds with.",
        "",
        `Source: document ${document.manifest.document_id.value}, revision ${document.manifest.revision}.`,
        "Assets: images are in `public/assets/` and referenced by relative URL.",
        "An image the project did not have at export time is missing there; the export diagnostics name it.",
        ...(styles.includes("@font-face") ? ["The fonts of the design are in `src/fonts/`, with their licence."] : []),
        "",
      ].join("\n"),
    },
  ];
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const encoder = new TextEncoder();
  const siteFiles: ExportBinaryFile[] = [
    ...prepared.files,
    ...siteDocs.files.map((file) => ({
      path: file.path,
      bytes: encoder.encode(file.content),
      mimeType: file.path.endsWith(".xml") ? "application/xml;charset=utf-8" : "text/plain;charset=utf-8",
    })),
    ...siteDocs.customFiles,
  ];
  return { files, ...(siteFiles.length > 0 ? { siteFiles } : {}), diagnostics };
}
