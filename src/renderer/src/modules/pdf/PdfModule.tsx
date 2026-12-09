// PDF 文档模块（实现 DocumentModule 契约）：
// - M3 提供「开始」「批注」「页面」三个功能区标签（设计 §5、§7.2、§7.3）；
// - 文档阅读与批注状态全部直读 EmbedPDF hooks（spec §4.4）。
import { useState } from 'react';
import type { FailedDocumentInfo, LockedDocumentInfo } from '@embedpdf/core';
import {
  AnnotationLayer,
  useAnnotation,
  useAnnotationEvent,
  useAnnotationState,
} from '@embedpdf/react/annotation';
import { useHistory, useHistoryEvent, useHistoryState } from '@embedpdf/react/history';
import { useInteraction, useInteractionState } from '@embedpdf/react/interaction';
import { LinkLayer } from '@embedpdf/react/link';
import { RenderLayer } from '@embedpdf/react/render';
import {
  DocumentGate,
  DocumentScope,
  useDocument,
  useDocuments,
} from '@embedpdf/react/runtime';
import { SearchLayer, useSearch } from '@embedpdf/react/search';
import {
  SelectionClipboard,
  SelectionLayer,
  copySelection,
  useSelection,
  useSelectionState,
} from '@embedpdf/react/selection';
import {
  Scrollbar,
  Stage,
  ZoomMode,
  useStage,
  useStageSettings,
  useStageState,
} from '@embedpdf/react/stage';
import type { DocumentModule, DocumentViewProps, RibbonContentProps } from '@renderer/shell/module.ts';
import { useShellStore } from '@renderer/shell/store.ts';
import { AnnotationsPanel } from './panels/AnnotationsPanel.tsx';
import { OutlinePanel } from './panels/OutlinePanel.tsx';
import { ThumbnailsPanel } from './panels/ThumbnailsPanel.tsx';
import { OcrDialog } from './OcrDialog.tsx';
import { PageNumberDialog } from './PageNumberDialog.tsx';
import { PdfToImagesDialog } from './PdfToImagesDialog.tsx';
import { PrintDialog } from './PrintDialog.tsx';
import { ProtectDialog } from './ProtectDialog.tsx';
import { SearchBar } from './SearchBar.tsx';
import { SIGNATURE_SUBJECT } from './signature-flatten-plugin.ts';
import { SignatureDialog } from './SignatureDialog.tsx';
import { SplitDialog } from './SplitDialog.tsx';
import { usePageActions } from './usePageActions.ts';
import { WatermarkDialog } from './WatermarkDialog.tsx';

function RibbonGroup({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex shrink-0 flex-col items-center border-r border-zinc-200 px-3 last:border-r-0">
      <div className="flex items-center gap-1">{children}</div>
      <span className="mt-0.5 text-[10px] text-zinc-400">{label}</span>
    </div>
  );
}

function RibbonBtn({
  label,
  title,
  testId,
  active = false,
  disabled = false,
  danger = false,
  onClick,
}: {
  label: string;
  title?: string;
  testId?: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick(): void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      title={title ?? label}
      disabled={disabled}
      onClick={onClick}
      className={`rounded px-2 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? 'bg-blue-50 font-medium text-blue-700 ring-1 ring-blue-200'
          : danger
            ? 'text-red-600 hover:bg-red-50 hover:text-red-700'
            : 'text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900'
      }`}
    >
      {label}
    </button>
  );
}

