// 完整保存语义弹窗集合（设计 §6）：
// 1. 数字签名失效确认弹窗（覆盖 / 另存为 / 取消）
// 2. 外部修改冲突弹窗（覆盖 / 另存为 / 取消）
// 3. 文件被占用弹窗（另存为 / 取消）
// 4. 单个未保存标签关闭确认（保存 / 不保存 / 取消）
// 5. 多文档未保存退出清单（勾选要保存的文档）
import { useEffect, useState } from 'react';
import type { TabItem } from './tabs.ts';

export type SaveChoiceDialogState =
  | { kind: 'signature'; tabName: string; resolve: (choice: 'overwrite' | 'save-as' | 'cancel') => void }
  | {
      kind: 'sheets-unsupported';
      tabName: string;
      features: string[];
      resolve: (choice: 'overwrite' | 'save-as' | 'cancel') => void;
    }
  | {
      kind: 'word-unsupported';
      tabName: string;
      features: string[];
      resolve: (choice: 'overwrite' | 'save-as' | 'cancel') => void;
    }
  | {
      kind: 'csv-loss';
      tabName: string;
      reasons: string[];
      resolve: (choice: 'save-xlsx' | 'save-csv' | 'cancel') => void;
    }
  | { kind: 'conflict'; tabName: string; resolve: (choice: 'overwrite' | 'save-as' | 'cancel') => void }
  | { kind: 'locked'; tabName: string; resolve: (choice: 'save-as' | 'cancel') => void }
  | { kind: 'close-tab'; tabName: string; resolve: (choice: 'save' | 'discard' | 'cancel') => void };

export function SaveChoiceDialog({
  dialog,
}: {
  dialog: SaveChoiceDialogState | null;
}): React.JSX.Element | null {
  if (dialog === null) return null;

  if (dialog.kind === 'signature') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div
          data-testid="dialog-signature-warning"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        >
          <h3 className="text-base font-semibold text-amber-800">保存后原数字签名会失效</h3>
          <p className="text-xs leading-relaxed text-zinc-600">
            「{dialog.tabName}」包含数字签名。由于您修改了页面结构，保存将重写整个 PDF 文件，导致原有签名失效。
            如需保留已签名的原件，建议选择「另存为副本」。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.resolve('cancel')}
              className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-as')}
              className="rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
            >
              另存为副本
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('overwrite')}
              className="rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
            >
              仍要覆盖保存
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'sheets-unsupported') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div
          data-testid="dialog-sheets-unsupported"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        >
          <h3 className="text-base font-semibold text-amber-800">直接覆盖可能丢失原文件中的复杂对象</h3>
          <p className="text-xs leading-relaxed text-zinc-600">
            「{dialog.tabName}」包含当前版本暂未完整编辑支持的原生对象：
            <span className="font-semibold text-amber-900">{dialog.features.join('、')}</span>。
            直接覆盖保存会仅保留表格数据、公式与基础样式，上述对象将丢失。为保护原件，建议选择「另存为副本」。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.resolve('cancel')}
              className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-as')}
              className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              另存为副本（推荐）
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('overwrite')}
              className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              仍覆盖原文件
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'word-unsupported') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div
          data-testid="dialog-word-unsupported"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        >
          <h3 className="text-base font-semibold text-amber-800">直接覆盖可能丢失原文档中的复杂对象</h3>
          <p className="text-xs leading-relaxed text-zinc-600">
            「{dialog.tabName}」包含当前版本暂未完整编辑支持的原生对象：
            <span className="font-semibold text-amber-900">{dialog.features.join('、')}</span>。
            直接覆盖保存将仅保留正文、样式、表格与图片，上述对象会丢失。为保护原件，建议选择「另存为副本」。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.resolve('cancel')}
              className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-as')}
              className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              另存为副本（推荐）
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('overwrite')}
              className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              仍覆盖原文件
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'csv-loss') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div
          data-testid="dialog-csv-loss"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        >
          <h3 className="text-base font-semibold text-amber-800">CSV 格式仅保存纯文本数据</h3>
          <p className="text-xs leading-relaxed text-zinc-600">
            「{dialog.tabName}」当前包含 CSV 无法保存的内容：
            <span className="font-semibold text-amber-900">{dialog.reasons.join('、')}</span>。
            直接保存为 CSV 会丢失上述内容；如需完整保留，建议另存为 Excel 工作簿（.xlsx）。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.resolve('cancel')}
              className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-csv')}
              className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              仅保存 CSV
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-xlsx')}
              className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              另存为 .xlsx（推荐）
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'conflict') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div
          data-testid="dialog-external-conflict"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        >
          <h3 className="text-base font-semibold text-zinc-900">原文件已被外部程序修改</h3>
          <p className="text-xs leading-relaxed text-zinc-600">
            「{dialog.tabName}」在打开之后被磁盘上的其他程序修改过。直接覆盖会丢失外部的更改，您可以覆盖原文件或另存为新文件。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.resolve('cancel')}
              className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-as')}
              className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              另存为新文件
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('overwrite')}
              className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              覆盖原文件
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (dialog.kind === 'locked') {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div
          data-testid="dialog-file-locked"
          className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
        >
          <h3 className="text-base font-semibold text-zinc-900">原文件正被其他程序占用</h3>
          <p className="text-xs leading-relaxed text-zinc-600">
            无法覆盖「{dialog.tabName}」，因为文件正在被其他软件锁定。您的改动仍然保留在内存中，请另存为新文件。
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.resolve('cancel')}
              className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => dialog.resolve('save-as')}
              className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              另存为新文件
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        data-testid="dialog-close-dirty"
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
      >
        <h3 className="text-base font-semibold text-zinc-900">关闭前是否保存改动？</h3>
        <p className="text-xs leading-relaxed text-zinc-600">
          「{dialog.tabName}」有未保存的改动。如果不保存，这些改动将会丢失。
        </p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-testid="btn-close-cancel"
            onClick={() => dialog.resolve('cancel')}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="btn-close-discard"
            onClick={() => dialog.resolve('discard')}
            className="rounded border border-red-200 px-3 py-1.5 text-xs text-red-600 hover:bg-red-50"
          >
            不保存
          </button>
          <button
            type="button"
            data-testid="btn-close-save"
            onClick={() => dialog.resolve('save')}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}

