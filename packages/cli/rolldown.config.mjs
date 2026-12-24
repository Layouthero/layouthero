import { defineConfig } from "rolldown";

// Bundles the CLI and its workspace deps (TS sources) into one Node ESM file.
export default defineConfig({
  input: "src/index.ts",
  platform: "node",
  // Only `code compare` needs it; it is loaded then and never bundled.
  external: ["playwright"],
  output: {
    file: "dist/layouthero.mjs",
    format: "esm",
    banner: "#!/usr/bin/env node",
    codeSplitting: false,
  },
});