function HomeRibbonContent({
  onOpenFile,
  onSave,
  onSaveAs,
}: Omit<RibbonContentProps, 'tabId'>): React.JSX.Element {
  const doc = useDocument();
  const ready = doc.status === 'ready';
  const stage = useStage();
  const stageState = useStageState();
  const stageSettings = useStageSettings();
  const selection = useSelection();
  const hasSelection = useSelectionState((s) => s.hasSelection);
  const history = useHistory();
  const canUndo = useHistoryState((s) => s.canUndo);
  const canRedo = useHistoryState((s) => s.canRedo);

  const sidebarPanel = useShellStore((s) => s.sidebarPanel);
  const toggleSidebarPanel = useShellStore((s) => s.toggleSidebarPanel);
  const setSearchOpen = useShellStore((s) => s.setSearchOpen);
  const setPrintOpen = useShellStore((s) => s.setPrintOpen);
  const activeTab = useShellStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  const isContinuousSingle = stageSettings.flow === 'continuous' && stageSettings.spread === 'none';
  const isSinglePage = stageSettings.flow === 'paged' && stageSettings.spread === 'none';
  const isDoublePage = stageSettings.spread !== 'none';

  return (
    <div className="flex items-center">
      <RibbonGroup label="文件">
        <RibbonBtn label="打开" title="打开 PDF（Ctrl+O）" onClick={onOpenFile} />
        <RibbonBtn
          label="保存"
          testId="btn-save"
          title="保存（Ctrl+S）"
          active={Boolean(activeTab?.dirty)}
          disabled={!ready}
          onClick={onSave}
        />
        <RibbonBtn
          label="另存为"
          testId="btn-save-as"
          title="另存为新 PDF（Ctrl+Shift+S）"
          disabled={!ready}
          onClick={onSaveAs}
        />
        <RibbonBtn
          label="打印"
          title="打印当前文档（Ctrl+P）"
          disabled={!ready}
          onClick={() => setPrintOpen(true)}
        />
      </RibbonGroup>

      <RibbonGroup label="编辑">
        <RibbonBtn
          label="撤销"
          testId="btn-undo"
          title="撤销（Ctrl+Z）"
          disabled={!ready || !canUndo}
          onClick={() => history.undo()}
        />
        <RibbonBtn
          label="重做"
          testId="btn-redo"
          title="重做（Ctrl+Y）"
          disabled={!ready || !canRedo}
          onClick={() => history.redo()}
        />
      </RibbonGroup>

      <RibbonGroup label="视图">
        <RibbonBtn
          label="连续滚动"
          active={ready && isContinuousSingle}
          disabled={!ready}
          onClick={() => stage.updateSettings({ flow: 'continuous', spread: 'none' })}
        />
        <RibbonBtn
          label="单页"
          active={ready && isSinglePage}
          disabled={!ready}
          onClick={() => stage.updateSettings({ flow: 'paged', spread: 'none' })}
        />
        <RibbonBtn
          label="双页"
          active={ready && isDoublePage}
          disabled={!ready}
          onClick={() => stage.updateSettings({ flow: 'continuous', spread: 'odd' })}
        />
      </RibbonGroup>

      <RibbonGroup label="缩放">
        <RibbonBtn
          label="缩小"
          title="缩小（Ctrl+-）"
          disabled={!ready || !stage.canZoomOut()}
          onClick={() => stage.zoomOut()}
        />
        <RibbonBtn
          label="放大"
          title="放大（Ctrl++）"
          disabled={!ready || !stage.canZoomIn()}
          onClick={() => stage.zoomIn()}
        />
        <RibbonBtn
          label="适合宽度"
          active={ready && stageState.zoomMode === ZoomMode.FitWidth}
          disabled={!ready}
          onClick={() => stage.fitWidth()}
        />
        <RibbonBtn
          label="整页"
          active={ready && stageState.zoomMode === ZoomMode.FitPage}
          disabled={!ready}
          onClick={() => stage.fitPage()}
        />
      </RibbonGroup>

      <RibbonGroup label="面板与导航">
        <RibbonBtn
          label="缩略图"
          active={sidebarPanel === 'thumbnails'}
          disabled={!ready}
          onClick={() => toggleSidebarPanel('thumbnails')}
        />
        <RibbonBtn
          label="目录"
          active={sidebarPanel === 'outline'}
          disabled={!ready}
          onClick={() => toggleSidebarPanel('outline')}
        />
        <RibbonBtn
          label="上一页"
          disabled={!ready || stageState.currentPageIndex <= 0}
          onClick={() => stage.previousPage()}
        />
        <RibbonBtn
          label="下一页"
          disabled={!ready || stageState.currentPageIndex >= stageState.pageCount - 1}
          onClick={() => stage.nextPage()}
        />
      </RibbonGroup>

      <RibbonGroup label="查找与复制">
        <RibbonBtn
          label="搜索"
          title="查找文字（Ctrl+F）"
          disabled={!ready}
          onClick={() => setSearchOpen(true)}
        />
        <RibbonBtn
          label="复制文字"
          title="复制选中文字（Ctrl+C）"
          disabled={!ready || !hasSelection}
          onClick={() => void copySelection(selection)}
        />
      </RibbonGroup>
    </div>
  );
}

