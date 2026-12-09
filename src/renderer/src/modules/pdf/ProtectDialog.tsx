// 加密与去密码弹窗（设计 §7.5）：
// - 底层在独立任务进程调用 Apache-2.0 qpdf 完成 AES-256（默认）/ AES-128 加密与去密码；
// - 界面显式标明「只设权限密码时，文件内容并没有加密，限制只靠阅读器自觉遵守。」；
// - 绝不覆盖源文件（输出「原名_加密.pdf」/「原名_去密码.pdf」）；密码绝不记入日志。
import { useEffect, useState } from 'react';
import type { JobProgress } from '@shared/jobs.ts';
import { useShellStore } from '@renderer/shell/store.ts';

export function ProtectDialog({
  docPath,
  onOpenPath,
}: {
  docPath: string;
  onOpenPath(path: string): void;
}): React.JSX.Element | null {
  const mode = useShellStore((s) => s.protectDialogMode);
  const setMode = useShellStore((s) => s.setProtectDialogMode);

  const [openPassword, setOpenPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [compatOldReaders, setCompatOldReaders] = useState(false);
  const [forbidPrint, setForbidPrint] = useState(false);
  const [forbidCopy, setForbidCopy] = useState(false);
  const [forbidModify, setForbidModify] = useState(false);
  const [decryptPassword, setDecryptPassword] = useState('');

  const [outputPath, setOutputPath] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<JobProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [donePath, setDonePath] = useState<string | null>(null);

  useEffect(() => {
    if (mode === null) return;
    setError(null);
    setDonePath(null);
    setProgress(null);
    setOpenPassword('');
    setOwnerPassword('');
    setDecryptPassword('');
    let cancelled = false;
    void window.kaijuan.files
      .defaultDerivedPath(docPath, mode === 'encrypt' ? '加密' : '去密码')
      .then((p) => {
        if (!cancelled) setOutputPath(p);
      });
    return () => {
      cancelled = true;
    };
  }, [docPath, mode]);

  useEffect(() => {
    if (jobId === null) return;
    return window.kaijuan.jobs.onProgress((p) => {
      if (p.jobId === jobId) setProgress(p);
    });
  }, [jobId]);

  if (mode === null) return null;

  const running = jobId !== null;

  async function pickOutput(): Promise<void> {
    const picked = await window.kaijuan.dialog.saveFile(
      outputPath || undefined,
      mode === 'encrypt' ? '选择加密后的 PDF 保存位置' : '选择去密码后的 PDF 保存位置',
    );
    if (picked !== undefined) setOutputPath(picked);
  }

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (mode === 'encrypt') {
      if (openPassword === '' && ownerPassword === '') {
        setError('请至少填写打开密码或权限密码');
        return;
      }
    } else if (decryptPassword === '') {
      setError('请输入当前文档密码');
      return;
    }

    setError(null);
    setDonePath(null);
    const id = `${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setJobId(id);
    setProgress({ jobId: id, percent: 10, message: mode === 'encrypt' ? '正在加密…' : '正在去密码…' });

    try {
      const res =
        mode === 'encrypt'
          ? await window.kaijuan.jobs.run({
              kind: 'encrypt',
              jobId: id,
              sourcePath: docPath,
              outputPath,
              openPassword,
              ownerPassword,
              compatOldReaders,
              forbidPrint,
              forbidCopy,
              forbidModify,
            })
          : await window.kaijuan.jobs.run({
              kind: 'decrypt',
              jobId: id,
              sourcePath: docPath,
              outputPath,
              password: decryptPassword,
            });

      if (!res.ok) {
        setError(res.cancelled ? '已取消操作，未保留半成品文件。' : res.error);
      } else if (res.kind === 'encrypt' || res.kind === 'decrypt') {
        setDonePath(res.outputPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setJobId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={() => {
        if (!running) setMode(null);
      }}
    >
      <form
        data-testid={`protect-dialog-${mode}`}
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-lg rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-900">
            {mode === 'encrypt' ? '加密 PDF' : '去除 PDF 密码'}
          </h2>
          <button
            type="button"
            disabled={running}
            onClick={() => setMode(null)}
            className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 disabled:opacity-40"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3 text-xs">
          {mode === 'encrypt' ? (
            <>
              {/* 设计 §7.5 强制明示 */}
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                提示：<strong>只设权限密码时，文件内容并没有加密，限制只靠阅读器自觉遵守。</strong>
                如需真正加密保护文档内容，请设置「打开密码」。
              </div>

              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-zinc-600">打开密码（打开文件时需要输入）</span>
                  <input
                    type="password"
                    data-testid="input-open-password"
                    disabled={running}
                    value={openPassword}
                    onChange={(e) => setOpenPassword(e.target.value)}
                    placeholder="留空表示不需要打开密码"
                    className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-zinc-600">权限密码（控制打印/复制/修改权限，可选）</span>
                  <input
                    type="password"
                    data-testid="input-owner-password"
                    disabled={running}
                    value={ownerPassword}
                    onChange={(e) => setOwnerPassword(e.target.value)}
                    placeholder="留空时与打开密码相同"
                    className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              <div className="space-y-1.5 rounded-lg border border-zinc-200 p-2.5">
                <div className="font-medium text-zinc-700">权限限制</div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={forbidPrint}
                      onChange={(e) => setForbidPrint(e.target.checked)}
                    />
                    <span>禁止打印</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={forbidCopy}
                      onChange={(e) => setForbidCopy(e.target.checked)}
                    />
                    <span>禁止复制文字</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={forbidModify}
                      onChange={(e) => setForbidModify(e.target.checked)}
                    />
                    <span>禁止修改文档</span>
                  </label>
                </div>
              </div>

              <label className="flex items-center gap-1.5 text-zinc-600">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={compatOldReaders}
                  onChange={(e) => setCompatOldReaders(e.target.checked)}
                />
                <span>兼容旧阅读器（使用 AES-128，不勾选则默认使用 AES-256）</span>
              </label>
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-zinc-500">
                必须输入正确的当前密码才能解密写出无密码副本，本工具不做密码破解。
              </p>
              <label className="block space-y-1">
                <span className="text-zinc-600">当前文档密码</span>
                <input
                  type="password"
                  autoFocus
                  data-testid="input-decrypt-password"
                  disabled={running}
                  value={decryptPassword}
                  onChange={(e) => setDecryptPassword(e.target.value)}
                  placeholder="输入打开密码或权限密码"
                  className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                />
              </label>
            </div>
          )}

          <div className="flex items-center gap-2">
            <span className="shrink-0 text-zinc-500">输出文件</span>
            <div className="min-w-0 flex-1 truncate rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-700">
              {outputPath}
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => void pickOutput()}
              className="shrink-0 rounded border border-zinc-300 px-2.5 py-1.5 hover:bg-zinc-100 disabled:opacity-40"
            >
              更改…
            </button>
          </div>

          {running && progress !== null && (
            <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-2.5 text-blue-800">
              {progress.message}
            </div>
          )}

          {error !== null && <div className="text-red-600">{error}</div>}

          {donePath !== null && (
            <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">
              <div className="font-medium">
                {mode === 'encrypt' ? '加密完成（原文件未改动）。' : '已去除密码并输出新文件（原文件未改动）。'}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = donePath;
                    setMode(null);
                    onOpenPath(target);
                  }}
                  className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                >
                  打开新文件
                </button>
                <button
                  type="button"
                  onClick={() => window.kaijuan.shell.openPath(donePath)}
                  className="rounded border border-emerald-300 bg-white px-3 py-1 text-emerald-800 hover:bg-emerald-100"
                >
                  打开所在文件夹
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          {running ? (
            <button
              type="button"
              onClick={() => void window.kaijuan.jobs.cancel(jobId)}
              className="rounded border border-red-300 px-4 py-1.5 text-xs text-red-600 hover:bg-red-50"
            >
              取消
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setMode(null)}
                className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
              >
                关闭
              </button>
              <button
                type="submit"
                data-testid="btn-submit-protect"
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
              >
                {mode === 'encrypt' ? '生成加密 PDF' : '生成无密码 PDF'}
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
