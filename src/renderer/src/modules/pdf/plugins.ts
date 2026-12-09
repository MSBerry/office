// M1b 启用的无头 React 插件集合（按需注册，其余批注/表单/签名留给 M2/M3）。
import type { AnyPlugin } from '@embedpdf/core';
import { actionsPlugin } from '@embedpdf/react/actions';
import { interactionPlugin } from '@embedpdf/react/interaction';
import { linkPlugin } from '@embedpdf/react/link';
import { outlinePlugin } from '@embedpdf/react/outline';
import { renderPlugin } from '@embedpdf/react/render';
import { searchPlugin } from '@embedpdf/react/search';
import { selectionPlugin } from '@embedpdf/react/selection';
import { ZoomMode, stagePlugin } from '@embedpdf/react/stage';

export function createPdfPlugins(): AnyPlugin[] {
  return [
    actionsPlugin(),
    interactionPlugin(),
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