const ANNOT_COLORS = [
  { label: '黄', hex: '#facc15' },
  { label: '绿', hex: '#4ade80' },
  { label: '蓝', hex: '#60a5fa' },
  { label: '红', hex: '#f87171' },
  { label: '紫', hex: '#c084fc' },
];

function AnnotateRibbonContent({ onSave }: { onSave(): void }): React.JSX.Element {
  const doc = useDocument();
  const ready = doc.status === 'ready';
  const interaction = useInteraction();
  const activeToolId = useInteractionState((s) => s.activeToolId);
  const annotation = useAnnotation();
  const selectedAnnots = useAnnotationState((s) => s.selected);
  const hasSelection = useSelectionState((s) => s.hasSelection);
  const history = useHistory();
  const canUndo = useHistoryState((s) => s.canUndo);
  const canRedo = useHistoryState((s) => s.canRedo);

  const annotationsPanelOpen = useShellStore((s) => s.annotationsPanelOpen);
  const toggleAnnotationsPanel = useShellStore((s) => s.toggleAnnotationsPanel);
  const setSignatureOpen = useShellStore((s) => s.setSignatureOpen);
  const setWatermarkOpen = useShellStore((s) => s.setWatermarkOpen);
  const setPageNumberOpen = useShellStore((s) => s.setPageNumberOpen);
  const setToastError = useShellStore((s) => s.setToastError);
  const activeTab = useShellStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  const defaultToolId = ready ? interaction.getDefaultToolId() : null;

  function triggerMarkupTool(toolId: 'highlight' | 'underline' | 'strikeout'): void {
    if (!ready) return;
    if (hasSelection) {
      void annotation.createFromSelection(toolId).catch((err) => {
        setToastError(`添加标注失败：${err instanceof Error ? err.message : String(err)}`);
      });
      return;
    }
    if (activeToolId === toolId) {
      interaction.activateDefaultTool();
    } else {
      interaction.activateTool(toolId);
    }
  }

  function toggleTool(toolId: string): void {
    if (!ready) return;
    if (activeToolId === toolId) {
      interaction.activateDefaultTool();
    } else {
      interaction.activateTool(toolId);
    }
  }

  function applyColor(hex: string): void {
    if (!ready) return;
    if (activeToolId !== null && annotation.tools.get(activeToolId) !== null) {
      annotation.tools.updateDefaults(activeToolId, { color: hex });
    }
    for (const a of selectedAnnots) {
      if (annotation.canUpdate(a.ref)) {
        void annotation.update(a.ref, { color: hex }).catch(() => {});
      }
    }
  }

  return (
    <div className="flex items-center">
      <RibbonGroup label="文字标注">
        <RibbonBtn
          label="选择"
          testId="tool-select"
          title="恢复默认选择指针"
          active={ready && activeToolId === defaultToolId}
          disabled={!ready}
          onClick={() => interaction.activateDefaultTool()}
        />
        <RibbonBtn
          label="高亮"
          testId="tool-highlight"
          title="选中文字后点击直接高亮，或切换为高亮工具"
          active={ready && activeToolId === 'highlight'}
          disabled={!ready}
          onClick={() => triggerMarkupTool('highlight')}
        />
        <RibbonBtn
          label="下划线"
          testId="tool-underline"
          title="选中文字后点击加下划线，或切换为下划线工具"
          active={ready && activeToolId === 'underline'}
          disabled={!ready}
          onClick={() => triggerMarkupTool('underline')}
        />
        <RibbonBtn
          label="删除线"
          testId="tool-strikeout"
          title="选中文字后点击加删除线，或切换为删除线工具"
          active={ready && activeToolId === 'strikeout'}
          disabled={!ready}
          onClick={() => triggerMarkupTool('strikeout')}
        />
      </RibbonGroup>

      <RibbonGroup label="批注工具">
        <RibbonBtn
          label="便签"
          testId="tool-note"
          title="在页面任意位置放置便签批注"
          active={ready && activeToolId === 'note'}
          disabled={!ready}
          onClick={() => toggleTool('note')}
        />
        <RibbonBtn
          label="文本框"
          testId="tool-free-text"
          title="在页面上放置自由文本框"
          active={ready && activeToolId === 'free-text'}
          disabled={!ready}
          onClick={() => toggleTool('free-text')}
        />
        <RibbonBtn
          label="手绘"
          testId="tool-ink"
          title="自由手绘线条"
          active={ready && activeToolId === 'ink'}
          disabled={!ready}
          onClick={() => toggleTool('ink')}
        />
      </RibbonGroup>

      <RibbonGroup label="颜色">
        <div className="flex items-center gap-1 px-1 py-0.5">
          {ANNOT_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              disabled={!ready}
              title={`颜色：${c.label}`}
              onClick={() => applyColor(c.hex)}
              className="h-4 w-4 rounded-full border border-zinc-300 transition-transform hover:scale-110 disabled:opacity-40"
              style={{ backgroundColor: c.hex }}
            />
          ))}
        </div>
      </RibbonGroup>

      <RibbonGroup label="签名与页面内容">
        <RibbonBtn
          label="签名图案"
          testId="btn-open-signature"
          title="手写、导入图片或文字生成签名图案（保存时固定进页面内容）"
          disabled={!ready}
          onClick={() => setSignatureOpen(true)}
        />
        <RibbonBtn
          label="水印"
          testId="btn-open-watermark"
          title="添加文字或图片水印"
          disabled={!ready}
          onClick={() => setWatermarkOpen(true)}
        />
        <RibbonBtn
          label="页码"
          testId="btn-open-page-numbers"
          title="批量添加页码"
          disabled={!ready}
          onClick={() => setPageNumberOpen(true)}
        />
      </RibbonGroup>

      <RibbonGroup label="批注面板">
        <RibbonBtn
          label="批注列表"
          testId="btn-toggle-annotations"
          title="打开或收起右侧批注列表"
          active={annotationsPanelOpen}
          disabled={!ready}
          onClick={toggleAnnotationsPanel}
        />
      </RibbonGroup>

      <RibbonGroup label="保存与撤销">
        <RibbonBtn label="保存" active={Boolean(activeTab?.dirty)} disabled={!ready} onClick={onSave} />
        <RibbonBtn label="撤销" disabled={!ready || !canUndo} onClick={() => history.undo()} />
        <RibbonBtn label="重做" disabled={!ready || !canRedo} onClick={() => history.redo()} />
      </RibbonGroup>
    </div>
  );
}

