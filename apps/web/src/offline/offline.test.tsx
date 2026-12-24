import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  detectOfflineSupport,
  OFFLINE_REQUIREMENTS_MESSAGE,
} from "./offlineSupport.ts";
import {
  decideUpdateAction,
  UPDATE_AVAILABLE_MESSAGE,
  UPDATE_DEFERRED_MESSAGE,
  UPDATE_READY_MESSAGE,
} from "./updatePolicy.ts";
import { OfflineRuntime, offlineRuntime } from "./registerOffline.ts";
import { OfflineBanner, resetOfflineNoteForTests } from "../components/OfflineBanner.tsx";
import { pl } from "../i18n/index.ts";
import { readAppVersion, versionedAssetUrl } from "./version.ts";

class FakeWorker extends EventTarget {
  state = "installed";
  messages: Array<{ type?: string; version?: string }> = [];
  version: string;

  constructor(version: string) {
    super();
    this.version = version;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.messages.push(message as { type?: string; version?: string });
    const data = message as { type?: string };
    if (data.type === "GET_VERSION" && transfer && transfer[0]) {
      (transfer[0] as MessagePort).postMessage({ type: "VERSION", version: this.version });
    }
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
}

class FakeServiceWorker extends EventTarget {
  controller: FakeWorker | null = null;
  registration = new FakeRegistration();
  ready: Promise<FakeRegistration>;

  constructor() {
    super();
    this.ready = Promise.resolve(this.registration);
  }

