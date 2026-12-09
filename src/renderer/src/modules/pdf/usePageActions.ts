// 页面整理操作封装（供「页面」功能区和缩略图右键菜单共用）。
// 每次会改动文档结构的操作成功后都调用 markTabEdited(tabId, { structural: true })，
// 供保存流程决定重写保存与数字签名失效提醒（设计 §6、§7.2）。
import { useCallback } from 'react';
import type { PagePosition, PageRef } from '@embedpdf/core';
import { usePageEdit, usePageEditState } from '@embedpdf/react/page-edit';
import { usePageList } from '@embedpdf/react/runtime';
import { useStageState } from '@embedpdf/react/stage';
import { useShellStore } from '@renderer/shell/store.ts';

export function samePageRef(a: PageRef, b: PageRef): boolean {
  return a.objectNumber === b.objectNumber;
}

export function usePageActions() {
  const pageEdit = usePageEdit();
  const canEdit = usePageEditState((s) => s.canEdit);
  const canExtract = usePageEditState((s) => s.canExtract);
  const selected = usePageEditState((s) => s.selected);
  const pages = usePageList();
  const currentPageIndex = useStageState((s) => s.currentPageIndex);

  const activeTabId = useShellStore((s) => s.activeTabId);
  const activeTab = useShellStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const markTabEdited = useShellStore((s) => s.markTabEdited);
  const setToastError = useShellStore((s) => s.setToastError);
  const setToastSuccess = useShellStore((s) => s.setToastSuccess);

  const resolveTargets = useCallback(
    (explicit?: readonly PageRef[]): PageRef[] => {
      if (explicit !== undefined && explicit.length > 0) return [...explicit];
      if (selected.length > 0) return [...selected];
      const cur = pages[currentPageIndex];
      return cur !== undefined ? [cur.ref] : [];
    },
    [currentPageIndex, pages, selected],
  );

  const defaultInsertPos = useCallback(
    (explicit?: PagePosition): PagePosition => {
      if (explicit !== undefined) return explicit;
      const cur = pages[currentPageIndex];
      return cur !== undefined ? { after: cur.ref } : 'end';
    },
    [currentPageIndex, pages],
  );

  const rotate = useCallback(
    async (delta: 90 | -90, explicit?: readonly PageRef[]): Promise<void> => {
      const targets = resolveTargets(explicit);
      if (targets.length === 0) return;
      try {
        await pageEdit.rotateBy(targets, delta);
        markTabEdited(activeTabId, { structural: true });
      } catch (err) {
        setToastError(`旋转页面失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeTabId, markTabEdited, pageEdit, resolveTargets, setToastError],
  );

  const deletePages = useCallback(
    async (explicit?: readonly PageRef[]): Promise<void> => {
      const targets = resolveTargets(explicit);
      if (targets.length === 0) return;
      if (targets.length >= pages.length) {
        setToastError('文档至少需要保留一页，不能删除全部页面。');
        return;
      }
      try {
        await pageEdit.delete(targets);
        pageEdit.select([]);
        markTabEdited(activeTabId, { structural: true });
      } catch (err) {
        setToastError(`删除页面失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeTabId, markTabEdited, pageEdit, pages.length, resolveTargets, setToastError],
  );

  const extractPages = useCallback(
    async (explicit?: readonly PageRef[]): Promise<string | undefined> => {
      const targets = resolveTargets(explicit);
      if (targets.length === 0) return undefined;
      try {
        const bytes = await pageEdit.extract(targets);
        const defaultPath =
          activeTab !== undefined
            ? await window.kaijuan.files.defaultDerivedPath(activeTab.path, '提取')
            : undefined;
        const res = await window.kaijuan.files.saveAs({
          bytes,
          defaultPath,
          title: `提取 ${targets.length} 页为新 PDF`,
        });
        if (!res.ok) {
          if (!('cancelled' in res)) setToastError(`提取失败：${res.error}`);
          return undefined;
        }
        setToastSuccess(`已提取 ${targets.length} 页到 ${res.name}`);
        return res.path;
      } catch (err) {
        setToastError(`提取页面失败：${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      }
    },
    [activeTab, pageEdit, resolveTargets, setToastError, setToastSuccess],
  );

  const insertBlank = useCallback(
    async (position?: PagePosition): Promise<void> => {
      try {
        await pageEdit.insertBlank({ position: defaultInsertPos(position), count: 1 });
        markTabEdited(activeTabId, { structural: true });
      } catch (err) {
        setToastError(`插入空白页失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeTabId, defaultInsertPos, markTabEdited, pageEdit, setToastError],
  );

  const insertFromFile = useCallback(
    async (position?: PagePosition): Promise<void> => {
      const picked = await window.kaijuan.dialog.openFile();
      if (picked === undefined) return;
      try {
        const bytes = await window.kaijuan.files.readBytes(picked);
        const res = await pageEdit.insertFromBytes(bytes, { position: defaultInsertPos(position) });
        markTabEdited(activeTabId, { structural: true });
        setToastSuccess(`已从文件插入 ${res.pages.length} 页`);
      } catch (err) {
        setToastError(`从其他 PDF 插入页失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeTabId, defaultInsertPos, markTabEdited, pageEdit, setToastError, setToastSuccess],
  );

  const reorder = useCallback(
    async (moving: readonly PageRef[], position: PagePosition): Promise<void> => {
      if (moving.length === 0) return;
      try {
        await pageEdit.reorder(moving, position);
        markTabEdited(activeTabId, { structural: true });
      } catch (err) {
        setToastError(`调整页面顺序失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [activeTabId, markTabEdited, pageEdit, setToastError],
  );

  return {
    canEdit,
    canExtract,
    selected,
    pages,
    currentPageIndex,
    rotate,
    deletePages,
    extractPages,
    insertBlank,
    insertFromFile,
    reorder,
    clearSelection: () => pageEdit.select([]),
  };
}