function PageRibbonContent({ onSave }: { onSave(): void }): React.JSX.Element {
  const doc = useDocument();
  const ready = doc.status === 'ready';
  const history = useHistory();
  const canUndo = useHistoryState((s) => s.canUndo);
  const canRedo = useHistoryState((s) => s.canRedo);
  const actions = usePageActions();
  const setSplitOpen = useShellStore((s) => s.setSplitOpen);
  const activeTab = useShellStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  const targetCount = actions.selected.length > 0 ? actions.selected.length : 1;
  const canDelete = ready && actions.canEdit && actions.pages.length > targetCount;

  return (
    <div className="flex items-center">
      <RibbonGroup label="旋转">
        <RibbonBtn
          label="顺时针 90°"
          testId="btn-rotate-cw"
          title="将选中页（或当前页）顺时针旋转 90°"
          disabled={!ready || !actions.canEdit}
          onClick={() => void actions.rotate(90)}
        />
        <RibbonBtn
          label="逆时针 90°"
          testId="btn-rotate-ccw"
          title="将选中页（或当前页）逆时针旋转 90°"
          disabled={!ready || !actions.canEdit}
          onClick={() => void actions.rotate(-90)}
        />
      </RibbonGroup>

      <RibbonGroup label="增删页面">
        <RibbonBtn
          label="插入空白页"
          testId="btn-insert-blank"
          title="在当前页后插入一页空白页"
          disabled={!ready || !actions.canEdit}
          onClick={() => void actions.insertBlank()}
        />
        <RibbonBtn
          label="从文件插入"
          testId="btn-insert-file"
          title="从另一个 PDF 文件中插入页面到当前页后"
          disabled={!ready || !actions.canEdit}
          onClick={() => void actions.insertFromFile()}
        />
        <RibbonBtn
          label="删除页"
          testId="btn-delete-page"
          title="删除选中页（或当前页）"
          danger
          disabled={!canDelete}
          onClick={() => void actions.deletePages()}
        />
      </RibbonGroup>

      <RibbonGroup label="导出与拆分">
        <RibbonBtn
          label="提取为新文件"
          testId="btn-extract-pages"
          title="把选中页（或当前页）单独导出为新 PDF"
          disabled={!ready || !actions.canExtract}
          onClick={() => void actions.extractPages()}
        />
        <RibbonBtn
          label="拆分文档"
          testId="btn-split-doc"
          title="按每 N 页 / 页码范围 / 一级书签拆分为多个 PDF"
          disabled={!ready}
          onClick={() => setSplitOpen(true)}
        />
      </RibbonGroup>

      <RibbonGroup label="保存与撤销">
        <RibbonBtn
          label="保存"
          active={Boolean(activeTab?.dirty)}
          disabled={!ready}
          onClick={onSave}
        />
        <RibbonBtn
          label="撤销"
          disabled={!ready || !canUndo}
          onClick={() => history.undo()}
        />
        <RibbonBtn
          label="重做"
          disabled={!ready || !canRedo}
          onClick={() => history.redo()}
        />
      </RibbonGroup>

      {actions.selected.length > 1 && (
        <div className="ml-3 flex items-center gap-2 rounded bg-blue-50 px-2.5 py-1 text-xs text-blue-700">
          <span>已选中 {actions.selected.length} 页</span>
          <button
            type="button"
            onClick={actions.clearSelection}
            className="underline hover:text-blue-900"
          >
            清除
          </button>
        </div>
      )}
    </div>
  );
}

