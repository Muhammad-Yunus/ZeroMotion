import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clientLogger } from '../lib/clientLogger';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected interface error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    clientLogger.error('react-boundary', error?.message || 'Unhandled React error', {
      error,
      componentStack: info.componentStack?.slice(0, 800),
    });
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-100 text-slate-900">
          <div className="max-w-md w-full rounded-3xl bg-white border border-slate-200 shadow-lg p-8 text-center">
            <h1 className="text-lg font-bold mb-2">Workspace Recovery</h1>
            <p className="text-xs text-slate-600 mb-5 leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ background: 'linear-gradient(135deg, #EC4899 0%, #8B5CF6 100%)' }}
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
