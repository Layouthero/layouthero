import {
  probeStorageCapabilities,
  type StorageCapabilityReport,
} from "./compatibility.ts";
import {
  isTemporaryModeEnabled,
  setTemporaryModeEnabled,
} from "./temporaryMode.ts";

export interface StorageCapabilityState {
  started: boolean;
  report: StorageCapabilityReport | null;
  temporaryMode: boolean;
}

export type StorageEditingGateState = "pending" | "blocked" | "ready";

/**
 * Editing stays closed until the probe has reported.
 * Denied or missing IndexedDB stays closed until the user turns temporary mode on.
 * A durability or quota warning does not block editing; the banner shows it first.
 */
export function editingGate(state: StorageCapabilityState): StorageEditingGateState {
  if (!state.started || state.temporaryMode) return "ready";
  if (!state.report) return "pending";
  if (state.report.indexedDb === "denied" || state.report.indexedDb === "unavailable") return "blocked";
  return "ready";
}

type Listener = () => void;

export interface StorageCapabilityStoreDeps {
  probe?: () => Promise<StorageCapabilityReport>;
  isTemporaryMode?: () => boolean;
  setTemporaryMode?: (enabled: boolean) => void;
}

export class StorageCapabilityStore {
  private state: StorageCapabilityState = {
    started: false,
    report: null,
    temporaryMode: false,
  };
  private readonly listeners = new Set<Listener>();
  private readonly probe: () => Promise<StorageCapabilityReport>;
  private readonly isTemporaryMode: () => boolean;
  private readonly setTemporaryMode: (enabled: boolean) => void;
  private startedPromise: Promise<void> | null = null;

  constructor(deps: StorageCapabilityStoreDeps = {}) {
    this.probe =
      deps.probe ??
      (() =>
        probeStorageCapabilities(undefined, (late) => this.applyLateReport(late)));
    this.isTemporaryMode = deps.isTemporaryMode ?? isTemporaryModeEnabled;
    this.setTemporaryMode = deps.setTemporaryMode ?? setTemporaryModeEnabled;
  }

  getState(): StorageCapabilityState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(patch: Partial<StorageCapabilityState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // The banner listener must not break storage capability probing.
      }
    }
  }

  start(): Promise<void> {
    if (this.startedPromise) return this.startedPromise;
    this.setState({
      started: true,
      temporaryMode: this.isTemporaryMode(),
    });
    this.startedPromise = (async () => {
      try {
        const report = await this.probe();
        this.setState({ report, temporaryMode: this.isTemporaryMode() });
      } catch {
        this.setState({ report: null, temporaryMode: this.isTemporaryMode() });
      }
    })();
    return this.startedPromise;
  }

  /**
   * The probe timed out (slow machine), reported "unavailable", and then answered for real:
   * replace the early verdict so a busy browser does not leave editing blocked.
   */
  applyLateReport(report: StorageCapabilityReport): void {
    if (!this.state.started) return;
    this.setState({ report, temporaryMode: this.isTemporaryMode() });
  }

  refreshTemporaryMode(): void {
    this.setState({ temporaryMode: this.isTemporaryMode() });
  }

  enableTemporaryMode(): void {
    this.setTemporaryMode(true);
    this.setState({ temporaryMode: true });
  }

  disableTemporaryMode(): void {
    this.setTemporaryMode(false);
    this.setState({ temporaryMode: false });
  }

  reset(): void {
    this.startedPromise = null;
    this.setState({ started: false, report: null, temporaryMode: false });
  }
}

export const storageCapabilityStore = new StorageCapabilityStore();

export function startStorageCapabilityProbe(): Promise<void> {
  return storageCapabilityStore.start();
}