function ConvertRibbonContent(): React.JSX.Element {
  const doc = useDocument();
  const ready = doc.status === 'ready';
  const activeTab = useShellStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const setPdfToImagesOpen = useShellStore((s) => s.setPdfToImagesOpen);
  const setImagesToPdfOpen = useShellStore((s) => s.setImagesToPdfOpen);
  const setCompressTarget = useShellStore((s) => s.setCompressTarget);
  const setOcrOpen = useShellStore((s) => s.setOcrOpen);

  return (
    <div className="flex items-center">
      <RibbonGroup label="格式转换">
        <RibbonBtn
          label="PDF 转图片"
          testId="btn-pdf-to-images"
          title="将页面导出为 PNG / JPG 图片（72 / 150 / 300 DPI）"
          disabled={!ready}
          onClick={() => setPdfToImagesOpen(true)}
        />
        <RibbonBtn
          label="图片转 PDF"
          testId="btn-ribbon-images-to-pdf"
          title="将多张图片合成为新 PDF（支持 JPG / PNG / WebP / TIFF，不支持 HEIC）"
          onClick={() => setImagesToPdfOpen(true)}
        />
      </RibbonGroup>

      <RibbonGroup label="智能识别">
        <RibbonBtn
          label="OCR 文字识别"
          testId="btn-open-ocr"
          title="离线识别扫描件中英文并写入隐形文字层（可搜索、可复制）"
          disabled={!ready}
          onClick={() => setOcrOpen(true)}
        />
      </RibbonGroup>

      <RibbonGroup label="体积优化">
        <RibbonBtn
          label="压缩当前文档"
          testId="btn-compress-current"
          title="按轻度 / 中度 / 强力三档缩小文件体积，保留原文件"
          disabled={!ready || activeTab === undefined}
          onClick={() => {
            if (activeTab !== undefined) setCompressTarget(activeTab.path);
          }}
        />
      </RibbonGroup>
    </div>
  );
}

