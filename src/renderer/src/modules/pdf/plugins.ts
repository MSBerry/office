// 无头 React 插件集合（M1b 阅读 + M2 页面整理与每文档撤销/重做；批注/表单/签名留给 M3/M4）。
import type { AnyPlugin } from '@embedpdf/core';
import { actionsPlugin } from '@embedpdf/react/actions';
import { historyPlugin } from '@embedpdf/react/history';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { linkPlugin } from '@embedpdf/react/link';
import { outlinePlugin } from '@embedpdf/react/outline';
import { pageEditPlugin } from '@embedpdf/react/page-edit';
import { renderPlugin } from '@embedpdf/react/render';
import { searchPlugin } from '@embedpdf/react/search';
import { selectionPlugin } from '@embedpdf/react/selection';
import { ZoomMode, stagePlugin } from '@embedpdf/react/stage';

export function createPdfPlugins(): AnyPlugin[] {
  return [
    actionsPlugin(),
    interactionPlugin(),
    historyPlugin(),
    pageEditPlugin(),
    stagePlugin({
      flow: 'continuous',
      spread: 'none',
      zoom: { mode: ZoomMode.FitWidth },
      padding: 20,
      gap: { px: 16 },
      responsive: [],
    }),
    renderPlugin(),
    selectionPlugin(),
    searchPlugin(),
    outlinePlugin(),
    linkPlugin(),
  ];
}
