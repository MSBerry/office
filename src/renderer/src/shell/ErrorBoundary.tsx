import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  message?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = {};

  static getDerivedStateFromError(error: unknown): State {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // 交给主进程记进日志文件：界面自己的 console 用户发不过来
    window.kaijuan.log.write(`界面异常 ${error.message}\n${info.componentStack ?? ''}`);
  }

  override render(): ReactNode {
    if (this.state.message === undefined) return this.props.children;
    return (
      <div className="space-y-3 p-6 text-sm">
        <div className="font-semibold">出错了</div>
        <div className="text-zinc-600">{this.state.message}</div>
        <button
          type="button"
          className="rounded border border-zinc-300 px-3 py-1 hover:bg-zinc-100"
          onClick={() => window.kaijuan.log.revealFolder()}
        >
          打开日志文件夹
        </button>
      </div>
    );
  }
}