function ProtectRibbonContent(): React.JSX.Element {
  const doc = useDocument();
  const ready = doc.status === 'ready';
  const setProtectDialogMode = useShellStore((s) => s.setProtectDialogMode);

  return (
    <div className="flex items-center">
      <RibbonGroup label="密码与权限（qpdf）">
        <RibbonBtn
          label="加密 PDF"
          testId="btn-encrypt-pdf"
          title="设置打开密码与权限密码（默认 AES-256，可选 AES-128 兼容模式）"
          disabled={!ready}
          onClick={() => setProtectDialogMode('encrypt')}
        />
        <RibbonBtn
          label="去除密码"
          testId="btn-decrypt-pdf"
          title="输入正确密码生成无密码副本（不做密码破解）"
          disabled={!ready}
          onClick={() => setProtectDialogMode('decrypt')}
        />
      </RibbonGroup>
    </div>
  );
}

function PdfRibbonContent({ tabId, onOpenFile, onSave, onSaveAs }: RibbonContentProps): React.JSX.Element {
  if (tabId === 'annotate') {
    return <AnnotateRibbonContent onSave={onSave} />;
  }
  if (tabId === 'page') {
    return <PageRibbonContent onSave={onSave} />;
  }
  if (tabId === 'convert') {
    return <ConvertRibbonContent />;
  }
  if (tabId === 'protect') {
    return <ProtectRibbonContent />;
  }
  return <HomeRibbonContent onOpenFile={onOpenFile} onSave={onSave} onSaveAs={onSaveAs} />;
}

const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

function PdfStatusBarContent(): React.JSX.Element {
  const doc = useDocument();
  const stage = useStage();
  const stageState = useStageState();
  const [pageDraft, setPageDraft] = useState<string | null>(null);

  if (doc.status !== 'ready') {
    return (
      <div className="flex w-full items-center justify-between">
        <span>{doc.status === 'locked' ? '等待输入密码…' : doc.status === 'error' ? '打开失败' : '正在加载文档…'}</span>
        <span>{doc.name ?? ''}</span>
      </div>
    );
  }

  const currentPage = stageState.currentPageIndex + 1;
  const totalPages = stageState.pageCount;
  const zoomPercent = Math.round(stageState.zoomLevel * 100);

  function commitPageJump(): void {
    if (pageDraft === null) return;
    const n = Number.parseInt(pageDraft.trim(), 10);
    setPageDraft(null);
    if (!Number.isNaN(n) && n >= 1 && n <= totalPages) {
      stage.goToPage(n - 1, { behavior: 'instant' });
    }
  }

  return (
    <div className="flex w-full items-center justify-between gap-4">
      <div className="flex items-center gap-1.5" data-testid="status-page">
        <span>第</span>
        <input
          type="text"
          aria-label="当前页码"
          value={pageDraft ?? String(currentPage)}
          onFocus={() => setPageDraft(String(currentPage))}
          onChange={(e) => setPageDraft(e.target.value)}
          onBlur={commitPageJump}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitPageJump();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setPageDraft(null);
              e.currentTarget.blur();
            }
          }}
          className="h-5 w-11 rounded border border-zinc-300 bg-white px-1 text-center text-xs text-zinc-800 outline-none focus:border-blue-500"
        />
        <span>页 / 共 {totalPages} 页</span>
      </div>

      <div className="flex items-center gap-1" data-testid="status-zoom">
        <button
          type="button"
          aria-label="状态栏缩小"
          onClick={() => stage.zoomOut()}
          className="rounded px-1.5 py-0.5 hover:bg-zinc-200"
        >
          －
        </button>
        <select
          aria-label="缩放比例"
          value={ZOOM_PRESETS.some((z) => Math.round(z * 100) === zoomPercent) ? String(zoomPercent) : 'custom'}
          onChange={(e) => {
            const val = e.target.value;
            if (val === 'fit-width') stage.fitWidth();
            else if (val === 'fit-page') stage.fitPage();
            else {
              const pct = Number(val);
              if (!Number.isNaN(pct)) stage.zoomTo({ level: pct / 100 });
            }
          }}
          className="h-5 rounded border border-zinc-300 bg-white px-1 text-xs text-zinc-700 outline-none focus:border-blue-500"
        >
          {!ZOOM_PRESETS.some((z) => Math.round(z * 100) === zoomPercent) && (
            <option value="custom">{zoomPercent}%</option>
          )}
          {ZOOM_PRESETS.map((z) => {
            const pct = Math.round(z * 100);
            return (
              <option key={pct} value={String(pct)}>
                {pct}%
              </option>
            );
          })}
          <option value="fit-width">适合宽度</option>
          <option value="fit-page">整页</option>
        </select>
        <button
          type="button"
          aria-label="状态栏放大"
          onClick={() => stage.zoomIn()}
          className="rounded px-1.5 py-0.5 hover:bg-zinc-200"
        >
          ＋
        </button>
      </div>
    </div>
  );
}

