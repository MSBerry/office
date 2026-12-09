import { useState } from 'react';
import type { DocumentModule } from './module.ts';

interface RibbonProps {
  module: DocumentModule;
  onOpenFile(): void;
  onSave(): void;
  onSaveAs(): void;
}

/**
 * 功能区框架（标签 → 分组 → 按钮）。
 * M2 拥有「开始」「页面」两个标签，批注/表单/工具随 M3/M4 里程碑出现。
 */
export function Ribbon({ module, onOpenFile, onSave, onSaveAs }: RibbonProps): React.JSX.Element {
  const firstTab = module.ribbonTabs[0]?.id ?? 'home';
  const [activeRibbonTab, setActiveRibbonTab] = useState(firstTab);
  const currentTab = module.ribbonTabs.some((t) => t.id === activeRibbonTab) ? activeRibbonTab : firstTab;
  const Content = module.RibbonContent;

  return (
    <div className="shrink-0 border-b border-zinc-200 bg-white select-none">
      {/* 功能区标签行 */}
      <div className="flex h-7 items-center gap-1 border-b border-zinc-100 px-3 text-xs">
        {module.ribbonTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-testid={`ribbon-tab-${tab.id}`}
            onClick={() => setActiveRibbonTab(tab.id)}
            className={`relative h-7 px-3 font-medium transition-colors ${
              currentTab === tab.id
                ? 'text-blue-700 after:absolute after:right-2 after:bottom-0 after:left-2 after:h-0.5 after:bg-blue-600'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 功能区命令分组行 */}
      <div className="flex min-h-12 items-center overflow-x-auto px-3 py-1.5">
        <Content tabId={currentTab} onOpenFile={onOpenFile} onSave={onSave} onSaveAs={onSaveAs} />
      </div>
    </div>
  );
}
