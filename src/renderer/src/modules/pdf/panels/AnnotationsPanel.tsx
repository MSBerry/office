// 右侧批注列表面板（设计 §7.3）：列出文档全部批注，点击任意一条跳到对应页并选中，支持编辑备注与删除。
import { useState } from 'react';
import { annotationKey } from '@embedpdf/core';
import {
  useAnnotation,
  useAnnotationList,
  useAnnotationState,
  type Annotation,
} from '@embedpdf/react/annotation';
import { usePageList } from '@embedpdf/react/runtime';
import { useStage } from '@embedpdf/react/stage';
import { useShellStore } from '@renderer/shell/store.ts';
import { SIGNATURE_SUBJECT } from '../signature-flatten-plugin.ts';
import { samePageRef } from '../usePageActions.ts';

function labelForAnnotation(a: Annotation): { name: string; color: string } {
  if (a.subtype === 'stamp' && a.subject === SIGNATURE_SUBJECT) {
    return { name: '签名图案（待保存固定）', color: 'bg-indigo-100 text-indigo-700' };
  }
  switch (a.subtype) {
    case 'highlight':
      return { name: '高亮', color: 'bg-yellow-100 text-yellow-800' };
    case 'underline':
      return { name: '下划线', color: 'bg-sky-100 text-sky-700' };
    case 'strikeout':
      return { name: '删除线', color: 'bg-rose-100 text-rose-700' };
    case 'squiggly':
      return { name: '波浪线', color: 'bg-emerald-100 text-emerald-700' };
    case 'text':
      return { name: '便签', color: 'bg-amber-100 text-amber-800' };
    case 'free-text':
      return { name: '文本框', color: 'bg-blue-100 text-blue-700' };
    case 'ink':
      return { name: '手绘', color: 'bg-purple-100 text-purple-700' };
    case 'stamp':
      return { name: '图章', color: 'bg-teal-100 text-teal-700' };
    default:
      return { name: a.subtype, color: 'bg-zinc-100 text-zinc-700' };
  }
}

export function AnnotationsPanel(): React.JSX.Element {
  const annotation = useAnnotation();
  const list = useAnnotationList();
  const selected = useAnnotationState((s) => s.selected);
  const pages = usePageList();
  const stage = useStage();
  const setAnnotationsPanelOpen = useShellStore((s) => s.setAnnotationsPanelOpen);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');

  // 过滤掉 link 与 popup（popup 属于便签附属弹窗，正文已挂在主批注上）
  const visible = list.filter((a) => a.subtype !== 'link' && a.subtype !== 'popup');

  const selectedKeys = new Set(selected.map((s) => annotationKey(s.ref)));

  function pageIndexOf(a: Annotation): number {
    return pages.findIndex((p) => samePageRef(p.ref, a.page));
  }

  function jumpTo(a: Annotation): void {
    const idx = pageIndexOf(a);
    if (idx >= 0) {
      stage.goToPage(idx, { behavior: 'instant' });
    }
    annotation.selection.select([a.ref]);
  }

  async function saveContents(a: Annotation): Promise<void> {
    setEditingKey(null);
    try {
      await annotation.update(a.ref, { contents: draftText });
    } catch {
      // 写入失败由插件自行回滚
    }
  }

  return (
    <aside
      data-testid="annotations-panel"
      className="flex h-full w-68 shrink-0 flex-col border-l border-zinc-200 bg-zinc-50"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-zinc-200 bg-white px-3 text-xs">
        <span className="font-semibold text-zinc-800">批注列表（{visible.length}）</span>
        <button
          type="button"
          aria-label="关闭批注列表"
          onClick={() => setAnnotationsPanelOpen(false)}
          className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
        >
          ✕
        </button>
      </div>

      {visible.length === 0 ? (
        <div className="p-6 text-center text-xs leading-relaxed text-zinc-400">
          当前文档暂无批注。在上方「批注」功能区选择高亮、下划线、删除线、便签或文本框即可添加。
        </div>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-zinc-200 overflow-y-auto bg-white">
          {visible.map((a) => {
            const key = annotationKey(a.ref);
            const badge = labelForAnnotation(a);
            const pageIdx = pageIndexOf(a);
            const isSel = selectedKeys.has(key);
            const contents = typeof a.contents === 'string' ? a.contents : '';
            const isEditing = editingKey === key;

            return (
              <li
                key={key}
                data-testid="annotation-list-item"
                className={`px-3 py-2.5 text-xs transition-colors ${
                  isSel ? 'bg-blue-50/70' : 'hover:bg-zinc-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => jumpTo(a)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${badge.color}`}>
                      {badge.name}
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      {pageIdx >= 0 ? `第 ${pageIdx + 1} 页` : ''}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {a.subtype !== 'stamp' && annotation.canUpdate(a.ref) && (
                      <button
                        type="button"
                        title="编辑批注内容"
                        onClick={() => {
                          setEditingKey(key);
                          setDraftText(contents);
                        }}
                        className="rounded px-1.5 py-0.5 text-[11px] text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
                      >
                        备注
                      </button>
                    )}
                    {annotation.canDelete(a.ref) && (
                      <button
                        type="button"
                        title="删除批注"
                        onClick={() => void annotation.delete(a.ref)}
                        className="rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-red-50 hover:text-red-600"
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>

                {isEditing ? (
                  <div className="mt-2 space-y-1.5">
                    <textarea
                      rows={2}
                      autoFocus
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder="输入批注说明…"
                      className="w-full rounded border border-blue-400 p-1.5 text-xs outline-none"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingKey(null)}
                        className="rounded border border-zinc-300 px-2 py-0.5 text-[11px] text-zinc-600 hover:bg-zinc-100"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveContents(a)}
                        className="rounded bg-blue-600 px-2 py-0.5 text-[11px] text-white hover:bg-blue-700"
                      >
                        确定
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => jumpTo(a)}
                    className="mt-1 block w-full text-left text-zinc-600"
                  >
                    {contents !== '' ? (
                      <span className="line-clamp-2 break-all">{contents}</span>
                    ) : (
                      <span className="text-zinc-400 italic">点击跳转到此批注</span>
                    )}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
