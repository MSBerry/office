// 签名图案弹窗（设计 §7.3）：
// - 三种来源：手写板、导入图片（自动去白底）、输入文字生成；
// - 本地持久化在 userData/signatures/，绝不上传；
// - 保存前以可拖动缩放的图章放置，保存时压平写入页面内容流；
// - 界面显式标明：这是签名图案，不是带证书的数字签名。
import { useEffect, useRef, useState } from 'react';
import { useAnnotation } from '@embedpdf/react/annotation';
import { usePageList } from '@embedpdf/react/runtime';
import { useStageState } from '@embedpdf/react/stage';
import type { SignatureRecord } from '@shared/ipc.ts';
import { computeInkBounds, removeWhiteBackground } from '@shared/signature-image.ts';
import { useShellStore } from '@renderer/shell/store.ts';
import { SIGNATURE_SUBJECT } from './signature-flatten-plugin.ts';

type CreateTab = 'draw' | 'image' | 'text';

const PEN_COLORS = [
  { label: '黑色', value: '#111827' },
  { label: '深蓝', value: '#1d4ed8' },
  { label: '朱红', value: '#dc2626' },
];

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function canvasToCroppedPng(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const bounds = computeInkBounds(img.data, canvas.width, canvas.height, 8);
  if (bounds === null) return null;

  const out = document.createElement('canvas');
  out.width = bounds.width;
  out.height = bounds.height;
  const octx = out.getContext('2d');
  if (octx === null) return null;
  octx.drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);

  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
  if (blob === null) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

