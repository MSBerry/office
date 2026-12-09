import type { DocumentModule } from './module.ts';
import { useShellStore } from './store.ts';

interface StatusBarProps {
  module?: DocumentModule;
}

export function StatusBar({ module }: StatusBarProps): React.JSX.Element {
  const appInfo = useShellStore((s) => s.appInfo);
  const Content = module?.StatusBarContent;

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-zinc-200 bg-zinc-100 px-3 text-xs text-zinc-600 select-none">
      {Content !== undefined ? (
        <Content />
      ) : (
        <div className="flex w-full items-center justify-between">
          <span>就绪</span>
          <span>{appInfo === undefined ? '' : `开卷办公 ${appInfo.version}`}</span>
        </div>
      )}
    </footer>
  );
}