function PasswordPrompt({ doc }: { doc: LockedDocumentInfo }): React.JSX.Element {
  const documents = useDocuments();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (password === '') return;
    setSubmitting(true);
    try {
      await documents.unlock(doc.id, { password });
    } catch {
      // 密码错误会通过 doc.passwordProvided 反映
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-zinc-100 p-6">
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-sm space-y-3 rounded-xl border border-zinc-200 bg-white p-6 shadow-sm"
      >
        <h2 className="text-sm font-semibold text-zinc-900">文档受密码保护</h2>
        <p className="text-xs text-zinc-500">请输入打开密码以查看「{doc.name ?? '此文档'}」：</p>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="输入打开密码"
          className="w-full rounded border border-zinc-300 px-3 py-1.5 text-sm outline-none focus:border-blue-500"
        />
        {doc.passwordProvided && <div className="text-xs text-red-600">密码不正确，请重新输入</div>}
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || password === ''}
            className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {submitting ? '正在验证…' : '打开'}
          </button>
        </div>
      </form>
    </div>
  );
}

function DocumentErrorView({ doc, path }: { doc: FailedDocumentInfo; path: string }): React.JSX.Element {
  return (
    <div className="flex h-full items-center justify-center bg-zinc-100 p-6">
      <div className="w-full max-w-md space-y-3 rounded-xl border border-zinc-200 bg-white p-6 text-sm shadow-sm">
        <div className="font-semibold text-red-700">无法打开该文件</div>
        <p className="text-xs text-zinc-600">
          文件损坏或不是有效的 PDF 文档（{doc.error?.message ?? '未知错误'}）。
        </p>
        <div className="rounded bg-zinc-50 p-2 font-mono text-[11px] break-all text-zinc-500">{path}</div>
        <button
          type="button"
          onClick={() => window.kaijuan.log.revealFolder()}
          className="rounded border border-zinc-300 px-3 py-1 text-xs text-zinc-700 hover:bg-zinc-100"
        >
          打开日志文件夹
        </button>
      </div>
    </div>
  );
}

/** 订阅当前文档的撤销/重做与批注变更事件，同步标签脏标；普通批注走增量保存，签名图案标结构改动。 */
function DocumentDirtyBridge({ docId }: { docId: string }): null {
  const stepTabHistory = useShellStore((s) => s.stepTabHistory);
  const markTabEdited = useShellStore((s) => s.markTabEdited);

  useHistoryEvent(
    (h) => h.onUndone,
    (ev) => {
      stepTabHistory(docId, ev.redo ? 'redo' : 'undo');
    },
  );

  useAnnotationEvent(
    (a) => a.onCreated,
    (ev) => {
      if (ev.origin.kind !== 'local') return;
      const isSig = ev.annotation.subtype === 'stamp' && ev.annotation.subject === SIGNATURE_SUBJECT;
      markTabEdited(docId, { structural: isSig });
    },
  );

  useAnnotationEvent(
    (a) => a.onUpdated,
    (ev) => {
      if (ev.origin.kind !== 'local') return;
      markTabEdited(docId, { structural: false });
    },
  );

  useAnnotationEvent(
    (a) => a.onDeleted,
    (ev) => {
      if (ev.origin.kind !== 'local') return;
      markTabEdited(docId, { structural: false });
    },
  );

  return null;
}

