/**
 * 文字文档页面设置、真机打印 & 一键导出矢量 PDF 弹窗（W4）：
 * - 支持纸张（A4 / A3 / Letter）、横纵向、页边距预设与微调（mm）、页眉/页脚与动态页码；
 * - 导出矢量 PDF 后可直接点击「在开卷办公中打开」在同窗口红色 PDF 标签中查看与检索中文。
 */
import { useEffect, useState } from 'react';
import {
  DEFAULT_WORD_PRINT_OPTIONS,
  type KaijuanDocAst,
  type WordPaperSize,
  type WordPrintOptions,
  type WordPrintOrientation,
} from '@shared/word.ts';

export type WordPrintDialogMode = 'export-pdf' | 'print';

interface WordPrintExportPdfDialogProps {
  open: boolean;
  mode: WordPrintDialogMode;
  sourceName: string;
  sourcePath: string;
  snapshot: { html: string; ast: KaijuanDocAst } | null;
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

export function WordPrintExportPdfDialog({
  open,
  mode,
  sourceName,
  sourcePath,
  snapshot,
  onClose,
  onOpenPath,
  onPrinted,
  onError,
}: WordPrintExportPdfDialogProps): React.JSX.Element | null {
  const [paperSize, setPaperSize] = useState<WordPaperSize>(DEFAULT_WORD_PRINT_OPTIONS.paperSize);
  const [orientation, setOrientation] = useState<WordPrintOrientation>(DEFAULT_WORD_PRINT_OPTIONS.orientation);
  const [marginTopMm, setMarginTopMm] = useState<number>(DEFAULT_WORD_PRINT_OPTIONS.marginTopMm);
  const [marginBottomMm, setMarginBottomMm] = useState<number>(DEFAULT_WORD_PRINT_OPTIONS.marginBottomMm);
  const [marginLeftMm, setMarginLeftMm] = useState<number>(DEFAULT_WORD_PRINT_OPTIONS.marginLeftMm);
  const [marginRightMm, setMarginRightMm] = useState<number>(DEFAULT_WORD_PRINT_OPTIONS.marginRightMm);
  const [showHeader, setShowHeader] = useState<boolean>(DEFAULT_WORD_PRINT_OPTIONS.showHeader);
  const [showFooter, setShowFooter] = useState<boolean>(DEFAULT_WORD_PRINT_OPTIONS.showFooter);
  const [showPageNumbers, setShowPageNumbers] = useState<boolean>(DEFAULT_WORD_PRINT_OPTIONS.showPageNumbers);
  const [headerText, setHeaderText] = useState<string>('');
  const [footerText, setFooterText] = useState<string>('');

  const [outputPath, setOutputPath] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [doneResult, setDoneResult] = useState<{ outputPath: string; name: string; bytes: number } | null>(null);

  useEffect(() => {
    if (!open || !snapshot) return;
    setLocalError(null);
    setDoneResult(null);
    const page = snapshot.ast.page;
    setPaperSize(DEFAULT_WORD_PRINT_OPTIONS.paperSize);
    setOrientation(DEFAULT_WORD_PRINT_OPTIONS.orientation);
    setMarginTopMm(page?.marginTopMm ?? DEFAULT_WORD_PRINT_OPTIONS.marginTopMm);
    setMarginBottomMm(page?.marginBottomMm ?? DEFAULT_WORD_PRINT_OPTIONS.marginBottomMm);
    setMarginLeftMm(page?.marginLeftMm ?? DEFAULT_WORD_PRINT_OPTIONS.marginLeftMm);
    setMarginRightMm(page?.marginRightMm ?? DEFAULT_WORD_PRINT_OPTIONS.marginRightMm);
    setShowHeader(true);
    setShowFooter(true);
    setShowPageNumbers(true);
    setHeaderText(snapshot.ast.headerText ?? '');
    setFooterText(snapshot.ast.footerText ?? '');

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
  }, [open, snapshot, sourcePath]);

  if (!open || !snapshot) return null;

  const applyMarginPreset = (preset: 'normal' | 'narrow' | 'wide'): void => {
    if (preset === 'narrow') {
      setMarginTopMm(12.7);
      setMarginBottomMm(12.7);
      setMarginLeftMm(12.7);
      setMarginRightMm(12.7);
    } else if (preset === 'wide') {
      setMarginTopMm(25.4);
      setMarginBottomMm(25.4);
      setMarginLeftMm(50.8);
      setMarginRightMm(50.8);
    } else {
      setMarginTopMm(25.4);
      setMarginBottomMm(25.4);
      setMarginLeftMm(31.8);
      setMarginRightMm(31.8);
    }
  };

  const buildOptions = (): WordPrintOptions => ({
    paperSize,
    orientation,
    marginTopMm: Number.isFinite(marginTopMm) ? marginTopMm : 25.4,
    marginBottomMm: Number.isFinite(marginBottomMm) ? marginBottomMm : 25.4,
    marginLeftMm: Number.isFinite(marginLeftMm) ? marginLeftMm : 31.8,
    marginRightMm: Number.isFinite(marginRightMm) ? marginRightMm : 31.8,
    showHeader,
    showFooter,
    showPageNumbers,
    headerText: headerText.trim(),
    footerText: footerText.trim(),
  });

  const stem = sourceName.replace(/\.(docx|docm|md|markdown|txt)$/i, '') || '文档';

  const handlePickOutput = async (): Promise<void> => {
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
      const res = await window.kaijuan.word.exportPdf({
        title: stem,
        html: snapshot.html,
        ast: snapshot.ast,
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
      const res = await window.kaijuan.print.word({
        title: stem,
        html: snapshot.html,
        ast: snapshot.ast,
        options: buildOptions(),
      });
      if (res.ok) {
        onPrinted(`已发送「${sourceName}」到系统打印队列`);
        onClose();
      } else if (!res.cancelled) {
        const msg = res.error || '打印未完成';
        setLocalError(msg);
        onError(`打印文字文档失败：${msg}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onError(`打印文字文档失败：${msg}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        data-testid={mode === 'print' ? 'dialog-word-print' : 'dialog-word-export-pdf'}
        className="w-full max-w-lg space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-zinc-900">
            {mode === 'print' ? '文字页面设置与打印' : '导出文字文档为矢量 PDF'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {/* 纸张与方向 */}
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">纸张大小</span>
              <select
                data-testid="select-word-paper"
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as WordPaperSize)}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value="A4">A4（210 × 297 mm）</option>
                <option value="A3">A3（297 × 420 mm）</option>
                <option value="Letter">Letter（216 × 279 mm）</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-zinc-700">页面方向</span>
              <select
                data-testid="select-word-orientation"
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as WordPrintOrientation)}
                className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
              >
                <option value="portrait">纵向（推荐公文/报告）</option>
                <option value="landscape">横向（适合宽表格）</option>
              </select>
            </label>
          </div>

          {/* 页边距预设与四边微调 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-zinc-700">页边距（mm）</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => applyMarginPreset('normal')}
                  className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] hover:bg-zinc-100"
                >
                  常规
                </button>
                <button
                  type="button"
                  onClick={() => applyMarginPreset('narrow')}
                  className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] hover:bg-zinc-100"
                >
                  窄边距
                </button>
                <button
                  type="button"
                  onClick={() => applyMarginPreset('wide')}
                  className="rounded border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] hover:bg-zinc-100"
                >
                  宽边距
                </button>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-2">
              <label className="space-y-0.5">
                <span className="text-[11px] text-zinc-500">上</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  step={0.5}
                  value={marginTopMm}
                  onChange={(e) => setMarginTopMm(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 px-2 py-1 text-zinc-800"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-zinc-500">下</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  step={0.5}
                  value={marginBottomMm}
                  onChange={(e) => setMarginBottomMm(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 px-2 py-1 text-zinc-800"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-zinc-500">左</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  step={0.5}
                  value={marginLeftMm}
                  onChange={(e) => setMarginLeftMm(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 px-2 py-1 text-zinc-800"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[11px] text-zinc-500">右</span>
                <input
                  type="number"
                  min={5}
                  max={60}
                  step={0.5}
                  value={marginRightMm}
                  onChange={(e) => setMarginRightMm(Number(e.target.value))}
                  className="w-full rounded border border-zinc-300 px-2 py-1 text-zinc-800"
                />
              </label>
            </div>
          </div>

          {/* 页眉、页脚与动态页码 */}
          <div className="space-y-2 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3">
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showHeader}
                  onChange={(e) => setShowHeader(e.target.checked)}
                />
                <span>显示页眉</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showFooter}
                  onChange={(e) => setShowFooter(e.target.checked)}
                />
                <span>显示页脚</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  data-testid="checkbox-word-page-numbers"
                  checked={showPageNumbers}
                  onChange={(e) => setShowPageNumbers(e.target.checked)}
                />
                <span>自动页码（第 X 页 / 共 Y 页）</span>
              </label>
            </div>

            {showHeader && (
              <input
                type="text"
                value={headerText}
                onChange={(e) => setHeaderText(e.target.value)}
                placeholder="页眉文字（留空则不印页眉）"
                className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-800"
              />
            )}
            {showFooter && (
              <input
                type="text"
                value={footerText}
                onChange={(e) => setFooterText(e.target.value)}
                placeholder="页脚文字（留空则不印页脚）"
                className="w-full rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-800"
              />
            )}
          </div>

          {/* 导出 PDF 路径栏 */}
          {mode === 'export-pdf' && (
            <div className="space-y-1">
              <span className="font-medium text-zinc-700">导出 PDF 路径（留空则弹出另存为窗口）</span>
              <div className="flex gap-2">
                <input
                  type="text"
                  data-testid="input-word-pdf-output"
                  value={outputPath}
                  onChange={(e) => setOutputPath(e.target.value)}
                  placeholder="自动生成同目录 _转PDF.pdf"
                  className="min-w-0 flex-1 rounded border border-zinc-300 px-2.5 py-1.5 text-zinc-800"
                />
                <button
                  type="button"
                  onClick={() => void handlePickOutput()}
                  className="shrink-0 rounded border border-zinc-300 bg-white px-3 py-1.5 text-zinc-700 hover:bg-zinc-100"
                >
                  浏览…
                </button>
              </div>
            </div>
          )}

          {localError !== null && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{localError}</div>
          )}

