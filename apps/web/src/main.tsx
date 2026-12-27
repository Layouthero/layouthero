import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { focusWhatIsPressed } from "./components/pressFocus.ts";
import { redrawBeforeLetters } from "./components/redrawBeforeLetters.ts";
import { startOfflineRuntime } from "./offline/registerOffline.ts";
import { startStorageCapabilityProbe } from "./storage/storageCapabilityStore.ts";
import { applyLocaleToDocument, followBrowserLanguage, getLocaleSnapshot } from "./i18n/index.ts";

followBrowserLanguage();
applyLocaleToDocument(getLocaleSnapshot());
focusWhatIsPressed();
redrawBeforeLetters();

// Probe before the first paint so edit routes stay closed until durability is known.
void startStorageCapabilityProbe();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

declare global {
  interface Window {
    __lhBooted?: boolean;
    __lhBootTimer?: number;
  }
}
window.__lhBooted = true;
if (typeof window.__lhBootTimer === "number") {
  window.clearTimeout(window.__lhBootTimer);
}
// A slow start: "has not started yet" is on the page already and is no longer true.
document.getElementById("lh-boot-fallback")?.remove();

void startOfflineRuntime();