function StageWithLayers(): React.JSX.Element {
  const search = useSearch();
  return (
    <>
      <SelectionClipboard />
      <Stage
        className="h-full w-full bg-zinc-200/80"
        overlay={
          <>
            <Scrollbar axis="y" />
            <Scrollbar axis="x" />
          </>
        }
      >
        {() => (
          <>
            <RenderLayer />
            <SelectionLayer />
            <SearchLayer onHitClick={(hit) => search.goToHit(hit)} />
            <AnnotationLayer />
            <LinkLayer />
          </>
        )}
      </Stage>
    </>
  );
}

function PdfDocumentView({
  docId,
  path,
  onOpenPath,
  onReplaceDocumentBytes,
}: DocumentViewProps): React.JSX.Element {
  const sidebarPanel = useShellStore((s) => s.sidebarPanel);
  const setSidebarPanel = useShellStore((s) => s.setSidebarPanel);
  const annotationsPanelOpen = useShellStore((s) => s.annotationsPanelOpen);

  return (
    <DocumentScope id={docId}>
      <div className="relative flex h-full w-full overflow-hidden">
        <DocumentGate
          fallback={
            <div className="flex h-full w-full items-center justify-center bg-zinc-100 text-sm text-zinc-500">
              正在打开 PDF…
            </div>
          }
          locked={(lockedDoc) => <PasswordPrompt doc={lockedDoc} />}
          error={(failedDoc) => <DocumentErrorView doc={failedDoc} path={path} />}
        >
          <DocumentDirtyBridge docId={docId} />

          {/* 左侧面板：缩略图 / 目录切换 */}
          {sidebarPanel !== null && (
            <aside className="flex h-full w-56 shrink-0 flex-col border-r border-zinc-200 bg-zinc-50">
              <div className="flex h-8 shrink-0 items-center border-b border-zinc-200 bg-white px-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSidebarPanel('thumbnails')}
                  className={`rounded px-2.5 py-1 ${
                    sidebarPanel === 'thumbnails' ? 'bg-blue-50 font-medium text-blue-700' : 'text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  缩略图
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarPanel('outline')}
                  className={`rounded px-2.5 py-1 ${
                    sidebarPanel === 'outline' ? 'bg-blue-50 font-medium text-blue-700' : 'text-zinc-600 hover:bg-zinc-100'
                  }`}
                >
                  目录
                </button>
                <button
                  type="button"
                  aria-label="折叠侧栏"
                  onClick={() => setSidebarPanel(null)}
                  className="ml-auto rounded px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                >
                  ✕
                </button>
              </div>
              <div className="min-h-0 flex-1">
                {sidebarPanel === 'thumbnails' ? <ThumbnailsPanel /> : <OutlinePanel />}
              </div>
            </aside>
          )}

          {/* 主阅读区 */}
          <div className="relative min-w-0 flex-1 overflow-hidden">
            <SearchBar />
            <StageWithLayers />
          </div>

          {/* 右侧批注列表面板（设计 §7.3） */}
          {annotationsPanelOpen && <AnnotationsPanel />}

          <PrintDialog />
          <SplitDialog docPath={path} onOpenPath={onOpenPath} />
          <SignatureDialog />
          <WatermarkDialog docId={docId} onReplaceDocumentBytes={onReplaceDocumentBytes} />
          <PageNumberDialog docId={docId} onReplaceDocumentBytes={onReplaceDocumentBytes} />
          <PdfToImagesDialog docPath={path} />
          <ProtectDialog docPath={path} onOpenPath={onOpenPath} />
          <OcrDialog docPath={path} onOpenPath={onOpenPath} />
        </DocumentGate>
      </div>
    </DocumentScope>
  );
}

export const pdfModule: DocumentModule = {
  id: 'pdf',
  extensions: ['.pdf'],
  ribbonTabs: [
    { id: 'home', label: '开始' },
    { id: 'annotate', label: '批注' },
    { id: 'page', label: '页面' },
    { id: 'convert', label: '转换' },
    { id: 'protect', label: '保护' },
  ],
  DocumentView: PdfDocumentView,
  RibbonContent: PdfRibbonContent,
  StatusBarContent: PdfStatusBarContent,
};
