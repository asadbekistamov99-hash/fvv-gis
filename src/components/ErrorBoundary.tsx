import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'Kutilmagan ilova xatosi yuz berdi.',
    };
  }

  componentDidCatch(error: unknown) {
    console.error('[FVV GIS ErrorBoundary]', error);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          data-testid="app_error_boundary"
          className="min-h-screen w-screen flex items-center justify-center bg-[#081320] text-[#E6F2F6] p-6"
        >
          <div className="max-w-md w-full rounded-3xl bg-[#0F2134] border border-[#29445B] p-6 text-center space-y-4 shadow-2xl">
            <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/40 text-red-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-extrabold">Xatolik yuz berdi</h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                Ilova qismida kutilmagan xato aniqlandi. Mahalliy demo ma’lumotlaringiz saqlanib qolgan.
              </p>
              {this.state.message && (
                <p className="text-[11px] font-mono text-red-300 bg-black/25 rounded-xl p-2.5 break-words mt-2">
                  {this.state.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full h-11 rounded-xl bg-[#4FD8EB] text-[#00363E] text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer hover:opacity-95"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Sahifani qayta yuklash</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
