/// <reference types="@testing-library/jest-dom" />
import "@testing-library/jest-dom";
import { configure } from "@testing-library/react";

// Under CPU load (CI, several parallel workspaces) real async work such as
// IndexedDB, hashing and WASM loading is slow; the 1000 ms default for
// waitFor/findBy* is shorter than it can take. Passing waits return as soon as
// the condition holds, so a larger ceiling does not slow green runs.
configure({ asyncUtilTimeout: 15_000 });
