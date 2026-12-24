import type { MessageKey } from "../i18n/pl.ts";
import {
  detectOfflineSupport,
  OFFLINE_REQUIREMENTS_MESSAGE,
  type OfflineSupport,
} from "./offlineSupport.ts";
import {
  decideUpdateAction,
  UPDATE_AVAILABLE_MESSAGE,
  UPDATE_DEFERRED_MESSAGE,
  UPDATE_READY_MESSAGE,
} from "./updatePolicy.ts";
import { readAppVersion, versionedAssetUrl } from "./version.ts";

export interface OfflineRuntimeState {
  started: boolean;
  support: OfflineSupport;
  registration: "idle" | "unsupported" | "pending" | "ready" | "failed";
  registrationError: string | null;
  currentVersion: string;
  waitingVersion: string | null;
  updateRequested: boolean;
  updateDeferred: boolean;
  dirty: boolean;
  /** Message key; the banner translates it. */
  notice: MessageKey | null;
  lastActivationAt: string | null;
}

type Listener = () => void;

interface ServiceWorkerLike extends EventTarget {
  controller: ServiceWorkerLike | null;
  state?: string;
  ready: Promise<ServiceWorkerRegistrationLike>;
  register(scriptUrl: string): Promise<ServiceWorkerRegistrationLike>;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

interface ServiceWorkerRegistrationLike extends EventTarget {
  installing: ServiceWorkerLike | null;
  waiting: ServiceWorkerLike | null;
  active: ServiceWorkerLike | null;
  update?(): Promise<void>;
}

interface WorkerLike extends EventTarget {
  state?: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

export interface OfflineRuntimeDeps {
  serviceWorker?: ServiceWorkerLike | null;
  caches?: unknown;
  indexedDB?: unknown;
  version?: () => string;
  now?: () => string;
}

function initialState(support: OfflineSupport, version: string): OfflineRuntimeState {
  return {
    started: false,
    support,
    registration: "idle",
    registrationError: null,
    currentVersion: version,
    waitingVersion: null,
    updateRequested: false,
    updateDeferred: false,
    dirty: false,
    notice: null,
    lastActivationAt: null,
  };
}

function queryWorkerVersion(worker: WorkerLike): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 1500);
    const channel = typeof MessageChannel !== "undefined" ? new MessageChannel() : null;
    if (!channel) {
      finish(null);
      return;
    }
    channel.port1.onmessage = (event: MessageEvent) => {
      clearTimeout(timer);
      const data = event.data as { type?: string; version?: string } | null;
      finish(data?.type === "VERSION" && typeof data.version === "string" ? data.version : null);
    };
    try {
      worker.postMessage({ type: "GET_VERSION" }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

export class OfflineRuntime {
  private state: OfflineRuntimeState;
  private readonly listeners = new Set<Listener>();
  private readonly deps: OfflineRuntimeDeps;
  private sw: ServiceWorkerLike | null = null;
  private registration: ServiceWorkerRegistrationLike | null = null;
  private startedPromise: Promise<void> | null = null;
  private readonly onUpdateFound = () => this.watchInstalling();
  private readonly onMessage = () => {
    // Worker -> page messages are currently only used through MessageChannel ports.
  };
  private readonly onControllerChange = () => {
    void this.reportClientVersion();
  };

  constructor(deps: OfflineRuntimeDeps = {}) {
    this.deps = deps;
    const version = this.resolveVersion();
    const support = this.resolveSupport();
    this.state = initialState(support, version);
  }

  private resolveVersion(): string {
    return this.deps.version ? this.deps.version() : readAppVersion();
  }

  private resolveSupport(): OfflineSupport {
    if (
      this.deps.serviceWorker !== undefined ||
      this.deps.caches !== undefined ||
      this.deps.indexedDB !== undefined
    ) {
      return detectOfflineSupport({
        serviceWorker: this.deps.serviceWorker,
        caches: this.deps.caches,
        indexedDB: this.deps.indexedDB,
      });
    }
    return detectOfflineSupport();
  }

  getState(): OfflineRuntimeState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<OfflineRuntimeState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // UI listeners must not break the offline runtime.
      }
    }
  }

  assetUrl(path: string): string {
    return versionedAssetUrl(path, this.state.currentVersion);
  }

