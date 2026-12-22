import { Component, type ErrorInfo, type ReactNode } from 'react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error details intentionally withheld from UI for cleanliness and safety.
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleGoHome = () => {
    window.location.assign('/');
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#FAF8F4] text-[#1C1917] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E5DFD3] rounded-xl p-8 text-center shadow-sm space-y-4">
          <h1 className="font-editorial text-2xl font-semibold text-[#1C1917]">
            页面加载遇到临时问题
          </h1>
          <p className="text-sm text-[#57534E] leading-relaxed">
            请尝试刷新页面或返回首页重试。如果问题持续出现，请联系教会同工协助处理。
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-5 py-2.5 text-sm font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-md transition-colors cursor-pointer"
            >
              刷新页面
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="px-5 py-2.5 text-sm font-medium text-[#1E3A5F] border border-[#D6CFC2] hover:bg-[#F3EFE6] rounded-md transition-colors cursor-pointer"
            >
              返回首页
            </button>
          </div>
        </div>
      </div>
    );
  }
}