export interface QuitChecklistState {
  dirtyTabs: TabItem[];
  busy: boolean;
  onSaveSelected(ids: string[]): void;
  onDiscardAll(): void;
  onCancel(): void;
}

export function QuitChecklistDialog({
  state,
}: {
  state: QuitChecklistState | null;
}): React.JSX.Element | null {
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (state === null) return;
    const init: Record<string, boolean> = {};
    for (const tab of state.dirtyTabs) init[tab.id] = true;
    setChecked(init);
  }, [state]);

  if (state === null) return null;

  const selectedIds = state.dirtyTabs.filter((t) => checked[t.id]).map((t) => t.id);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        data-testid="dialog-quit-checklist"
        className="w-full max-w-lg space-y-4 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
      >
        <div>
          <h3 className="text-base font-semibold text-zinc-900">
            有 {state.dirtyTabs.length} 份文档尚未保存
          </h3>
          <p className="mt-1 text-xs text-zinc-500">请勾选退出前要保存的文档，未勾选文档的改动将被放弃：</p>
        </div>

        <ul className="max-h-56 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
          {state.dirtyTabs.map((tab) => (
            <li key={tab.id} className="flex items-center gap-2.5 px-3 py-2 text-xs">
              <input
                type="checkbox"
                disabled={state.busy}
                checked={Boolean(checked[tab.id])}
                onChange={(e) => setChecked((prev) => ({ ...prev, [tab.id]: e.target.checked }))}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-zinc-800">{tab.name}</div>
                <div className="truncate font-mono text-[10px] text-zinc-400">{tab.path}</div>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={state.busy}
            onClick={state.onCancel}
            className="rounded border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
          >
            取消
          </button>
          <button
            type="button"
            disabled={state.busy}
            onClick={state.onDiscardAll}
            className="rounded border border-red-200 px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 disabled:opacity-40"
          >
            全部不保存并退出
          </button>
          <button
            type="button"
            disabled={state.busy}
            onClick={() => state.onSaveSelected(selectedIds)}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
          >
            {state.busy ? '正在保存…' : `保存所选（${selectedIds.length}）并退出`}
          </button>
        </div>
      </div>
    </div>
  );
}
