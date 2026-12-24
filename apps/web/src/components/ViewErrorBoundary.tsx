import * as React from "react";
import {
  getLocaleSnapshot,
  subscribeLocale,
  translate,
  type MessageKey,
  type MessageParams,
} from "../i18n/index.ts";
import { StatePanel } from "./StatePanel.tsx";
import { CrashReportDialog } from "../support/CrashReportDialog.tsx";
import { clearViewFault, readViewFault } from "./viewFaultInjection.ts";
import {
  clearViewFailures,
  recordViewFailure,
  VIEW_SAFE_MODE_THRESHOLD,
  type ViewScope,
} from "./viewSafeMode.ts";

export interface ViewErrorBoundaryProps {
  scope: ViewScope;
  label: string;
  children?: React.ReactNode;
  onDownloadRecovery?: () => Promise<boolean>;
  onSafeMode?: (scope: ViewScope) => void;
  onExitSafeMode?: () => void;
  resetKey?: string | number;
}

interface ViewErrorBoundaryState {
  error: Error | null;
  failureCount: number;
  safeMode: boolean;
  recoveryStatus: MessageKey | null;
  recoveryFailed: boolean;
  reportOpen: boolean;
}

export class ViewErrorBoundary extends React.Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  state: ViewErrorBoundaryState = {
    error: null,
    failureCount: 0,
    safeMode: false,
    recoveryStatus: null,
    recoveryFailed: false,
    reportOpen: false,
  };

  private unsubscribeLocale: (() => void) | null = null;

  /** Class components cannot use `useI18n`; read the active locale from the i18n module. */
  private t = (key: MessageKey, params?: MessageParams): string =>
    translate(getLocaleSnapshot(), key, params);

  componentDidMount(): void {
    this.unsubscribeLocale = subscribeLocale(() => this.forceUpdate());
  }

  componentWillUnmount(): void {
    this.unsubscribeLocale?.();
    this.unsubscribeLocale = null;
  }

  static getDerivedStateFromError(error: Error): Partial<ViewErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error): void {
    const count = recordViewFailure(this.props.scope);
    const safeMode = count >= VIEW_SAFE_MODE_THRESHOLD;
    this.setState({ failureCount: count, safeMode });
    if (safeMode) {
      try {
        this.props.onSafeMode?.(this.props.scope);
      } catch {
        // Safe-mode notification must not break the fallback.
      }
    }
    void error;
  }

  componentDidUpdate(prevProps: ViewErrorBoundaryProps): void {
    if (
      prevProps.resetKey !== this.props.resetKey &&
      this.props.resetKey !== undefined &&
      this.state.error &&
      !this.state.safeMode
    ) {
      this.setState({ error: null });
    }
  }

  private retry = (): void => {
    this.setState({ error: null, recoveryStatus: null, recoveryFailed: false });
  };

  private clearAndRetry = (): void => {
    clearViewFailures(this.props.scope);
    clearViewFault();
    this.setState({
      error: null,
      failureCount: 0,
      safeMode: false,
      recoveryStatus: null,
      recoveryFailed: false,
    });
    this.props.onExitSafeMode?.();
  };

  private downloadRecovery = async (): Promise<void> => {
    const callback = this.props.onDownloadRecovery;
    if (!callback) return;
    try {
      const ok = await callback();
      this.setState({
        recoveryStatus: ok ? "viewError.recoveryDone" : "viewError.recoveryFailed",
        recoveryFailed: !ok,
      });
    } catch {
      this.setState({
        recoveryStatus: "viewError.recoveryFailed",
        recoveryFailed: true,
      });
    }
  };

  render(): React.ReactNode {
    const { error, failureCount, safeMode, recoveryStatus, recoveryFailed, reportOpen } = this.state;
    if (!error) return this.props.children;
    const detail = error.message || this.t("viewError.unknown");
    const compact = "lh-button lh-button--comfortable";
    const secondary = `${compact} lh-button--ghost`;
    return (
      <StatePanel
        kind="error"
        role="alert"
        headingLevel={2}
        className="lh-view-error"
        title={this.t("viewError.title", { label: this.props.label })}
        testId={`view-error-${this.props.scope}`}
        extra={{ "data-safe-mode": safeMode ? "true" : "false" }}
        actions={
          <>
            {this.props.onDownloadRecovery ? (
              <button
                type="button"
                className={`${compact} lh-button--primary`}
                onClick={() => void this.downloadRecovery()}
              >
                {this.t("viewError.download")}
              </button>
            ) : (
              <a className={`${compact} lh-button--primary`} href="/projects">
                {this.t("viewError.toProjects")}
              </a>
            )}
            <button
              type="button"
              className={secondary}
              onClick={safeMode ? this.clearAndRetry : this.retry}
            >
              {safeMode ? this.t("viewError.exitSafe") : this.t("viewError.retry")}
            </button>
            <button type="button" className={secondary} onClick={() => this.setState({ reportOpen: true })}>
              {this.t("crash.open")}
            </button>
            {this.props.scope === "shell" ? (
              <button type="button" className={secondary} onClick={() => window.location.reload()}>
                {this.t("viewError.reload")}
              </button>
            ) : null}
          </>
        }
      >
        <p>
          {safeMode
            ? this.t("viewError.safeModeBody")
            : this.t("viewError.containedBody")}
        </p>
        <p className="lh-view-error-detail">{this.t("viewError.detail", { detail })}</p>
        <p className="lh-view-error-count">
          {this.t("viewError.count", { count: failureCount })}
        </p>
        {recoveryStatus ? (
          <p
            className={`lh-alert ${recoveryFailed ? "lh-alert--error" : "lh-alert--success"} lh-state__error`}
            // No role of its own: the panel is already role="alert", and a nested live region would be read twice.
            data-testid="view-recovery-status"
          >
            {this.t(recoveryStatus)}
          </p>
        ) : null}
        {reportOpen ? (
          <CrashReportDialog error={error} view={this.props.scope} onClose={() => this.setState({ reportOpen: false })} />
        ) : null}
      </StatePanel>
    );
  }
}

export function ViewFaultProbe({ scope }: { scope: ViewScope }): null {
  if (readViewFault(scope)) {
    throw new Error(translate(getLocaleSnapshot(), "viewError.injected", { scope }));
  }
  return null;
}