export function SignatureDialog(): React.JSX.Element | null {
  const open = useShellStore((s) => s.signatureOpen);
  const setOpen = useShellStore((s) => s.setSignatureOpen);
  const setToastSuccess = useShellStore((s) => s.setToastSuccess);
  const setToastError = useShellStore((s) => s.setToastError);

  const annotation = useAnnotation();
  const pages = usePageList();
  const currentPageIndex = useStageState((s) => s.currentPageIndex);

  const [savedList, setSavedList] = useState<SignatureRecord[]>([]);
  const [tab, setTab] = useState<CreateTab>('draw');
  const [sigName, setSigName] = useState('');
  const [penColor, setPenColor] = useState('#111827');
  const [textInput, setTextInput] = useState('');
  const [textStyle, setTextStyle] = useState<'cursive' | 'serif' | 'sans'>('cursive');

  // 图片去白底状态
  const [rawImageUrl, setRawImageUrl] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(235);
  const [cleanedPngBytes, setCleanedPngBytes] = useState<Uint8Array | null>(null);
  const [cleanedPreviewUrl, setCleanedPreviewUrl] = useState<string | null>(null);

  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    void window.kaijuan.signatures.list().then(setSavedList).catch(() => {});
  }, [open]);

  // 清理预览 Object URL
  useEffect(() => {
    return () => {
      if (rawImageUrl !== null) URL.revokeObjectURL(rawImageUrl);
    };
  }, [rawImageUrl]);

  useEffect(() => {
    return () => {
      if (cleanedPreviewUrl !== null) URL.revokeObjectURL(cleanedPreviewUrl);
    };
  }, [cleanedPreviewUrl]);

  // 当导入图片或阈值变化时，实时运行自动去白底
  useEffect(() => {
    if (rawImageUrl === null) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (ctx === null) return;
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h);
      const cleaned = removeWhiteBackground(data.data, threshold);
      const nextImg = new ImageData(new Uint8ClampedArray(cleaned), w, h);
      ctx.putImageData(nextImg, 0, 0);

      void canvasToCroppedPng(c).then((bytes) => {
        if (cancelled) return;
        setCleanedPngBytes(bytes);
        if (bytes !== null) {
          const blob = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
          setCleanedPreviewUrl(URL.createObjectURL(blob));
        } else {
          setCleanedPreviewUrl(null);
        }
      });
    };
    img.src = rawImageUrl;
    return () => {
      cancelled = true;
    };
  }, [rawImageUrl, threshold]);

  if (!open) return null;

  function clearDrawPad(): void {
    const c = drawCanvasRef.current;
    if (c === null) return;
    const ctx = c.getContext('2d');
    ctx?.clearRect(0, 0, c.width, c.height);
  }

  function pointerPos(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>): void {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = pointerPos(e);
    lastPtRef.current = pt;
    const ctx = e.currentTarget.getContext('2d');
    if (ctx === null) return;
    ctx.fillStyle = penColor;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (!drawingRef.current || lastPtRef.current === null) return;
    const ctx = e.currentTarget.getContext('2d');
    if (ctx === null) return;
    const pt = pointerPos(e);
    ctx.strokeStyle = penColor;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  }

  function onPointerUp(): void {
    drawingRef.current = false;
    lastPtRef.current = null;
  }

  async function pickImage(): Promise<void> {
    const picked = await window.kaijuan.dialog.openImage('选择签名图片（自动去白底）');
    if (picked === undefined) return;
    try {
      const bytes = await window.kaijuan.files.readImageBytes(picked);
      const blob = new Blob([new Uint8Array(bytes)]);
      setRawImageUrl(URL.createObjectURL(blob));
    } catch (err) {
      setToastError(`读取图片失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function renderTextSignaturePng(): Promise<Uint8Array | null> {
    const txt = textInput.trim();
    if (txt === '') return null;
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 200;
    const ctx = c.getContext('2d');
    if (ctx === null) return null;
    const family =
      textStyle === 'cursive'
        ? '"KaiTi", "STKaiti", "FangSong", "Noto Sans SC", cursive'
        : textStyle === 'serif'
          ? '"SimSun", "Noto Serif SC", serif'
          : '"Microsoft YaHei", "Noto Sans SC", sans-serif';
    ctx.font = `${textStyle === 'cursive' ? 'italic ' : ''}68px ${family}`;
    ctx.fillStyle = penColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, c.width / 2, c.height / 2);
    return canvasToCroppedPng(c);
  }

  async function buildCurrentPng(): Promise<Uint8Array | null> {
    if (tab === 'draw') {
      const c = drawCanvasRef.current;
      return c !== null ? canvasToCroppedPng(c) : null;
    }
    if (tab === 'image') {
      return cleanedPngBytes;
    }
    return renderTextSignaturePng();
  }

  async function placeBytes(pngBytes: Uint8Array, mode: 'center' | 'arm'): Promise<void> {
    try {
      if (mode === 'arm') {
        await annotation.stamps.arm({
          source: pngBytes,
          targetWidth: 150,
          name: 'Signature',
          subject: SIGNATURE_SUBJECT,
        });
        setOpen(false);
        setToastSuccess('请在页面上点击要放置签名图案的位置，按 Ctrl+S 保存后固定。');
        return;
      }
      const curPage = pages[currentPageIndex] ?? pages[0];
      if (curPage === undefined) return;
      await annotation.stamps.place(
        {
          source: pngBytes,
          targetWidth: 150,
          name: 'Signature',
          subject: SIGNATURE_SUBJECT,
        },
        {
          page: curPage.ref,
          center: { x: curPage.size.width / 2, y: curPage.size.height / 2 },
          select: true,
        },
      );
      setOpen(false);
      setToastSuccess('签名图案已放到当前页，可拖动与缩放；按 Ctrl+S 保存后将永久写入页面内容。');
    } catch (err) {
      setToastError(`放置签名失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleCreateAndPlace(saveLocal: boolean, mode: 'center' | 'arm'): Promise<void> {
    const bytes = await buildCurrentPng();
    if (bytes === null) {
      setToastError(tab === 'draw' ? '请先在手写板上签名' : tab === 'image' ? '请先导入一张签名图片' : '请输入签名文字');
      return;
    }
    if (saveLocal) {
      const defaultName =
        sigName.trim() || (tab === 'text' ? textInput.trim() : tab === 'image' ? '图片签名' : '手写签名');
      const saved = await window.kaijuan.signatures.save(defaultName, bytes);
      setSavedList((prev) => [saved, ...prev]);
    }
    await placeBytes(bytes, mode);
  }

  async function removeSaved(id: string): Promise<void> {
    const next = await window.kaijuan.signatures.delete(id);
    setSavedList(next);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => setOpen(false)}
    >
      <div
        data-testid="signature-dialog"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900">签名图案</h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            ✕
          </button>
        </div>

        {/* 设计 §7.3 强制明示 */}
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          提示：<strong>这是签名图案，不是带证书的数字签名</strong>。放置后保存前可自由拖动和缩放，按 Ctrl+S 保存后将直接写入页面内容并固定，不可再被拖走或删除。
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {/* 已保存的本机签名库 */}
          {savedList.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-zinc-600">已保存的签名（仅存本机，不上传）</div>
              <div className="grid grid-cols-3 gap-2">
                {savedList.map((sig) => (
                  <div
                    key={sig.id}
                    className="flex flex-col justify-between rounded-lg border border-zinc-200 bg-zinc-50 p-2"
                  >
                    <div className="flex h-14 items-center justify-center overflow-hidden rounded bg-white p-1">
                      <img
                        src={`data:image/png;base64,${sig.pngBase64}`}
                        alt={sig.name}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px]">
                      <span className="truncate text-zinc-600" title={sig.name}>
                        {sig.name}
                      </span>
                      <div className="flex shrink-0 gap-1">
                        <button
                          type="button"
                          onClick={() => void placeBytes(base64ToUint8Array(sig.pngBase64), 'center')}
                          className="rounded bg-blue-600 px-1.5 py-0.5 text-white hover:bg-blue-700"
                        >
                          放置
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeSaved(sig.id)}
                          className="rounded px-1 py-0.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                        >
                          删
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 新建签名三种方式 */}
          <div>
            <div className="mb-2 flex items-center gap-1 border-b border-zinc-200 text-xs">
              {(
                [
                  ['draw', '手写板'],
                  ['image', '导入图片（自动去白底）'],
                  ['text', '输入文字生成'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`sig-tab-${id}`}
                  onClick={() => setTab(id)}
                  className={`px-3 py-1.5 font-medium transition-colors ${
                    tab === id
                      ? 'border-b-2 border-blue-600 text-blue-700'
                      : 'text-zinc-500 hover:text-zinc-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {tab === 'draw' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-500">笔色：</span>
                    {PEN_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setPenColor(c.value)}
                        className={`flex items-center gap-1 rounded border px-2 py-0.5 ${
                          penColor === c.value ? 'border-blue-500 bg-blue-50' : 'border-zinc-200'
                        }`}
                      >
                        <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.value }} />
                        {c.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={clearDrawPad}
                    className="rounded border border-zinc-300 px-2 py-0.5 text-zinc-600 hover:bg-zinc-100"
                  >
                    清空重写
                  </button>
                </div>
                <canvas
                  ref={drawCanvasRef}
                  width={560}
                  height={160}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  className="h-40 w-full cursor-crosshair touch-none rounded-lg border border-dashed border-zinc-300 bg-white"
                />
              </div>
            )}

            {tab === 'image' && (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void pickImage()}
                    className="rounded border border-zinc-300 px-3 py-1.5 hover:bg-zinc-100"
                  >
                    选择签名图片…
                  </button>
                  <label className="flex flex-1 items-center gap-2 text-zinc-600">
                    <span>去白底灵敏度</span>
                    <input
                      type="range"
                      min={170}
                      max={250}
                      value={threshold}
                      onChange={(e) => setThreshold(Number(e.target.value))}
                      className="flex-1"
                    />
                    <span className="w-8 text-right font-mono">{threshold}</span>
                  </label>
                </div>
                <div className="flex h-36 items-center justify-center rounded-lg border border-zinc-200 bg-[repeating-conic-gradient(#f4f4f5_0%_25%,white_0%_50%)] bg-[length:16px_16px] p-2">
                  {cleanedPreviewUrl !== null ? (
                    <img src={cleanedPreviewUrl} alt="去白底预览" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-zinc-400">支持 PNG / JPG / WebP，导入后自动去除白色纸底</span>
                  )}
                </div>
              </div>
            )}

            {tab === 'text' && (
              <div className="space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    data-testid="sig-text-input"
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    placeholder="输入姓名，例如：张三"
                    className="min-w-44 flex-1 rounded border border-zinc-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                  />
                  <select
                    value={textStyle}
                    onChange={(e) => setTextStyle(e.target.value as 'cursive' | 'serif' | 'sans')}
                    className="rounded border border-zinc-300 px-2 py-1.5 outline-none"
                  >
                    <option value="cursive">楷体手写风</option>
                    <option value="serif">宋体</option>
                    <option value="sans">黑体</option>
                  </select>
                  {PEN_COLORS.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      onClick={() => setPenColor(c.value)}
                      className={`h-6 w-6 rounded-full border-2 ${
                        penColor === c.value ? 'border-blue-500 scale-110' : 'border-zinc-200'
                      }`}
                      style={{ backgroundColor: c.value }}
                      title={c.label}
                    />
                  ))}
                </div>
                <div
                  className="flex h-28 items-center justify-center rounded-lg border border-zinc-200 bg-white text-4xl"
                  style={{
                    color: penColor,
                    fontStyle: textStyle === 'cursive' ? 'italic' : 'normal',
                    fontFamily:
                      textStyle === 'cursive'
                        ? '"KaiTi", "STKaiti", cursive'
                        : textStyle === 'serif'
                          ? '"SimSun", serif'
                          : '"Microsoft YaHei", sans-serif',
                  }}
                >
                  {textInput.trim() || <span className="text-xs text-zinc-400">输入文字后此处实时预览</span>}
                </div>
              </div>
            )}
          </div>

          {/* 名称输入框 */}
          <div className="flex items-center gap-2 text-xs">
            <span className="text-zinc-500">签名名称（可选）</span>
            <input
              type="text"
              value={sigName}
              onChange={(e) => setSigName(e.target.value)}
              placeholder="保存到本地签名库时显示的名称"
              className="flex-1 rounded border border-zinc-300 px-2.5 py-1 outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-zinc-100 pt-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleCreateAndPlace(true, 'arm')}
            className="rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
          >
            保存并点击页面放置
          </button>
          <button
            type="button"
            data-testid="btn-place-signature"
            onClick={() => void handleCreateAndPlace(true, 'center')}
            className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            保存并放到当前页
          </button>
        </div>
      </div>
    </div>
  );
}
