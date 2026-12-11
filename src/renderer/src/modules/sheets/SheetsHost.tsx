/**
 * 第二期表格模块宿主：采用 S0 实测胜出的「单 Univer 实例 + 多 Workbook Unit 切换」架构。
 * - 按需动态加载（首次打开/新建表格时挂载），不影响纯 PDF 会话的启动速度与内存；
 * - 切到首页或 PDF 标签时仅隐藏容器不销毁实例，来回切标签零重建延迟；
 * - 通过 CommandExecuted 事件区分真实编辑与选区/视图命令，精准维护外壳脏标与撤销步数。
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { IUniverInstanceService, type IWorkbookData } from '@univerjs/core';
import { createUniver, LocaleType, mergeLocales } from '@univerjs/presets';
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core';
import UniverPresetSheetsCoreZhCN from '@univerjs/preset-sheets-core/locales/zh-CN';
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter';
import UniverPresetSheetsFilterZhCN from '@univerjs/preset-sheets-filter/locales/zh-CN';
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort';
import UniverPresetSheetsSortZhCN from '@univerjs/preset-sheets-sort/locales/zh-CN';
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace';
import UniverPresetSheetsFindReplaceZhCN from '@univerjs/preset-sheets-find-replace/locales/zh-CN';
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting';
import UniverPresetSheetsConditionalFormattingZhCN from '@univerjs/preset-sheets-conditional-formatting/locales/zh-CN';
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation';
import UniverPresetSheetsDataValidationZhCN from '@univerjs/preset-sheets-data-validation/locales/zh-CN';
import { UniverSheetsHyperLinkPreset } from '@univerjs/preset-sheets-hyper-link';
import UniverPresetSheetsHyperLinkZhCN from '@univerjs/preset-sheets-hyper-link/locales/zh-CN';
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note';
import UniverPresetSheetsNoteZhCN from '@univerjs/preset-sheets-note/locales/zh-CN';
import { UniverSheetsDrawingPreset } from '@univerjs/preset-sheets-drawing';
import UniverPresetSheetsDrawingZhCN from '@univerjs/preset-sheets-drawing/locales/zh-CN';
import '@univerjs/preset-sheets-core/lib/index.css';
import '@univerjs/preset-sheets-filter/lib/index.css';
import '@univerjs/preset-sheets-sort/lib/index.css';
import '@univerjs/preset-sheets-find-replace/lib/index.css';
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import '@univerjs/preset-sheets-hyper-link/lib/index.css';
import '@univerjs/preset-sheets-note/lib/index.css';
import '@univerjs/preset-sheets-drawing/lib/index.css';
import type { UniverWorkbookData } from '@shared/sheets.ts';
import type { TabItem } from '@renderer/shell/tabs.ts';

export interface SheetsHostHandle {
  openWorkbook(unitId: string, data: UniverWorkbookData): Promise<void>;
  activateWorkbook(unitId: string): void;
  disposeWorkbook(unitId: string): void;
  snapshotWorkbook(unitId: string): UniverWorkbookData | undefined;
  getActiveSheetId(unitId: string): string | undefined;
  undo(): void;
  redo(): void;
}

interface SheetsHostProps {
  visible: boolean;
  activeTab: TabItem | undefined;
  onReady(): void;
  onEdited(unitId: string): void;
  onHistoryStep(unitId: string, direction: 'undo' | 'redo'): void;
  onOpenFile(): void;
  onNewSheet(): void;
  onSave(): void;
  onSaveAs(): void;
  onExportCsv(): void;
  onExportPdf(): void;
  onPrint(): void;
}

type UniverRuntime = ReturnType<typeof createUniver>;

const NON_EDIT_COMMAND_FRAGMENTS = [
  'operation.',
  'mutation.',
  'select',
  'scroll',
  'activate',
  'zoom',
  'auto-height',
  'auto-width',
  'edit-visible',
  'set-cell-edit',
  'copy',
  'context-menu',
  'sidebar',
  'dialog',
  'panel',
  'popup',
  'focus',
  'hover',
  'open-find',
  'close-find',
  'toggle-note-popup',
];

function isUserEditCommand(id: string, type: number | undefined): boolean {
  if (id === 'univer.command.undo' || id === 'univer.command.redo') return false;
  // Univer CommandType.COMMAND === 0
  if (type !== 0) return false;
  const lower = id.toLowerCase();
  const isSheetDomain =
    lower.startsWith('sheet.command.') ||
    lower.startsWith('sheets.command.') ||
    lower.startsWith('sheet-note.command.') ||
    lower.startsWith('sheet-filter.command.') ||
    lower.startsWith('sheets-sort.command.');
  if (!isSheetDomain) return false;
  return !NON_EDIT_COMMAND_FRAGMENTS.some((frag) => lower.includes(frag));
}

function focusWorkbookUnit(rt: UniverRuntime, unitId: string): void {
  try {
    const injector = (rt.univer as unknown as { __getInjector?: () => { get<T>(token: unknown): T } }).__getInjector?.();
    const instanceService = injector?.get<IUniverInstanceService>(IUniverInstanceService);
    if (instanceService !== undefined) {
      instanceService.setCurrentUnitForType(unitId);
      instanceService.focusUnit(unitId);
    }
  } catch {
    // 若单元刚创建尚未完成注册，静默忽略
  }
}

export const SheetsHost = forwardRef<SheetsHostHandle, SheetsHostProps>(function SheetsHost(
  {
    visible,
    activeTab,
    onReady,
    onEdited,
    onHistoryStep,
    onOpenFile,
    onNewSheet,
    onSave,
    onSaveAs,
    onExportCsv,
    onExportPdf,
    onPrint,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<UniverRuntime | null>(null);
  const loadedUnitsRef = useRef<Set<string>>(new Set());
  const ignoreDirtyUntilRef = useRef<Map<string, number>>(new Map());
  const readyResolveRef = useRef<(() => void) | null>(null);
  const readyPromiseRef = useRef<Promise<void>>(
    new Promise<void>((resolve) => {
      readyResolveRef.current = resolve;
    }),
  );
  const onEditedRef = useRef(onEdited);
  const onHistoryStepRef = useRef(onHistoryStep);
  const onReadyRef = useRef(onReady);
  onEditedRef.current = onEdited;
  onHistoryStepRef.current = onHistoryStep;
  onReadyRef.current = onReady;

  const [dismissedWarningFor, setDismissedWarningFor] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const container = document.createElement('div');
    container.style.width = '100%';
    container.style.height = '100%';
    host.append(container);

    const rt = createUniver({
      locale: LocaleType.ZH_CN,
      locales: {
        [LocaleType.ZH_CN]: mergeLocales(
          UniverPresetSheetsCoreZhCN,
          UniverPresetSheetsFilterZhCN,
          UniverPresetSheetsSortZhCN,
          UniverPresetSheetsFindReplaceZhCN,
          UniverPresetSheetsConditionalFormattingZhCN,
          UniverPresetSheetsDataValidationZhCN,
          UniverPresetSheetsHyperLinkZhCN,
          UniverPresetSheetsNoteZhCN,
          UniverPresetSheetsDrawingZhCN,
        ),
      },
      presets: [
        UniverSheetsCorePreset({
          container,
          header: true,
          toolbar: true,
          footer: {
            sheetBar: true,
            statisticBar: true,
            menus: true,
            zoomSlider: true,
          },
        }),
        UniverSheetsFilterPreset(),
        UniverSheetsSortPreset(),
        UniverSheetsFindReplacePreset(),
        UniverSheetsConditionalFormattingPreset(),
        UniverSheetsDataValidationPreset(),
        UniverSheetsHyperLinkPreset(),
        UniverSheetsNotePreset(),
        UniverSheetsDrawingPreset(),
      ],
    });
    runtimeRef.current = rt;

    const cmdSub = rt.univerAPI.addEvent(rt.univerAPI.Event.CommandExecuted, (ev) => {
      const cmdId = ev.id;
      const activeWb = rt.univerAPI.getActiveWorkbook();
      const unitId = activeWb?.getId();
      if (!unitId || !loadedUnitsRef.current.has(unitId)) return;
      const ignoreUntil = ignoreDirtyUntilRef.current.get(unitId) ?? 0;
      if (performance.now() < ignoreUntil) return;

      if (cmdId === 'univer.command.undo') {
        onHistoryStepRef.current(unitId, 'undo');
        return;
      }
      if (cmdId === 'univer.command.redo') {
        onHistoryStepRef.current(unitId, 'redo');
        return;
      }
      if (isUserEditCommand(cmdId, ev.type)) {
        onEditedRef.current(unitId);
      }
    });

    readyResolveRef.current?.();
    onReadyRef.current();

    return () => {
      cmdSub.dispose();
      runtimeRef.current = null;
      loadedUnitsRef.current.clear();
      // React 19 StrictMode 下异步释放，避免双挂载竞态（S0 #2 已验证）
      queueMicrotask(() => {
        rt.univer.dispose();
        container.remove();
      });
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      async openWorkbook(unitId: string, data: UniverWorkbookData): Promise<void> {
        await readyPromiseRef.current;
        const rt = runtimeRef.current;
        if (!rt) return;
        const existing = rt.univerAPI.getWorkbook(unitId);
        if (existing) {
          focusWorkbookUnit(rt, unitId);
          return;
        }
        const payload = { ...data, id: unitId } as unknown as Partial<IWorkbookData>;
        ignoreDirtyUntilRef.current.set(unitId, performance.now() + 1200);
        rt.univerAPI.createWorkbook(payload);
        loadedUnitsRef.current.add(unitId);
        focusWorkbookUnit(rt, unitId);
      },

      activateWorkbook(unitId: string): void {
        const rt = runtimeRef.current;
        if (!rt) return;
        if (rt.univerAPI.getWorkbook(unitId)) {
          focusWorkbookUnit(rt, unitId);
        }
      },

      disposeWorkbook(unitId: string): void {
        const rt = runtimeRef.current;
        loadedUnitsRef.current.delete(unitId);
        ignoreDirtyUntilRef.current.delete(unitId);
        if (!rt) return;
        if (rt.univerAPI.getWorkbook(unitId)) {
          rt.univerAPI.disposeUnit(unitId);
        }
      },

      snapshotWorkbook(unitId: string): UniverWorkbookData | undefined {
        const rt = runtimeRef.current;
        if (!rt) return undefined;
        const wb = rt.univerAPI.getWorkbook(unitId);
        if (!wb) return undefined;
        return wb.save() as unknown as UniverWorkbookData;
      },

      getActiveSheetId(unitId: string): string | undefined {
        const rt = runtimeRef.current;
        if (!rt) return undefined;
        const wb = rt.univerAPI.getWorkbook(unitId);
        return wb?.getActiveSheet()?.getSheetId();
      },

      undo(): void {
        const rt = runtimeRef.current;
        if (!rt) return;
        void rt.univerAPI.undo();
      },

      redo(): void {
        const rt = runtimeRef.current;
        if (!rt) return;
        void rt.univerAPI.redo();
      },
    }),
    [],
  );

  const unsupported = activeTab?.unsupportedFeatures ?? [];
  const showUnsupportedBanner =
    visible && activeTab !== undefined && unsupported.length > 0 && dismissedWarningFor !== activeTab.id;

  const formatLabel = activeTab?.untitled
    ? '新建未保存'
    : activeTab?.sourceFormat === 'csv'
      ? `CSV (${activeTab.csvEncoding ?? 'utf-8'})`
      : activeTab?.sourceFormat === 'tsv'
        ? 'TSV'
        : 'XLSX';

  return (
    <div
      data-testid="sheets-workspace"
      className={visible ? 'flex h-full w-full flex-col overflow-hidden bg-white' : 'hidden'}
    >
      {/* 表格文件快捷操作条：保存 / 另存为 / 新建 / 打开 + 格式标 */}
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-zinc-200 bg-zinc-50 px-3 text-xs text-zinc-700 select-none">
        <button
          type="button"
          data-testid="sheets-btn-save"
          onClick={onSave}
          title="保存 (Ctrl+S)"
          className="rounded bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700"
        >
          保存
        </button>
        <button
          type="button"
          data-testid="sheets-btn-save-as"
          onClick={onSaveAs}
          title="另存为 (Ctrl+Shift+S)"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          另存为
        </button>
        <button
          type="button"
          data-testid="sheets-btn-export-csv"
          onClick={onExportCsv}
          title="导出当前工作表为 CSV / TSV（可选编码）"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          导出 CSV
        </button>
        <button
          type="button"
          data-testid="sheets-btn-export-pdf"
          onClick={onExportPdf}
          title="导出表格为矢量 PDF（可在本应用打开检索）"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          导出 PDF
        </button>
        <button
          type="button"
          data-testid="sheets-btn-print"
          onClick={onPrint}
          title="打印表格 (Ctrl+P)"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          打印
        </button>
        <span className="mx-1 h-4 w-px bg-zinc-300" aria-hidden="true" />
        <button
          type="button"
          onClick={onNewSheet}
          title="新建空白表格 (Ctrl+N)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          新建表格
        </button>
        <button
          type="button"
          onClick={onOpenFile}
          title="打开文件 (Ctrl+O)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          打开文件
        </button>
        <span className="mx-1 h-4 w-px bg-zinc-300" aria-hidden="true" />
        <button
          type="button"
          onClick={() => runtimeRef.current?.univerAPI.undo()}
          title="撤销 (Ctrl+Z)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          撤销
        </button>
        <button
          type="button"
          onClick={() => runtimeRef.current?.univerAPI.redo()}
          title="重做 (Ctrl+Y)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          重做
        </button>
        <span className="mx-1 h-4 w-px bg-zinc-300" aria-hidden="true" />
        <button
          type="button"
          data-testid="sheets-btn-find"
          onClick={() => void runtimeRef.current?.univerAPI.executeCommand('ui.operation.open-find-dialog')}
          title="查找与替换 (Ctrl+F)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          查找替换
        </button>
        <span className="ml-auto rounded bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-700">
          {formatLabel}
        </span>
      </div>

      {/* 未支持 OOXML 对象防误删提醒条 */}
      {showUnsupportedBanner && (
        <div
          data-testid="sheets-unsupported-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900"
        >
          <span>
            提示：此文件包含当前暂不支持编辑的原生对象（<strong>{unsupported.join('、')}</strong>
            ），覆盖保存前将提醒确认，建议另存为副本以保留原件。
          </span>
          <button
            type="button"
            onClick={() => setDismissedWarningFor(activeTab.id)}
            className="shrink-0 rounded px-2 py-0.5 text-amber-700 hover:bg-amber-100"
          >
            知道了
          </button>
        </div>
      )}

      {/* Univer Canvas + 原生功能区挂载点 */}
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
});

export default SheetsHost;