  start(): Promise<void> {
    if (this.startedPromise) return this.startedPromise;
    const support = this.resolveSupport();
    const version = this.resolveVersion();
    this.setState({ started: true, support, currentVersion: version });
    if (!support.supported) {
      this.setState({
        registration: "unsupported",
        notice: OFFLINE_REQUIREMENTS_MESSAGE,
      });
      this.startedPromise = Promise.resolve();
      return this.startedPromise;
    }
    const sw =
      (this.deps.serviceWorker as ServiceWorkerLike | undefined) ??
      (typeof navigator !== "undefined"
        ? (navigator.serviceWorker as unknown as ServiceWorkerLike | undefined)
        : undefined) ??
      null;
    this.sw = sw;
    if (!sw) {
      this.setState({
        registration: "unsupported",
        support: detectOfflineSupport({
          serviceWorker: undefined,
          caches: this.deps.caches,
          indexedDB: this.deps.indexedDB,
        }),
        notice: OFFLINE_REQUIREMENTS_MESSAGE,
      });
      this.startedPromise = Promise.resolve();
      return this.startedPromise;
    }
    this.setState({ registration: "pending" });
    this.startedPromise = (async () => {
      try {
        const registration = await sw.register("/sw.js");
        this.registration = registration;
        registration.addEventListener("updatefound", this.onUpdateFound);
        await this.waitForReady(sw);
        sw.addEventListener("controllerchange", this.onControllerChange);
        if ("addEventListener" in sw) {
          sw.addEventListener("message", this.onMessage as EventListener);
        }
        this.setState({ registration: "ready", registrationError: null, notice: null });
        await this.reportClientVersion();
        if (registration.waiting) {
          await this.handleWaiting(registration.waiting);
        } else if (registration.installing) {
          this.watchInstalling();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.setState({
          registration: "failed",
          registrationError: message,
          notice: OFFLINE_REQUIREMENTS_MESSAGE,
        });
      }
    })();
    return this.startedPromise;
  }

  private waitForReady(sw: ServiceWorkerLike): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(finish, 4000);
      void sw.ready.then(
        () => {
          clearTimeout(timer);
          finish();
        },
        () => {
          clearTimeout(timer);
          finish();
        },
      );
    });
  }

  private watchInstalling(): void {
    const registration = this.registration;
    const installing = registration?.installing;
    if (!registration || !installing) return;
    installing.addEventListener("statechange", () => {
      if (installing.state !== "installed") return;
      // First install has no controller: the worker activates itself and there is no update.
      if (!this.sw?.controller) return;
      void this.handleWaiting(installing);
    });
  }

  private async handleWaiting(worker: WorkerLike): Promise<void> {
    const version = await queryWorkerVersion(worker);
    if (version && version === this.state.currentVersion) return;
    this.setState({
      waitingVersion: version ?? "nowa",
      notice: decideUpdateAction({
        waitingVersion: version ?? "nowa",
        currentVersion: this.state.currentVersion,
        dirty: this.state.dirty,
        requested: false,
        deferred: false,
      }) === "defer"
        ? UPDATE_DEFERRED_MESSAGE
        : UPDATE_AVAILABLE_MESSAGE,
    });
    this.evaluateUpdatePolicy();
  }

  private async reportClientVersion(): Promise<void> {
    const sw = this.sw;
    if (!sw) return;
    const target = (sw.controller ?? this.registration?.active) as WorkerLike | null;
    if (!target) return;
    try {
      target.postMessage({ type: "CLIENT_VERSION", version: this.state.currentVersion });
    } catch {
      // Best-effort: cache retention still keeps other versions readable.
    }
  }

  /** Editor calls this whenever unsaved changes appear or disappear. */
  setDirty(dirty: boolean): void {
    if (this.state.dirty === dirty) return;
    this.setState({ dirty });
    this.evaluateUpdatePolicy();
  }

  /** User asks to switch to the waiting version now (from the update notice). */
  requestUpdate(): void {
    this.setState({ updateRequested: true });
    this.evaluateUpdatePolicy();
  }

  private evaluateUpdatePolicy(): void {
    const action = decideUpdateAction({
      waitingVersion: this.state.waitingVersion,
      currentVersion: this.state.currentVersion,
      dirty: this.state.dirty,
      requested: this.state.updateRequested,
      deferred: this.state.updateDeferred,
    });
    if (action === "none") {
      if (
        this.state.waitingVersion === null &&
        (this.state.updateRequested || this.state.updateDeferred)
      ) {
        this.setState({
          updateRequested: false,
          updateDeferred: false,
        });
      }
      return;
    }
    if (action === "offer") {
      this.setState({ notice: UPDATE_AVAILABLE_MESSAGE });
      return;
    }
    if (action === "defer") {
      this.setState({
        updateDeferred: true,
        notice: UPDATE_DEFERRED_MESSAGE,
      });
      return;
    }
    const waiting = this.registration?.waiting as WorkerLike | null;
    if (!waiting) return;
    this.setState({
      updateRequested: false,
      updateDeferred: false,
      notice: UPDATE_READY_MESSAGE,
      lastActivationAt: this.deps.now ? this.deps.now() : new Date().toISOString(),
      waitingVersion: null,
    });
    try {
      waiting.postMessage({ type: "SKIP_WAITING" });
    } catch {
      // The worker may already be activating.
    }
  }

  /** Called when a session saves successfully so a deferred update can run now. */
  notifySessionSaved(): void {
    if (!this.state.dirty) return;
    this.setDirty(false);
  }

  stop(): void {
    if (this.registration) {
      this.registration.removeEventListener("updatefound", this.onUpdateFound);
    }
    if (this.sw) {
      this.sw.removeEventListener("controllerchange", this.onControllerChange);
    }
    this.registration = null;
    this.sw = null;
    this.startedPromise = null;
    this.setState({ started: false });
  }
}

export const offlineRuntime = new OfflineRuntime();

export function startOfflineRuntime(): Promise<void> {
  return offlineRuntime.start();
}
