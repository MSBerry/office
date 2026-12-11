/**
 * 表格打印 & 一键导出矢量 PDF 弹窗（S4）：
 * - 支持当前工作表 / 全部工作表、纸张（A4/A3/Letter）、方向（横/纵）、缩放（适宽/单页/实际）、
 *   页边距、网格线、行列标题与重复标题行（自动承接冻结行）；
 * - 导出矢量 PDF 后可直接点击「在开卷办公中打开」在同窗口红色 PDF 标签中查看与检索。
 */
import { useEffect, useState } from 'react';
import {
  DEFAULT_SHEET_PRINT_OPTIONS,
  type SheetPaperSize,
  type SheetPrintOptions,
  type SheetPrintOrientation,
  type SheetPrintScale,
  type SheetPrintScope,
  type UniverWorkbookData,
} from '@shared/sheets.ts';

export type SheetPrintDialogMode = 'export-pdf' | 'print';

interface PrintExportPdfDialogProps {
  open: boolean;
  mode: SheetPrintDialogMode;
  sourceName: string;
  sourcePath: string;
  activeSheetId?: string;
  workbook: UniverWorkbookData | null;
  onClose(): void;
  onOpenPath(path: string): void;
  onPrinted(message: string): void;
  onError(message: string): void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PrintExportPdfDialog({
  open,
  mode,
  sourceName,
  sourcePath,
  activeSheetId,
  workbook,
  onClose,
  onOpenPath,
  onPrinted,
  onError,
}: PrintExportPdfDialogProps): React.JSX.Element | null {
  const sheets = workbook
    ? workbook.sheetOrder
        .map((id) => workbook.sheets[id])
        .filter((s): s is NonNullable<typeof s> => s !== undefined)
    : [];

  const [scope, setScope] = useState<SheetPrintScope>('active-sheet');
  const [sheetId, setSheetId] = useState<string>('');
  const [paperSize, setPaperSize] = useState<SheetPaperSize>(DEFAULT_SHEET_PRINT_OPTIONS.paperSize);
  const [orientation, setOrientation] = useState<SheetPrintOrientation>(DEFAULT_SHEET_PRINT_OPTIONS.orientation);
  const [scale, setScale] = useState<SheetPrintScale>(DEFAULT_SHEET_PRINT_OPTIONS.scale);
  const [marginMm, setMarginMm] = useState<number>(DEFAULT_SHEET_PRINT_OPTIONS.marginMm ?? 10);
  const [showGridlines, setShowGridlines] = useState<boolean>(DEFAULT_SHEET_PRINT_OPTIONS.showGridlines);
  const [showRowColHeaders, setShowRowColHeaders] = useState<boolean>(DEFAULT_SHEET_PRINT_OPTIONS.showRowColHeaders);
  const [showSheetTitle, setShowSheetTitle] = useState<boolean>(false);
  const [repeatHeaderRows, setRepeatHeaderRows] = useState<number>(0);

  const [outputPath, setOutputPath] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [doneResult, setDoneResult] = useState<{ outputPath: string; name: string; bytes: number } | null>(null);

  // 打开时按工作簿与活动工作表初始化默认选项
  useEffect(() => {
    if (!open || !workbook) return;
    setLocalError(null);
    setDoneResult(null);
    setScope('active-sheet');
    const initialSheetId =
      (activeSheetId && workbook.sheets[activeSheetId] ? activeSheetId : undefined) ??
      sheets.find((s) => s.hidden !== 1)?.id ??
      sheets[0]?.id ??
      '';
    setSheetId(initialSheetId);
    const initialSheet = initialSheetId ? workbook.sheets[initialSheetId] : undefined;
    const freezeRows = initialSheet?.freeze?.ySplit ?? 0;
    setRepeatHeaderRows(freezeRows > 0 && freezeRows <= 10 ? freezeRows : 0);
    setShowSheetTitle(false);

    if (sourcePath !== '') {
      let cancelled = false;
      void window.kaijuan.files.defaultDerivedPath(sourcePath, '转PDF').then((derived) => {
        if (!cancelled) setOutputPath(derived);
      });
      return () => {
        cancelled = true;
      };
    }
    setOutputPath('');
    return undefined;
  }, [open, workbook, activeSheetId, sourcePath]);

  if (!open || !workbook) return null;

  const buildOptions = (): SheetPrintOptions => ({
    scope,
    sheetId: sheetId || sheets[0]?.id,
    paperSize,
    orientation,
    scale,
    marginMm,
    showGridlines,
    showRowColHeaders,
    showSheetTitle,
    repeatHeaderRows: Math.max(0, Math.min(20, Math.floor(repeatHeaderRows || 0))),
  });

  const handlePickOutput = async (): Promise<void> => {
    const stem = sourceName.replace(/\.(xlsx|xlsm|csv|tsv)$/i, '') || '表格';
    const picked = await window.kaijuan.dialog.saveFile(outputPath || `${stem}_转PDF.pdf`, '选择导出 PDF 位置');
    if (picked !== undefined) {
      setOutputPath(picked);
      setDoneResult(null);
      setLocalError(null);
    }
  };

  const handleExportPdf = async (): Promise<void> => {
    setBusy(true);
    setLocalError(null);
    setDoneResult(null);
    try {
      const stem = sourceName.replace(/\.(xlsx|xlsm|csv|tsv)$/i, '') || '表格';
      const res = await window.kaijuan.sheets.exportPdf({
        title: stem,
        workbook,
        options: buildOptions(),
        outputPath: outputPath.trim() !== '' ? outputPath.trim() : undefined,
        defaultPath: `${stem}_转PDF.pdf`,
        sourcePath: sourcePath || undefined,
      });
      if (!res.ok) {
        if (!('cancelled' in res)) {
          setLocalError(res.error);
          onError(`导出 PDF 失败：${res.error}`);
        }
        return;
      }
      setOutputPath(res.outputPath);
      setDoneResult({ outputPath: res.outputPath, name: res.name, bytes: res.bytes });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onError(`导出 PDF 失败：${msg}`);
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = async (): Promise<void> => {
    setBusy(true);
    setLocalError(null);
    try {
      const res = await window.kaijuan.print.sheet({
        title: sourceName || '电子表格',
        workbook,
        options: buildOptions(),
      });
      if (res.ok) {
        onPrinted(`已发送「${sourceName}」到打印机`);
        onClose();
      } else if (!res.cancelled) {
        const msg = res.error ?? '打印未完成';
        setLocalError(msg);
        onError(`打印失败：${msg}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onError(`打印失败：${msg}`);
    } finally {
      setBusy(false);
    }
  };

  const isExport = mode === 'export-pdf';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        data-testid={isExport ? 'dialog-sheet-export-pdf' : 'dialog-sheet-print'}
        className="w-full max-w-lg space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">
              {isExport ? '表格导出为矢量 PDF' : '打印表格'}
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500 truncate max-w-sm" title={sourceName}>
              {sourceName} · 保留矢量汉字与表格边框，支持检索复制
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100 disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {/* 打印/导出范围 */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">内容范围</span>
              <select
                data-testid="select-sheet-print-scope"
                value={scope}
                onChange={(e) => {
                  const next = e.target.value as SheetPrintScope;
                  setScope(next);
                  if (next === 'all-sheets') setShowSheetTitle(true);
                }}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value="active-sheet">指定工作表</option>
                <option value="all-sheets">全部可见工作表（共 {sheets.filter((s) => s.hidden !== 1).length || sheets.length} 个）</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">目标工作表</span>
              <select
                data-testid="select-sheet-print-sheet"
                disabled={scope === 'all-sheets'}
                value={sheetId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSheetId(nextId);
                  const s = workbook.sheets[nextId];
                  const fy = s?.freeze?.ySplit ?? 0;
                  setRepeatHeaderRows(fy > 0 && fy <= 10 ? fy : 0);
                }}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-400"
              >
                {sheets.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* 纸张与方向 */}
          <div className="grid grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">纸张大小</span>
              <select
                data-testid="select-sheet-paper-size"
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as SheetPaperSize)}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value="A4">A4</option>
                <option value="A3">A3</option>
                <option value="Letter">Letter</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">页面方向</span>
              <select
                data-testid="select-sheet-orientation"
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as SheetPrintOrientation)}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value="landscape">横向（宽表推荐）</option>
                <option value="portrait">纵向</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">页边距</span>
              <select
                value={marginMm}
                onChange={(e) => setMarginMm(Number(e.target.value))}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value={5}>紧凑（5 mm）</option>
                <option value={10}>适中（10 mm）</option>
                <option value={15}>宽松（15 mm）</option>
              </select>
            </label>
          </div>

          {/* 缩放与重复标题行 */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">缩放适配</span>
              <select
                data-testid="select-sheet-scale"
                value={scale}
                onChange={(e) => setScale(e.target.value as SheetPrintScale)}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value="fit-width">适应一页宽（不横切列）</option>
                <option value="fit-page">整表缩放到一页</option>
                <option value="actual">实际大小（100%）</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">每页重复顶部标题行数</span>
              <input
                type="number"
                data-testid="input-repeat-header-rows"
                min={0}
                max={20}
                value={repeatHeaderRows}
                onChange={(e) => setRepeatHeaderRows(Math.max(0, Math.min(20, Number(e.target.value) || 0)))}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              />
            </label>
          </div>

          {/* 显示开关 */}
          <div className="flex flex-wrap gap-4 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showGridlines}
                onChange={(e) => setShowGridlines(e.target.checked)}
              />
              <span>显示网格线</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showRowColHeaders}
                onChange={(e) => setShowRowColHeaders(e.target.checked)}
              />
              <span>显示行列标题（A/1）</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={showSheetTitle}
                onChange={(e) => setShowSheetTitle(e.target.checked)}
              />
              <span>显示工作表名</span>
            </label>
          </div>

          {/* 导出 PDF 目标路径 */}
          {isExport && (
            <div className="space-y-1">
              <span className="font-medium text-zinc-700">输出 PDF 路径（绝不覆盖源表格）</span>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  data-testid="input-sheet-pdf-output"
                  value={outputPath}
                  placeholder="点击「导出 PDF」时选择保存位置"
                  className="min-w-0 flex-1 rounded border border-zinc-300 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePickOutput()}
                  className="shrink-0 rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                >
                  更改…
                </button>
              </div>
            </div>
          )}

          {localError !== null && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
              {localError}
            </div>
          )}

          {doneResult !== null && (
            <div
              data-testid="sheet-pdf-result-box"
              className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900"
            >
              <div className="font-medium">
                已导出矢量 PDF：{doneResult.name}（{formatBytes(doneResult.bytes)}）
              </div>
              <div className="truncate font-mono text-[11px] text-emerald-700">{doneResult.outputPath}</div>
              <div className="flex flex-wrap gap-2 pt-0.5">
                <button
                  type="button"
                  data-testid="btn-open-exported-pdf"
                  onClick={() => {
                    const target = doneResult.outputPath;
                    onClose();
                    onOpenPath(target);
                  }}
                  className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                >
                  在开卷办公中打开
                </button>
                <button
                  type="button"
                  onClick={() => window.kaijuan.shell.openPath(doneResult.outputPath)}
                  className="rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs text-emerald-800 hover:bg-emerald-100"
                >
                  打开所在文件夹
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
          >
            {doneResult !== null ? '关闭' : '取消'}
          </button>
          {isExport ? (
            <button
              type="button"
              data-testid="btn-confirm-sheet-export-pdf"
              disabled={busy}
              onClick={() => void handleExportPdf()}
              className="rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busy ? '正在生成 PDF…' : doneResult !== null ? '重新导出' : '导出 PDF'}
            </button>
          ) : (
            <button
              type="button"
              data-testid="btn-confirm-sheet-print"
              disabled={busy}
              onClick={() => void handlePrint()}
              className="rounded bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? '正在准备打印…' : '打印'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
