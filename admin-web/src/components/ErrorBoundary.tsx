import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportClientError } from '../lib/clientErrors';

type State = { error: Error | null };

/** Keeps a render error from blanking the console, and shows it on the Issues page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void reportClientError({ kind: 'render_crash', message: error.message || 'Unknown render error', stack: [error.stack, info.componentStack].filter(Boolean).join('\n') });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty-state">
        <div className="empty-icon">!</div>
        <h1>Something went wrong</h1>
        <p>The console hit an unexpected error. Reloading usually fixes it. The error was reported to the Issues page.</p>
        <button className="primary-action" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