          {doneResult !== null && (
            <div
              data-testid="word-pdf-result-box"
              className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900"
            >
              <div>
                已导出矢量 PDF：<strong>{doneResult.name}</strong>（{formatBytes(doneResult.bytes)}）
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="btn-open-exported-word-pdf"
                  onClick={() => {
                    onOpenPath(doneResult.outputPath);
                    onClose();
                  }}
                  className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
                >
                  在开卷办公中打开
                </button>
                <button
                  type="button"
                  onClick={() => window.kaijuan.shell.openPath(doneResult.outputPath)}
                  className="rounded border border-emerald-300 bg-white px-3 py-1 text-xs text-emerald-800 hover:bg-emerald-100"
                >
                  定位文件
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
          >
            {doneResult ? '关闭' : '取消'}
          </button>
          {mode === 'print' ? (
            <button
              type="button"
              data-testid="btn-confirm-word-print"
              disabled={busy}
              onClick={() => void handlePrint()}
              className="rounded bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? '正在准备打印…' : '调起系统打印'}
            </button>
          ) : (
            <button
              type="button"
              data-testid="btn-confirm-word-export-pdf"
              disabled={busy}
              onClick={() => void handleExportPdf()}
              className="rounded bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? '正在生成矢量 PDF…' : '导出矢量 PDF'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
