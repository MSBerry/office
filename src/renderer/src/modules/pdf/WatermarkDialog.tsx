// 水印弹窗（设计 §7.3）：支持文字水印（内置思源黑体单一共享子集）与图片水印，
// 支持居中/平铺、透明度、角度、颜色、字号/宽度与页码范围，直接写入页面内容流。
import { useEffect, useState } from 'react';
import { useDocuments, usePageList } from '@embedpdf/react/runtime';
import { parsePageRange } from '@shared/page-range.ts';
import { useShellStore } from '@renderer/shell/store.ts';

type WmKind = 'text' | 'image';

const COLOR_PRESETS = ['#9ca3af', '#dc2626', '#2563eb', '#111827'];

export function WatermarkDialog({
  docId,
  onReplaceDocumentBytes,
}: {
  docId: string;
  onReplaceDocumentBytes(bytes: Uint8Array, options?: { structural?: boolean }): Promise<void>;
}): React.JSX.Element | null {
  const open = useShellStore((s) => s.watermarkOpen);
  const setOpen = useShellStore((s) => s.setWatermarkOpen);
  const setToastSuccess = useShellStore((s) => s.setToastSuccess);

  const documents = useDocuments();
  const pages = usePageList();

  const [kind, setKind] = useState<WmKind>('text');
  const [text, setText] = useState('内部机密');
  const [fontSize, setFontSize] = useState(44);
  const [color, setColor] = useState('#9ca3af');
  const [opacity, setOpacity] = useState(25);
  const [angle, setAngle] = useState(35);
  const [tile, setTile] = useState(true);
  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all');
  const [pageRange, setPageRange] = useState('');

  const [imagePath, setImagePath] = useState('');
  const [imageBytes, setImageBytes] = useState<Uint8Array | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [widthPercent, setWidthPercent] = useState(35);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  useEffect(() => {
    return () => {
      if (imagePreviewUrl !== null) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  if (!open) return null;

  async function pickImage(): Promise<void> {
    const picked = await window.kaijuan.dialog.openImage('选择水印图片');
    if (picked === undefined) return;
    try {
      const bytes = await window.kaijuan.files.readImageBytes(picked);
      setImagePath(picked);
      setImageBytes(bytes);
      setImagePreviewUrl(URL.createObjectURL(new Blob([new Uint8Array(bytes)])));
      setError(null);
    } catch (err) {
      setError(`读取图片失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function apply(): Promise<void> {
    if (kind === 'text' && text.trim() === '') {
      setError('请输入水印文字');
      return;
    }
    if (kind === 'image' && imageBytes === null) {
      setError('请先选择一张水印图片');
      return;
    }
    if (rangeMode === 'custom') {
      const parsed = parsePageRange(pageRange, pages.length);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
    }

    setBusy(true);
    setError(null);
    try {
      const srcBytes = await documents.download(docId, { mode: 'rewrite' });
      const range = rangeMode === 'custom' ? pageRange.trim() : undefined;
      const outBytes = await window.kaijuan.pdf.applyWatermark(
        srcBytes,
        kind === 'text'
          ? {
              kind: 'text',
              text: text.trim(),
              fontSize,
              color,
              opacity: opacity / 100,
              angle,
              tile,
              pageRange: range,
            }
          : {
              kind: 'image',
              imageBytes: imageBytes!,
              widthPercent,
              opacity: opacity / 100,
              angle,
              tile,
              pageRange: range,
            },
      );
      await onReplaceDocumentBytes(outBytes, { structural: true });
      setOpen(false);
      setToastSuccess('水印已写入页面内容，请按 Ctrl+S 保存文档。');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => {
        if (!busy) setOpen(false);
      }}
    >
      <div
        data-testid="watermark-dialog"
        className="w-full max-w-2xl rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900">添加水印</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => setOpen(false)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-[1fr_210px]">
          <div className="space-y-3 text-xs">
            {/* 类型切换 */}
            <div className="flex gap-2">
              {(
                [
                  ['text', '文字水印'],
                  ['image', '图片水印'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setKind(id)}
                  className={`rounded-lg border px-3 py-1.5 font-medium ${
                    kind === id
                      ? 'border-blue-500 bg-blue-50 text-blue-700'
                      : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {kind === 'text' ? (
              <>
                <div className="space-y-1">
                  <label className="block text-zinc-600">水印文字（内置思源黑体，单一共享子集）</label>
                  <input
                    type="text"
                    data-testid="watermark-text-input"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder="例如：内部机密 严禁外传"
                    className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2">
                    <span className="text-zinc-600">字号</span>
                    <input
                      type="number"
                      min={12}
                      max={120}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value) || 36)}
                      className="w-16 rounded border border-zinc-300 px-2 py-1 text-center outline-none focus:border-blue-500"
                    />
                  </label>
                  <div className="flex items-center gap-1.5">
                    <span className="text-zinc-600">颜色</span>
                    {COLOR_PRESETS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setColor(c)}
                        className={`h-5 w-5 rounded-full border-2 ${
                          color === c ? 'border-blue-500 scale-110' : 'border-zinc-200'
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                    <input
                      type="color"
                      value={color}
                      onChange={(e) => setColor(e.target.value)}
                      className="h-6 w-7 cursor-pointer rounded border border-zinc-300"
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void pickImage()}
                    className="rounded border border-zinc-300 px-3 py-1.5 hover:bg-zinc-100"
                  >
                    选择图片…
                  </button>
                  <span className="truncate font-mono text-[11px] text-zinc-500">
                    {imagePath || '支持 PNG / JPG / WebP / TIFF'}
                  </span>
                </div>
                <label className="flex items-center gap-2">
                  <span className="w-16 text-zinc-600">宽度比例</span>
                  <input
                    type="range"
                    min={10}
                    max={80}
                    value={widthPercent}
                    onChange={(e) => setWidthPercent(Number(e.target.value))}
                    className="flex-1"
                  />
                  <span className="w-10 text-right font-mono">{widthPercent}%</span>
                </label>
              </div>
            )}

            {/* 通用参数：透明度、角度、平铺、页码范围 */}
            <label className="flex items-center gap-2">
              <span className="w-16 text-zinc-600">透明度</span>
              <input
                type="range"
                min={5}
                max={100}
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="flex-1"
              />
              <span className="w-10 text-right font-mono">{opacity}%</span>
            </label>

            <label className="flex items-center gap-2">
              <span className="w-16 text-zinc-600">旋转角度</span>
              <input
                type="range"
                min={-90}
                max={90}
                value={angle}
                onChange={(e) => setAngle(Number(e.target.value))}
                className="flex-1"
              />
              <span className="w-10 text-right font-mono">{angle}°</span>
            </label>

            <div className="flex items-center gap-4">
              <span className="w-16 text-zinc-600">排版方式</span>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={tile} onChange={() => setTile(true)} />
                <span>平铺整页</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={!tile} onChange={() => setTile(false)} />
                <span>页面居中</span>
              </label>
            </div>

            <div className="space-y-1.5 rounded-lg border border-zinc-200 p-2.5">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-1.5">
                  <input type="radio" checked={rangeMode === 'all'} onChange={() => setRangeMode('all')} />
                  <span>全部页面（共 {pages.length} 页）</span>
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="radio" checked={rangeMode === 'custom'} onChange={() => setRangeMode('custom')} />
                  <span>指定页码</span>
                </label>
              </div>
              {rangeMode === 'custom' && (
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  placeholder="例如：1-3, 5, 8-10"
                  className="w-full rounded border border-zinc-300 px-2 py-1 outline-none focus:border-blue-500"
                />
              )}
            </div>

            {error !== null && <div className="text-xs text-red-600">{error}</div>}
          </div>

          {/* 实时效果示意预览 */}
          <div className="flex flex-col items-center justify-center rounded-lg border border-zinc-200 bg-zinc-100 p-3">
            <div className="relative flex aspect-[210/297] w-full items-center justify-center overflow-hidden rounded border border-zinc-300 bg-white shadow-2xs">
              <div className="pointer-events-none flex h-full w-full flex-wrap items-center justify-center gap-4 p-2">
                {(tile ? [0, 1, 2, 3, 4, 5] : [0]).map((idx) => (
                  <div
                    key={idx}
                    style={{
                      opacity: opacity / 100,
                      transform: `rotate(${-angle}deg)`,
                      color,
                      fontSize: Math.max(8, Math.round(fontSize * 0.28)),
                    }}
                    className="select-none font-medium whitespace-nowrap"
                  >
                    {kind === 'text' ? (
                      text || '水印'
                    ) : imagePreviewUrl !== null ? (
                      <img src={imagePreviewUrl} alt="" className="max-h-10 max-w-16 object-contain" />
                    ) : (
                      <span className="text-[10px] text-zinc-400">图片</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <span className="mt-2 text-[11px] text-zinc-500">页面效果预览</span>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => setOpen(false)}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="btn-apply-watermark"
            disabled={busy}
            onClick={() => void apply()}
            className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            {busy ? '正在写入水印…' : '应用到当前文档'}
          </button>
        </div>
      </div>
    </div>
  );
}
