import { Component, type ErrorInfo, type ReactNode } from 'react';
import * as Sentry from '@sentry/react-native';
import { resetKeysChanged } from '../lib/errorBoundary';

type FallbackProps = { error: Error; reset: () => void };
type Props = {
  children: ReactNode;
  fallback: (props: FallbackProps) => ReactNode;
  /** Where the boundary sits ("root", "screen"); sent to Sentry as a tag. */
  context: string;
  /** When any of these change (for example the screen or its parameters) the boundary tries to draw its children again. */
  resetKeys?: readonly unknown[];
};
type State = { error: Error | null };

/**
 * Catches an error thrown while a screen draws, so one broken screen shows "Something went wrong" with a way out
 * instead of closing the whole app. The error goes to Sentry (a no-op in development or without a DSN).
 * Errors in event handlers and async code are not caught by React boundaries; those are handled where they happen.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    Sentry.captureException(error, { tags: { boundary: this.props.context }, contexts: { react: { componentStack: info.componentStack ?? '' } } });
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && resetKeysChanged(previous.resetKeys, this.props.resetKeys)) this.reset();
  }

  reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    return error ? this.props.fallback({ error, reset: this.reset }) : this.props.children;
  }
}
