/**
 * 导出 Markdown (.md) / 纯文本 (.txt) 弹窗（W3）：
 * 支持选择格式与字符编码（UTF-8 / UTF-8 BOM / GB18030），自动派生同目录副本路径，绝不覆盖源 .docx。
 */
import { useEffect, useState } from 'react';
import type { KaijuanDocAst, WordTextEncoding } from '@shared/word.ts';

interface ExportTextDialogProps {
  open: boolean;
  sourceName: string;
  sourcePath: string;
  snapshot: { html: string; ast: KaijuanDocAst } | null;
  onClose(): void;
  onExported(savedPath: string, savedName: string): void;
  onError(message: string): void;
}

function buildDerivedPath(sourcePath: string, ext: 'md' | 'txt'): string {
  if (sourcePath === '') return '';
  if (/\.[^.\\/]+$/.test(sourcePath)) {
    return sourcePath.replace(/\.[^.\\/]+$/, `_导出.${ext}`);
  }
  return `${sourcePath}_导出.${ext}`;
}

export function ExportTextDialog({
  open,
  sourceName,
  sourcePath,
  snapshot,
  onClose,
  onExported,
  onError,
}: ExportTextDialogProps): React.JSX.Element | null {
  const [format, setFormat] = useState<'md' | 'txt'>('md');
  const [encoding, setEncoding] = useState<WordTextEncoding>('utf-8');
  const [outputPath, setOutputPath] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFormat('md');
    setEncoding('utf-8');
    setOutputPath(buildDerivedPath(sourcePath, 'md'));
  }, [open, sourcePath]);

  if (!open || !snapshot) return null;

  const handleFormatChange = (nextFmt: 'md' | 'txt'): void => {
    setFormat(nextFmt);
    setOutputPath((prev) => {
      if (prev.trim() === '') return buildDerivedPath(sourcePath, nextFmt);
      if (/\.(md|markdown|txt)$/i.test(prev)) {
        return prev.replace(/\.(md|markdown|txt)$/i, `.${nextFmt}`);
      }
      return `${prev}.${nextFmt}`;
    });
  };

  const handleExport = async (forceSaveAs = false): Promise<void> => {
    setBusy(true);
    try {
      const ser = await window.kaijuan.jobs.run({
        kind: 'word-serialize',
        jobId: `export-word-text-${Date.now()}`,
        html: snapshot.html,
        baseAst: snapshot.ast,
        format,
        textEncoding: encoding,
      });
      if (!ser.ok || ser.kind !== 'word-serialize') {
        onError(`导出失败：${ser.ok ? '序列化异常' : ser.error}`);
        return;
      }

      const trimmedTarget = outputPath.trim();
      const sameAsSource =
        sourcePath !== '' && trimmedTarget.toLowerCase() === sourcePath.toLowerCase();

      if (!forceSaveAs && trimmedTarget !== '' && !sameAsSource) {
        const res = await window.kaijuan.files.save({
          path: trimmedTarget,
          bytes: ser.bytes,
          force: true,
        });
        if (!res.ok) {
          const errMsg = 'error' in res ? res.error : res.reason;
          onError(`导出失败：${errMsg}`);
          return;
        }
        onExported(res.path, res.name);
        onClose();
        return;
      }

      const stem = sourceName.replace(/\.(docx|docm|md|markdown|txt)$/i, '') || '文档';
      const defaultPath =
        trimmedTarget !== '' && !sameAsSource ? trimmedTarget : `${stem}_导出.${format}`;
      const res = await window.kaijuan.files.saveAs({
        bytes: ser.bytes,
        defaultPath,
        title: format === 'md' ? '导出为 Markdown' : '导出为纯文本',
        filters:
          format === 'md'
            ? [{ name: 'Markdown 文档 (.md)', extensions: ['md'] }]
            : [{ name: '纯文本文档 (.txt)', extensions: ['txt'] }],
      });
      if (!res.ok) {
        if (!('cancelled' in res)) onError(`导出失败：${res.error}`);
        return;
      }
      onExported(res.path, res.name);
      onClose();
    } catch (err) {
      onError(`导出失败：${err instanceof Error ? err.message : String(err)}`);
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
        data-testid="dialog-export-word-text"
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-zinc-900">导出为 Markdown / 纯文本</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <span className="font-medium text-zinc-700">目标格式</span>
            <div className="flex gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="word-export-format"
                  data-testid="radio-export-md"
                  checked={format === 'md'}
                  onChange={() => handleFormatChange('md')}
                />
                <span>Markdown（.md，保留标题/列表/表格/链接）</span>
              </label>
            </div>
            <div className="flex gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="word-export-format"
                  data-testid="radio-export-txt"
                  checked={format === 'txt'}
                  onChange={() => handleFormatChange('txt')}
                />
                <span>纯文本（.txt，仅导出文字内容）</span>
              </label>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="font-medium text-zinc-700">字符编码</span>
            <select
              data-testid="select-word-text-encoding"
              value={encoding}
              onChange={(e) => setEncoding(e.target.value as WordTextEncoding)}
              className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
            >
              <option value="utf-8">UTF-8（推荐，通用跨平台与编辑器）</option>
              <option value="utf-8-bom">UTF-8（带 BOM，兼容旧版 Windows 记事本）</option>
              <option value="gb18030">GB18030 / GBK（旧版中文政企系统兼容）</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-medium text-zinc-700">输出路径（留空则弹出另存为窗口）</span>
            <input
              type="text"
              data-testid="input-word-export-output"
              value={outputPath}
              onChange={(e) => setOutputPath(e.target.value)}
              placeholder="点击下方按钮选择保存位置"
              className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-zinc-800"
            />
          </label>

          <p className="rounded bg-zinc-50 px-2.5 py-2 text-[11px] text-zinc-500">
            导出会生成独立副本文件，不会修改或覆盖当前源文档。
          </p>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExport(true)}
            className="rounded border border-zinc-300 bg-white px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
          >
            另存到其他位置…
          </button>
          <button
            type="button"
            data-testid="btn-confirm-export-word-text"
            disabled={busy}
            onClick={() => void handleExport(false)}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? '导出中…' : '导出文件'}
          </button>
        </div>
      </div>
    </div>
  );
}
