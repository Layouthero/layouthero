// Measurements in the built app, not tests: they pass or fail nothing and need a quiet machine.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["src/real/*.speed.ts"], fileParallelism: false, disableConsoleIntercept: true },
});
