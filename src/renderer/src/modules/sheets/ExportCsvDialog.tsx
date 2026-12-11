/**
 * 导出 CSV / TSV 弹窗（设计 §5 & §6.2）：
 * 支持选择导出工作表、字符编码（UTF-8 BOM / UTF-8 / GB18030）与分隔符，绝不覆盖源文件。
 */
import { useEffect, useState } from 'react';
import type { CsvEncoding, UniverWorkbookData } from '@shared/sheets.ts';

interface ExportCsvDialogProps {
  open: boolean;
  sourceName: string;
  sourcePath: string;
  workbook: UniverWorkbookData | null;
  onClose(): void;
  onExported(savedPath: string, savedName: string): void;
  onError(message: string): void;
}

export function ExportCsvDialog({
  open,
  sourceName,
  sourcePath,
  workbook,
  onClose,
  onExported,
  onError,
}: ExportCsvDialogProps): React.JSX.Element | null {
  const sheets = workbook
    ? workbook.sheetOrder
        .map((id) => workbook.sheets[id])
        .filter((s): s is NonNullable<typeof s> => s !== undefined)
    : [];

  const [sheetId, setSheetId] = useState<string>('');
  const [encoding, setEncoding] = useState<CsvEncoding>('utf-8-bom');
  const [format, setFormat] = useState<'csv' | 'tsv'>('csv');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && sheets.length > 0) {
      setSheetId(sheets[0]!.id);
    }
  }, [open, workbook]);

  if (!open || !workbook) return null;

  const handleExport = async (): Promise<void> => {
    setBusy(true);
    try {
      const ser = await window.kaijuan.jobs.run({
        kind: 'sheets-serialize',
        jobId: `export-csv-${Date.now()}`,
        workbook,
        format,
        csvEncoding: encoding,
        sheetId: sheetId || workbook.sheetOrder[0],
      });
      if (!ser.ok || ser.kind !== 'sheets-serialize') {
        onError(`导出 CSV 失败：${ser.ok ? '序列化异常' : ser.error}`);
        return;
      }
      const ext = format === 'tsv' ? 'tsv' : 'csv';
      const stem = sourceName.replace(/\.(xlsx|xlsm|csv|tsv)$/i, '') || '表格';
      const defaultPath =
        sourcePath !== ''
          ? sourcePath.replace(/\.[^.\\/]+$/, `_导出.${ext}`)
          : `${stem}_导出.${ext}`;
      const res = await window.kaijuan.files.saveAs({
        bytes: ser.bytes,
        defaultPath,
        title: format === 'tsv' ? '导出为 TSV' : '导出为 CSV',
        filters:
          format === 'tsv'
            ? [{ name: 'TSV 表格 (.tsv)', extensions: ['tsv'] }]
            : [{ name: 'CSV 表格 (.csv)', extensions: ['csv'] }],
      });
      if (!res.ok) {
        if (!('cancelled' in res)) onError(`保存导出文件失败：${res.error}`);
        return;
      }
      onExported(res.path, res.name);
      onClose();
    } catch (err) {
      onError(`导出 CSV 失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        data-testid="dialog-export-csv"
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-zinc-900">导出为 CSV / TSV</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium text-zinc-700">导出工作表</span>
            <select
              data-testid="select-csv-sheet"
              value={sheetId}
              onChange={(e) => setSheetId(e.target.value)}
              className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
            >
              {sheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="font-medium text-zinc-700">字符编码</span>
            <select
              data-testid="select-csv-encoding"
              value={encoding}
              onChange={(e) => setEncoding(e.target.value as CsvEncoding)}
              className="w-full rounded border border-zinc-300 bg-white px-2.5 py-1.5 text-zinc-800"
            >
              <option value="utf-8-bom">UTF-8（带 BOM，Excel / WPS 推荐，中文不乱码）</option>
              <option value="utf-8">UTF-8（无 BOM，通用开发/跨平台）</option>
              <option value="gb18030">GB18030 / GBK（旧版中文财务软件兼容）</option>
            </select>
          </label>

          <div className="space-y-1">
            <span className="font-medium text-zinc-700">分隔符格式</span>
            <div className="flex gap-4">
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="csv-format"
                  checked={format === 'csv'}
                  onChange={() => setFormat('csv')}
                />
                <span>逗号分隔（.csv）</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name="csv-format"
                  checked={format === 'tsv'}
                  onChange={() => setFormat('tsv')}
                />
                <span>制表符分隔（.tsv）</span>
              </label>
            </div>
          </div>

          <p className="rounded bg-zinc-50 px-2.5 py-2 text-[11px] text-zinc-500">
            CSV / TSV 仅导出当前工作表的纯文本值，不会影响原工作簿文件。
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
            data-testid="btn-confirm-export-csv"
            disabled={busy}
            onClick={() => void handleExport()}
            className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {busy ? '导出中…' : '选择位置并导出'}
          </button>
        </div>
      </div>
    </div>
  );
}
