import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error occurred.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-white rounded-lg border border-zinc-200 border-l-4 border-l-red-700 p-6 max-w-xl mx-auto my-8 space-y-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex items-center gap-2 text-zinc-900 font-semibold text-sm">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
            <span>View encountered a rendering error</span>
          </div>
          <p className="text-xs text-zinc-600 font-mono break-words">
            {this.state.message}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: "" })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reload View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
