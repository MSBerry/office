import { useEffect, useState, type CSSProperties } from 'react';

// -webkit-app-region 不在 React 的 CSSProperties 类型里，单独标一下
const DRAG = { WebkitAppRegion: 'drag' } as unknown as CSSProperties;
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as unknown as CSSProperties;

export function TitleBar(): React.JSX.Element {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => window.kaijuan.window.onState((s) => setMaximized(s.maximized)), []);

  return (
    <div className="flex h-8 shrink-0 items-center bg-zinc-200 select-none" style={DRAG}>
      <span className="px-3 text-xs text-zinc-700">开卷办公</span>
      {/* M1b 这里放标签栏（首页 + 文档标签） */}
      <div className="ml-auto flex" style={NO_DRAG}>
        <button
          type="button"
          aria-label="最小化"
          className="h-8 w-11 text-zinc-700 hover:bg-zinc-300"
          onClick={() => window.kaijuan.window.minimize()}
        >
          ─
        </button>
        <button
          type="button"
          aria-label={maximized ? '还原' : '最大化'}
          className="h-8 w-11 text-zinc-700 hover:bg-zinc-300"
          onClick={() => window.kaijuan.window.maximizeToggle()}
        >
          {maximized ? '❐' : '☐'}
        </button>
        <button
          type="button"
          aria-label="关闭"
          className="h-8 w-11 text-zinc-700 hover:bg-red-600 hover:text-white"
          onClick={() => window.kaijuan.window.close()}
        >
          ✕
        </button>
      </div>
    </div>
  );
}