  register = vi.fn(async () => this.registration);
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

describe("RS14 offline support requirements", () => {
  it("lists the missing capabilities when the browser cannot keep an offline shell", () => {
    const support = detectOfflineSupport({
      serviceWorker: undefined,
      caches: undefined,
      indexedDB: undefined,
    });
    expect(support.supported).toBe(false);
    expect(support.missing).toEqual(["serviceWorker", "caches", "indexedDB"]);
    expect(support.detail).toBe(OFFLINE_REQUIREMENTS_MESSAGE);
    // In words for the person: what does not work, that the projects are safe, and what helps.
    expect(pl[support.detail]).toMatch(/bez internetu/);
    expect(pl[support.detail]).toMatch(/Projekty są na tym urządzeniu/);
    expect(pl[support.detail]).toMatch(/aktualnej przeglądarce, poza oknem prywatnym/);
  });

  it("reports supported with all required capabilities present", () => {
    const support = detectOfflineSupport({
      serviceWorker: { register: () => undefined },
      caches: { open: () => undefined },
      indexedDB: {},
    });
    expect(support.supported).toBe(true);
    expect(support.missing).toEqual([]);
  });

  it("shows an explicit requirement message instead of an empty shell on first launch without a cache", async () => {
    offlineRuntime.stop();
    await offlineRuntime.start();
    const state = offlineRuntime.getState();
    expect(state.started).toBe(true);
    expect(state.registration).toBe("unsupported");
    render(<OfflineBanner />);
    const notice = screen.getByTestId("offline-requirements");
    expect(notice).toHaveTextContent(pl[OFFLINE_REQUIREMENTS_MESSAGE]);
  });

  it("the requirement note closes once it is read, and stays closed when the view changes", async () => {
    offlineRuntime.stop();
    await offlineRuntime.start();
    const first = render(<OfflineBanner />);
    fireEvent.click(screen.getByRole("button", { name: pl["offline.dismiss"] }));
    expect(screen.queryByTestId("offline-requirements")).toBeNull();
    first.unmount();
    render(<OfflineBanner />);
    expect(screen.queryByTestId("offline-requirements")).toBeNull();
    resetOfflineNoteForTests();
  });

  it("versions fixed-path assets such as WASM by the app version", () => {
    expect(versionedAssetUrl("/lh_adapter.wasm", "abc123")).toBe("/lh_adapter.wasm?v=abc123");
    expect(versionedAssetUrl("/lh_adapter.wasm?x=1", "abc123")).toBe("/lh_adapter.wasm?x=1&v=abc123");
    const meta = document.createElement("meta");
    meta.name = "lh-app-version";
    meta.content = "v-test";
    document.head.appendChild(meta);
    expect(readAppVersion()).toBe("v-test");
    meta.remove();
    expect(readAppVersion()).toBe("dev");
  });
});

describe("RS15 versioned cache update policy", () => {
  it("offers the update when clean and never activates without request or prior deferral", () => {
    expect(
      decideUpdateAction({
        waitingVersion: "B",
        currentVersion: "A",
        dirty: false,
        requested: false,
        deferred: false,
      }),
    ).toBe("offer");
  });

  it("keeps offering without switching while dirty until the user asks for the update", () => {
    expect(
      decideUpdateAction({
        waitingVersion: "B",
        currentVersion: "A",
        dirty: true,
        requested: false,
        deferred: false,
      }),
    ).toBe("offer");
  });

  it("defers activation while the editor has unsaved changes after a request or prior deferral", () => {
    expect(
      decideUpdateAction({
        waitingVersion: "B",
        currentVersion: "A",
        dirty: true,
        requested: true,
        deferred: false,
      }),
    ).toBe("defer");
    expect(
      decideUpdateAction({
        waitingVersion: "B",
        currentVersion: "A",
        dirty: true,
        requested: false,
        deferred: true,
      }),
    ).toBe("defer");
  });

  it("activates after the documents are saved (deferred or explicitly requested)", () => {
    expect(
      decideUpdateAction({
        waitingVersion: "B",
        currentVersion: "A",
        dirty: false,
        requested: true,
        deferred: false,
      }),
    ).toBe("activate");
    expect(
      decideUpdateAction({
        waitingVersion: "B",
        currentVersion: "A",
        dirty: false,
        requested: false,
        deferred: true,
      }),
    ).toBe("activate");
  });

  it("does nothing when the waiting version equals the running version or is absent", () => {
    expect(
      decideUpdateAction({
        waitingVersion: null,
        currentVersion: "A",
        dirty: false,
        requested: true,
        deferred: false,
      }),
    ).toBe("none");
    expect(
      decideUpdateAction({
        waitingVersion: "A",
        currentVersion: "A",
        dirty: false,
        requested: true,
        deferred: false,
      }),
    ).toBe("none");
  });

  it("defers a waiting version while dirty, then activates it only after the session is saved", async () => {
    const sw = new FakeServiceWorker();
    const waiting = new FakeWorker("B");
    sw.registration.waiting = waiting;
    const runtime = new OfflineRuntime({
      serviceWorker: sw as unknown,
      caches: { open: () => undefined },
      indexedDB: {},
      version: () => "A",
    });
    await runtime.start();
    await flush();
    expect(runtime.getState().currentVersion).toBe("A");
    expect(runtime.getState().waitingVersion).toBe("B");
    expect(runtime.getState().notice).toBe(UPDATE_AVAILABLE_MESSAGE);

    runtime.setDirty(true);
    runtime.requestUpdate();
    expect(runtime.getState().notice).toBe(UPDATE_DEFERRED_MESSAGE);
    expect(waiting.messages.some((message) => message.type === "SKIP_WAITING")).toBe(false);

    runtime.notifySessionSaved();
    await flush();
    expect(runtime.getState().dirty).toBe(false);
    expect(waiting.messages.some((message) => message.type === "SKIP_WAITING")).toBe(true);
    expect(runtime.getState().waitingVersion).toBeNull();
    expect(runtime.getState().notice).toBe(UPDATE_READY_MESSAGE);
    expect(runtime.getState().lastActivationAt).not.toBeNull();
  });

  it("does not register a service worker when offline support is missing", async () => {
    const runtime = new OfflineRuntime({
      serviceWorker: null,
      caches: { open: () => undefined },
      indexedDB: {},
      version: () => "A",
    });
    await runtime.start();
    expect(runtime.getState().registration).toBe("unsupported");
    expect(runtime.getState().notice).toBe(OFFLINE_REQUIREMENTS_MESSAGE);
  });
});

beforeEach(() => {
  offlineRuntime.stop();
});
